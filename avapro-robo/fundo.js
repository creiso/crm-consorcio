// Fundo do robô do AvaPro (fica ligado enquanto o Chrome deste perfil estiver aberto).
// A cada volta recarrega a aba fixada do AvaPro nas notificações (quem lê e clica é o pagina.js), guarda o que
// aconteceu e conta ao OnionCRM só por chamadas de saída. O que o CRM ainda não confirmou fica guardado aqui.

const VERSAO = chrome.runtime.getManifest().version;
const AVAPRO = "https://avapro.ademicon.com.br";
const NOTIFICACOES = `${AVAPRO}/notification`;
const CRM_PADRAO = "https://crm-consorcio-seven.vercel.app";
const SEM_RESPOSTA_MS = 150_000;        // a página não deu sinal depois de recarregada
const TAREFA_MS = 120_000;              // quanto tempo um clique em "Qualificar" fica esperando a captura da tela
const GUARDAR_VISTO_MS = 3 * 86_400_000;
const MAX_FILA = 120;
const LOTE = 8;                         // eventos por chamada ao CRM (captura de tela é grande)

const INICIAL = {
  roboId: null, nome: "", crmUrl: CRM_PADRAO, segredo: "", abaId: null,
  config: { clicar: true, intervalo_min: 3 },   // o CRM manda a configuração de verdade a cada contato
  estado: "iniciando", detalhe: "", conta: null, olhouEm: null, navegouEm: 0, esperando: false,
  fila: [], vistos: {}, tarefa: null, crm: { ok: null, erro: "", em: null },
};

const ler = async () => ({ ...INICIAL, ...(await chrome.storage.local.get(null)) });
const gravar = (parte) => chrome.storage.local.set(parte);
// Uma mudança por vez: duas mensagens ao mesmo tempo não apagam o que a outra gravou.
let cadeia = Promise.resolve();
function emOrdem(tarefa) {
  const feita = cadeia.then(tarefa, tarefa);
  cadeia = feita.catch(() => {});
  return feita;
}
// Só o endereço do site: quem cola "https://…vercel.app/kanban" também acerta.
function siteDoCrm(texto) {
  try {
    const u = new URL(String(texto ?? "").trim());
    return /^https?:$/.test(u.protocol) ? u.origin : CRM_PADRAO;
  } catch {
    return CRM_PADRAO;
  }
}
const evento = (tipo, dados) => ({ id: crypto.randomUUID(), tipo, em: new Date().toISOString(), ...dados });

// A aba do robô é a aba fixada do AvaPro. Depois de reiniciar o Chrome ela volta com outro número: é adotada.
async function abaDoRobo(s) {
  let aba = s.abaId == null ? null : await chrome.tabs.get(s.abaId).catch(() => null);
  if (!aba) [aba] = await chrome.tabs.query({ url: `${AVAPRO}/*`, pinned: true }).catch(() => []);
  if (!aba) aba = await chrome.tabs.create({ url: NOTIFICACOES, pinned: true, active: false }).catch(() => null);
  if (!aba) {
    // nenhuma janela aberta neste perfil
    const janela = await chrome.windows.create({ url: NOTIFICACOES, focused: false });
    aba = janela.tabs[0];
    await chrome.tabs.update(aba.id, { pinned: true }).catch(() => {});
  }
  if (aba.id !== s.abaId) await gravar({ abaId: aba.id });
  return aba;
}

async function volta(forcar = false) {
  await emOrdem(async () => {
    const s = await ler();
    if (!s.roboId) await gravar({ roboId: crypto.randomUUID() });
    const agora = Date.now();
    const intervalo = Math.min(30, Math.max(2, Number(s.config.intervalo_min) || 3)) * 60_000;
    const trabalhando = s.esperando && agora - s.navegouEm < SEM_RESPOSTA_MS;
    if (s.esperando && !trabalhando) await gravar({ esperando: false, estado: "sem_resposta", detalhe: "A página do AvaPro não respondeu ao robô." });
    // não recarrega no meio de uma volta; 10 s de folga porque o alarme de um minuto não cai em cima do intervalo
    if (forcar || (!trabalhando && agora - s.navegouEm >= intervalo - 10_000)) {
      const aba = await abaDoRobo(s);
      await chrome.tabs.update(aba.id, { url: NOTIFICACOES });
      await gravar({ navegouEm: agora, esperando: true });
    }
    const vistos = Object.fromEntries(Object.entries(s.vistos).filter(([, v]) => agora - (v.em ?? 0) < GUARDAR_VISTO_MS));
    if (Object.keys(vistos).length !== Object.keys(s.vistos).length) await gravar({ vistos });
  });
  await falarComCrm();
}

// ---------- conversa com o CRM ----------

let falando = false;
let falarDeNovo = false;

async function falarComCrm() {
  if (falando) {
    falarDeNovo = true;
    return;
  }
  falando = true;
  try {
    for (let i = 0; i < 6; i++) {
      falarDeNovo = false;
      const sobrou = await chamarCrm();
      if (!sobrou && !falarDeNovo) break;
    }
  } finally {
    falando = false;
  }
}

// Devolve true quando ainda há eventos esperando e vale chamar de novo.
async function chamarCrm() {
  const s = await ler();
  if (!s.roboId) return false;
  if (!s.segredo || !s.crmUrl) {
    await gravar({ crm: { ok: false, erro: "Falta o segredo do CRM. Abra a configuração do robô.", em: Date.now() } });
    return false;
  }
  const eventos = s.fila.slice(0, LOTE);
  try {
    const r = await fetch(`${siteDoCrm(s.crmUrl)}/api/avapro/robo`, {
      method: "POST",
      headers: { authorization: `Bearer ${s.segredo}`, "content-type": "application/json" },
      body: JSON.stringify({
        robo: { id: s.roboId, nome: s.nome, conta: s.conta, estado: s.estado, detalhe: s.detalhe, versao: VERSAO, olhou_em: s.olhouEm },
        eventos,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const j = await r.json().catch(() => ({}));
    // "não autenticado" vem do login do CRM: a rota do robô ainda não existe na versão publicada
    if (r.status === 404 || j.error === "não autenticado") throw new Error("O CRM publicado ainda não tem o robô. Publique a versão nova do CRM.");
    if (r.status === 401) throw new Error("O CRM recusou o segredo. Confira a configuração do robô.");
    if (!r.ok) throw new Error(j.error || `O CRM respondeu ${r.status}.`);
    const recebidos = new Set(j.recebidos ?? []);
    return await emOrdem(async () => {
      const atual = await ler();
      const fila = atual.fila.filter((e) => !recebidos.has(e.id));
      await gravar({ fila, config: { ...atual.config, ...(j.config ?? {}) }, crm: { ok: true, erro: "", em: Date.now() } });
      return fila.length > 0 && recebidos.size > 0;
    });
  } catch (erro) {
    await gravar({ crm: { ok: false, erro: String(erro?.message ?? erro), em: Date.now() } });
    return false;
  }
}

// ---------- mensagens da página, da janelinha e da configuração ----------

async function resumo() {
  const s = await ler();
  return {
    versao: VERSAO, nome: s.nome, conta: s.conta, estado: s.estado, detalhe: s.detalhe, olhouEm: s.olhouEm, navegouEm: s.navegouEm,
    config: s.config, crm: s.crm, crmUrl: s.crmUrl, temSegredo: !!s.segredo, naFila: s.fila.length,
    leads: Object.values(s.vistos).sort((a, b) => (b.em ?? 0) - (a.em ?? 0)).slice(0, 5).map((v) => ({ nome: v.nome, estado: v.estado, detalhe: v.detalhe ?? "", em: v.em })),
  };
}

// O que a página do AvaPro conta. Só vale vindo da aba do robô.
function anotar(s, m) {
  const agora = Date.now();
  const vistos = { ...s.vistos };
  const fila = [...s.fila];
  const muda = {};
  const visto = (chave) => vistos[chave] ?? { estado: "recebido", tentativas: 0, em: agora };

  if (m.tipo === "estado") Object.assign(muda, { estado: m.estado, detalhe: m.detalhe ?? "", esperando: false });
  if (m.tipo === "olhou") Object.assign(muda, { estado: "vigiando", detalhe: "", conta: m.conta ?? s.conta, olhouEm: new Date().toISOString() });
  if (m.tipo === "erro") Object.assign(muda, { detalhe: `O robô tropeçou na tela: ${m.detalhe}` });
  if (m.tipo === "fim") muda.esperando = false;
  if (m.tipo === "tarefa_feita") muda.tarefa = null;

  if (m.tipo === "lead") {
    vistos[m.lead.chave] = { estado: "recebido", tentativas: 0, nome: m.lead.nome, em: agora };
    fila.push(evento("lead", m.lead));
    chrome.notifications.create({ type: "basic", iconUrl: "icone.png", title: "Lead novo no AvaPro", message: `${m.lead.nome}${m.lead.produto ? ` · ${m.lead.produto}` : ""}` }, () => void chrome.runtime.lastError);
  }
  if (m.tipo === "vai_clicar") {
    vistos[m.chave] = { ...visto(m.chave), viuBotao: true };
    muda.tarefa = { chave: m.chave, nome: m.nome, em: agora };
  }
  if (m.tipo === "resultado") {
    const antes = visto(m.chave);
    vistos[m.chave] = { ...antes, ...(m.extra ?? {}), estado: m.estado, detalhe: m.detalhe ?? "", tentativas: (antes.tentativas ?? 0) + 1 };
    // o CRM só precisa saber quando muda (com o clique desligado, "aguardando" se repete a cada volta)
    if (antes.estado !== m.estado) fila.push(evento("resultado", { chave: m.chave, estado: m.estado, detalhe: m.detalhe ?? "" }));
  }
  if (m.tipo === "dados") {
    vistos[m.chave] = { ...visto(m.chave), entregue: true, detalhe: "" };
    fila.push(evento("dados", { chave: m.chave, ...m.dados }));
  }
  if (m.tipo === "sem_dados") {
    const antes = visto(m.chave);
    vistos[m.chave] = { ...antes, buscas: (antes.buscas ?? 0) + 1, detalhe: m.motivo ?? "" };
  }
  if (m.tipo === "captura" && m.html) fila.push(evento("captura", { momento: m.momento, resumo: m.resumo ?? "", html: m.html }));

  // fila cheia (CRM fora do ar há muito tempo): as capturas mais antigas saem primeiro
  while (fila.length > MAX_FILA) {
    const i = fila.findIndex((e) => e.tipo === "captura");
    fila.splice(i < 0 ? 0 : i, 1);
  }
  return { ...muda, vistos, fila };
}

async function receber(m, remetente) {
  const s = await ler();
  const daAbaDoRobo = remetente.tab?.id != null && remetente.tab.id === s.abaId;

  if (m.tipo === "ola") {
    const tarefa = daAbaDoRobo && s.tarefa && Date.now() - s.tarefa.em < TAREFA_MS ? s.tarefa : null;
    return { robo: daAbaDoRobo, config: s.config, vistos: s.vistos, tarefa };
  }
  // janelinha e tela de configuração da própria extensão (a página do AvaPro tem outro endereço)
  if (!remetente.tab || (remetente.url ?? "").startsWith(chrome.runtime.getURL(""))) {
    if (m.tipo === "salvar") {
      await gravar({ nome: String(m.nome ?? "").trim(), crmUrl: siteDoCrm(m.crmUrl), ...(m.segredo ? { segredo: String(m.segredo).trim() } : {}) });
      await falarComCrm();
    }
    if (m.tipo === "olhar_agora") await volta(true);
    return resumo();
  }
  if (!daAbaDoRobo) return null;
  await emOrdem(async () => gravar(anotar(await ler(), m)));
  // o que importa para a equipe vai na hora; o resto segue na volta de um minuto
  if (["lead", "resultado", "dados", "estado", "fim"].includes(m.tipo)) falarComCrm();
  return true;
}

chrome.runtime.onMessage.addListener((m, remetente, responder) => {
  if (m?.tipo === "espera") {
    // relógio para a página: em aba escondida os dela atrasam
    setTimeout(() => responder(true), Math.min(Math.max(Number(m.ms) || 0, 0), 25_000));
    return true;
  }
  receber(m ?? {}, remetente).then(responder, (erro) => responder({ erro: String(erro?.message ?? erro) }));
  return true;
});

chrome.alarms.onAlarm.addListener((alarme) => {
  if (alarme.name === "volta") volta();
});

function ligar() {
  chrome.alarms.create("volta", { periodInMinutes: 1 });
  volta();
}
chrome.runtime.onStartup.addListener(ligar);
chrome.runtime.onInstalled.addListener(async () => {
  ligar();
  if (!(await ler()).segredo) chrome.runtime.openOptionsPage();
});
