import { appendFileSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DisconnectReason, fetchLatestBaileysVersion, jidDecode, makeCacheableSignalKeyStore, makeWASocket, useMultiFileAuthState } from "baileys";
import pino from "pino";
import { CHIP, decidirSessoes, esperaAteProximaChamada, paraCrm } from "./mensagens.mjs";

// API própria do WhatsApp: fica ligada neste PC, mantém a conexão com o WhatsApp e fala com o CRM
// só por chamadas de saída. Conta o que chegou e, na resposta, recebe o que precisa enviar.
// Segura vários números: o chip da empresa (conexão 1) e o WhatsApp de cada consultor que se conectou pelo CRM.

process.chdir(dirname(fileURLToPath(import.meta.url)));
process.loadEnvFile(".env");
const { CRM_URL, WHATSAPP_CONECTOR_SECRET } = process.env;

const PASTA_CHIP = "sessao";           // quem tiver esta pasta controla o número do chip
const PASTA_CONSULTORES = "sessoes";   // uma pasta por consultor (sessoes/<conexão>)
const ARQUIVO_FILA = "fila.json";
const LOTE = 50;                  // itens por chamada ao CRM
const LOGO_MS = 300;
const PAUSA_ENVIO_MS = 1500;      // entre uma mensagem enviada e outra
const PRAZO_WHATSAPP_MS = 30_000;
const PRAZO_CRM_MS = 70_000;       // a resposta da IA é gerada dentro da chamada ao CRM
const RECONEXAO_MAX_MS = 60_000;
const ESPERA_RECUSADO_MS = 5 * 60_000;
const VERSAO_VALE_MS = 6 * 3600_000;
const GRUPOS_MS = 30 * 60_000;      // relê os grupos do chip de vez em quando (entrar num grupo também avisa)
const GRUPOS_ESPERA_MS = 30_000;    // logo depois de conectar o WhatsApp recusa (rate-overlimit); avisos seguidos viram um pedido só
const GRUPOS_DE_NOVO_MS = 5 * 60_000;

const logger = pino({ level: process.env.LOG_NIVEL ?? "silent" });
// A biblioteca de criptografia escreve chaves de sessão no console, então nada mais sai por ali.
// O registro só tem estas linhas: nunca texto de mensagem, telefone, nome, QR code nem segredo.
for (const nivel of ["log", "info", "warn", "error", "debug", "trace"]) console[nivel] = () => {};
function log(...a) {
  try {
    appendFileSync("conector.log", [new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }), ...a].join(" ") + "\n");
  } catch {
    // sem registro o conector continua funcionando
  }
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function comPrazo(promessa, ms = PRAZO_WHATSAPP_MS) {
  let t;
  const prazo = new Promise((_, rejeita) => {
    t = setTimeout(() => rejeita(new Error("o WhatsApp não respondeu a tempo (confira no celular)")), ms);
  });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(t));
}

// ---- números (sessões)
const sessoes = new Map(); // conexão → { sock, estado, qr, numero, aviso, ... }
const pastaDa = (id) => (id === CHIP ? PASTA_CHIP : join(PASTA_CONSULTORES, String(id)));
// as linhas do chip ficam como sempre foram; as dos consultores levam o número da conexão (nunca o telefone)
const logDa = (sessao, ...a) => (sessao.id === CHIP ? log(...a) : log(`[conexão ${sessao.id}]`, ...a));

function sessaoDe(id) {
  if (!sessoes.has(id)) {
    sessoes.set(id, { id, sock: null, abrindo: false, agendada: null, desligando: false, estado: "desconectado", qr: null, numero: null, aviso: null, tentativas: 0, jids: new Map(), grupos: null, gruposPendentes: false, gruposAgendada: null });
  }
  return sessoes.get(id);
}
const ligada = (s) => !!s.sock || s.abrindo || !!s.agendada;

// Já leu o QR code antes: a sessão salva tem o número.
function vinculadaNoDisco(id) {
  try {
    return !!JSON.parse(readFileSync(join(pastaDa(id), "creds.json"), "utf8")).me?.id;
  } catch {
    return false;
  }
}

// O que ainda não foi confirmado pelo CRM fica em arquivo: sobrevive se o conector ou o PC reiniciar.
let fila = { recebidas: [], resultados: [] };
try {
  fila = JSON.parse(readFileSync(ARQUIVO_FILA, "utf8"));
} catch {
  // primeira vez: fila vazia
}

function salvarFila() {
  try {
    writeFileSync(`${ARQUIVO_FILA}.tmp`, JSON.stringify(fila));
    renameSync(`${ARQUIVO_FILA}.tmp`, ARQUIVO_FILA);
  } catch (e) {
    log("Não consegui salvar a fila:", e.message);
  }
}

// ---- conversa com o CRM
let relogio = null;
let chamando = false;
let chamarDeNovo = false;
let falhasCrm = 0;
let ultimaAtividade = 0;

function agendar(ms) {
  clearTimeout(relogio);
  relogio = setTimeout(chamarCrm, ms);
}

// Algo mudou: não espera a próxima chamada.
function avisarCrm() {
  ultimaAtividade = Date.now();
  if (chamando) chamarDeNovo = true;
  else agendar(LOGO_MS);
}

async function chamarCrm() {
  chamando = true;
  chamarDeNovo = false;
  let chamarEm = null;
  try {
    const recebidas = fila.recebidas.slice(0, LOTE);
    const resultados = fila.resultados.slice(0, LOTE);
    const chip = sessaoDe(CHIP);
    // grupos do chip só vão quando mudaram (para o CRM mostrar na escolha do grupo dos leads prontos)
    const gruposVao = chip.gruposPendentes ? chip.grupos : null;
    const conexoes = [...sessoes.values()].map(({ id, estado, qr, numero, aviso }) => ({
      id, estado, qr, numero, aviso, ...(id === CHIP && gruposVao ? { grupos: gruposVao } : {}),
    }));
    let enviar = [];
    let lista;
    try {
      const r = await fetch(`${CRM_URL}/api/whatsapp/conector`, {
        method: "POST",
        headers: { authorization: `Bearer ${WHATSAPP_CONECTOR_SECRET}`, "content-type": "application/json" },
        // estado/qr/numero/aviso soltos: o CRM de antes só lê o chip assim
        body: JSON.stringify({ estado: chip.estado, qr: chip.qr, numero: chip.numero, aviso: chip.aviso, conexoes, recebidas, resultados }),
        signal: AbortSignal.timeout(PRAZO_CRM_MS),
      });
      if (!r.ok) throw new Error(`o CRM respondeu ${r.status}`);
      ({ enviar = [], chamar_em_ms: chamarEm = null, conexoes: lista } = await r.json());
      // só sai da fila depois da confirmação
      fila.recebidas.splice(0, recebidas.length);
      fila.resultados.splice(0, resultados.length);
      if (recebidas.length || resultados.length) salvarFila();
      if (gruposVao && chip.grupos === gruposVao) chip.gruposPendentes = false;
      if (falhasCrm) log("CRM respondendo de novo.");
      falhasCrm = 0;
    } catch (e) {
      if (!falhasCrm) log("Sem falar com o CRM:", e.message);
      falhasCrm++;
    }
    ajustarSessoes(lista);
    for (const m of enviar) await enviarUma(m);
  } finally {
    chamando = false;
    const pendencias = chamarDeNovo || fila.recebidas.length > 0 || fila.resultados.length > 0;
    // algum número mostrando QR code: chama rápido para a tela acompanhar
    const estado = [...sessoes.values()].some((s) => s.estado === "qr") ? "qr" : sessaoDe(CHIP).estado;
    agendar(esperaAteProximaChamada({ falhas: falhasCrm, pendencias, estado, ultimaAtividade, chamarEm }));
  }
}

// Liga o WhatsApp do consultor que pediu e desliga o que saiu do CRM.
function ajustarSessoes(lista) {
  const ativas = new Set([...sessoes.values()].filter(ligada).map((s) => s.id));
  const { iniciar, desligar: sair } = decidirSessoes(lista, new Set(sessoes.keys()), ativas, vinculadaNoDisco);
  for (const id of sair) desligar(sessoes.get(id));
  for (const id of iniciar) {
    const sessao = sessaoDe(id);
    sessao.aviso = null;
    logDa(sessao, "Ligando o WhatsApp do consultor.");
    conectar(sessao);
  }
}

// O consultor desligou (ou saiu do CRM): sai do WhatsApp dele e apaga a sessão deste PC.
async function desligar(sessao) {
  if (!sessao || sessao.id === CHIP || sessao.desligando) return;
  sessao.desligando = true;
  clearTimeout(sessao.agendada);
  sessao.agendada = null;
  const s = sessao.sock;
  sessao.sock = null;
  if (s) {
    try {
      await comPrazo(s.logout(), 15_000); // tira este aparelho de "Aparelhos conectados" no celular
    } catch {
      // sem conexão agora: o celular remove o aparelho sozinho depois de um tempo parado
    }
    try {
      s.end(undefined);
    } catch {
      // já estava fechado
    }
  }
  rmSync(pastaDa(sessao.id), { recursive: true, force: true });
  sessoes.delete(sessao.id);
  logDa(sessao, "WhatsApp do consultor desligado pelo CRM.");
  avisarCrm();
}

async function enviarUma({ id, telefone, texto, conexao }) {
  const sessao = sessoes.get(Number(conexao) || CHIP);
  const s = sessao?.sock;
  try {
    if (!sessao || sessao.estado !== "conectado" || !s) throw new Error("o WhatsApp deste número desconectou antes do envio");
    // aviso em grupo: o CRM já manda o endereço do grupo (...@g.us)
    let jid = telefone.endsWith("@g.us") ? telefone : sessao.jids.get(telefone);
    if (!jid) {
      const achados = await comPrazo(s.onWhatsApp(telefone));
      if (!achados?.[0]?.exists) throw new Error("este número não tem WhatsApp");
      jid = achados[0].jid;
      sessao.jids.set(telefone, jid);
    }
    const enviada = await comPrazo(s.sendMessage(jid, { text: texto }));
    fila.resultados.push({ id, ok: true, wa_id: enviada?.key?.id });
  } catch (e) {
    fila.resultados.push({ id, ok: false, erro: e.message });
  }
  salvarFila();
  ultimaAtividade = Date.now();
  await espera(PAUSA_ENVIO_MS);
}

// Lê os grupos do chip daqui a pouco; vários pedidos nesse meio-tempo viram um só.
// Usa a conexão que estiver aberta na hora (se reconectou no meio, vale a nova).
function agendarGrupos(sessao, s, ms = GRUPOS_ESPERA_MS, forcar = false) {
  if (sessao.id !== CHIP || sessao.gruposAgendada) return;
  sessao.gruposAgendada = setTimeout(() => {
    sessao.gruposAgendada = null;
    lerGrupos(sessao, sessao.sock, forcar);
  }, ms);
}

// Grupos de que o chip participa (só id e nome). Os números dos consultores não entram: é o celular deles.
// forcar: manda de novo mesmo sem mudança (o CRM pode ter perdido, por exemplo antes do SQL 027)
async function lerGrupos(sessao, s, forcar = false) {
  if (sessao.id !== CHIP || s !== sessao.sock || sessao.estado !== "conectado") return;
  try {
    const todos = await comPrazo(s.groupFetchAllParticipating());
    const grupos = Object.values(todos ?? {}).map((g) => ({ id: g.id, nome: String(g.subject ?? "").slice(0, 100) }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    if (!forcar && JSON.stringify(grupos) === JSON.stringify(sessao.grupos)) return;
    sessao.grupos = grupos;
    sessao.gruposPendentes = true;
    avisarCrm();
  } catch (e) {
    log("Não consegui ler os grupos do chip:", e.message, "(tento de novo em 5 min)");
    agendarGrupos(sessao, s, GRUPOS_DE_NOVO_MS, forcar);
  }
}

async function aoReceber(sessao, s, messages) {
  const pnDoLid = (lid) => s.signalRepository.lidMapping.getPNForLID(lid);
  const meuNumero = jidDecode(s.user?.id)?.user;
  let novas = 0;
  for (const m of messages) {
    try {
      const item = await paraCrm(m, pnDoLid, meuNumero);
      if (item) {
        fila.recebidas.push(sessao.id === CHIP ? item : { ...item, conexao: sessao.id });
        novas++;
      }
    } catch (e) {
      logDa(sessao, "Mensagem ignorada por erro:", e.message);
    }
  }
  if (novas) {
    salvarFila();
    avisarCrm();
  }
}

function agendarConexao(sessao, ms) {
  clearTimeout(sessao.agendada);
  sessao.agendada = setTimeout(() => {
    sessao.agendada = null;
    conectar(sessao);
  }, ms);
}

function aoMudarConexao(sessao, s, { connection, lastDisconnect, qr: novoQr }) {
  if (s !== sessao.sock) return;
  if (novoQr) {
    if (sessao.estado !== "qr") logDa(sessao, "Aguardando a leitura do QR code.");
    Object.assign(sessao, { estado: "qr", qr: novoQr, aviso: null, tentativas: 0 });
    avisarCrm();
  }
  if (connection === "open") {
    Object.assign(sessao, { estado: "conectado", qr: null, aviso: null, numero: jidDecode(s.user?.id)?.user ?? null, tentativas: 0 });
    logDa(sessao, "Conectado ao WhatsApp.");
    avisarCrm();
    agendarGrupos(sessao, s);
  }
  if (connection === "close") {
    Object.assign(sessao, { estado: "desconectado", qr: null, sock: null });
    const codigo = lastDisconnect?.error?.output?.statusCode;
    const consultor = sessao.id !== CHIP;
    if (codigo === DisconnectReason.loggedOut) {
      sessao.numero = null;
      sessao.jids.clear();
      rmSync(pastaDa(sessao.id), { recursive: true, force: true });
      if (consultor) {
        sessao.aviso = "O WhatsApp foi desconectado pelo celular. Para ligar de novo, clique em Conectar no seu perfil.";
        logDa(sessao, "Aparelho desconectado pelo celular.");
      } else {
        log("Aparelho desconectado pelo celular: gerando um QR code novo.");
        agendarConexao(sessao, 1000);
      }
    } else if (codigo === DisconnectReason.forbidden) {
      sessao.aviso = `O WhatsApp recusou este número (pode ser bloqueio). Abra o WhatsApp no celular ${consultor ? "do consultor" : "do chip"} e confira.`;
      logDa(sessao, "O WhatsApp recusou este número (código 403).");
      agendarConexao(sessao, ESPERA_RECUSADO_MS);
    } else if (codigo === DisconnectReason.restartRequired) {
      agendarConexao(sessao, 1000); // normal logo depois de ler o QR code
    } else if (consultor && !s.authState?.creds?.me) {
      // o consultor não leu o QR code a tempo: espera ele pedir de novo
      rmSync(pastaDa(sessao.id), { recursive: true, force: true });
      sessao.aviso = "O QR code não foi lido a tempo. Clique em Conectar de novo para gerar outro.";
      logDa(sessao, "QR code não lido a tempo.");
    } else {
      const ms = Math.min(2000 * 2 ** sessao.tentativas++, RECONEXAO_MAX_MS);
      logDa(sessao, `Conexão caiu (código ${codigo ?? "?"}). Tentando de novo em ${Math.round(ms / 1000)} s.`);
      agendarConexao(sessao, ms);
    }
    avisarCrm();
  }
}

let versao = null;
async function versaoDoWhatsapp() {
  if (versao && Date.now() - versao.em < VERSAO_VALE_MS) return versao.version;
  const { version } = await comPrazo(fetchLatestBaileysVersion(), 15_000).catch(() => ({}));
  if (version) versao = { version, em: Date.now() };
  return version;
}

async function conectar(sessao) {
  if (sessao.desligando || sessao.abrindo || sessao.sock || sessoes.get(sessao.id) !== sessao) return;
  sessao.abrindo = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(pastaDa(sessao.id));
    const version = await versaoDoWhatsapp();
    if (sessao.desligando) return;
    const s = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
      logger,
      browser: ["CRM Consorcio", "Chrome", "1.0"], // nome em "Aparelhos conectados" no celular
      markOnlineOnConnect: false,                  // senão o celular para de receber notificação
      syncFullHistory: false,
      emitOwnEvents: false,                        // o que o conector envia não volta como mensagem nova
    });
    sessao.sock = s;
    s.ev.on("creds.update", () => (s === sessao.sock ? saveCreds() : undefined));
    s.ev.on("connection.update", (u) => aoMudarConexao(sessao, s, u));
    s.ev.on("messages.upsert", ({ messages }) => aoReceber(sessao, s, messages));
    // entrou, saiu ou o grupo mudou de nome: lê a lista de novo
    for (const ev of ["groups.upsert", "groups.update", "group-participants.update"]) s.ev.on(ev, () => agendarGrupos(sessao, s));
  } catch (e) {
    logDa(sessao, "Falha ao abrir a conexão:", e.message);
    agendarConexao(sessao, RECONEXAO_MAX_MS);
  } finally {
    sessao.abrindo = false;
  }
}

process.on("unhandledRejection", (e) => log("Erro não tratado:", e?.message ?? e));
process.on("uncaughtException", (e) => {
  log("Erro fatal:", e?.stack ?? e);
  process.exit(1);
});

// Um conector só por vez: dois com a mesma sessão derrubariam um ao outro sem parar.
const trava = net.createServer((c) => c.destroy());
trava.once("error", () => {
  log("Já existe um conector ligado neste PC.");
  process.exit(3);
});
trava.listen("\\\\.\\pipe\\crm-whatsapp-conector", () => {
  log("Conector ligado.");
  conectar(sessaoDe(CHIP)); // os números dos consultores ligam quando o CRM disser quais são
  chamarCrm();
  setInterval(() => agendarGrupos(sessaoDe(CHIP), sessaoDe(CHIP).sock, 0, true), GRUPOS_MS);
});
