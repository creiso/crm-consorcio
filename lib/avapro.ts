import { timingSafeEqual } from "crypto";
import { db } from "./supabase";
import type { Perfil } from "./auth";
import { upsertLeads } from "./leads";
import { chaveConversa, leadsDosTelefones, telefoneWhatsapp } from "./whatsapp";

// Robô do AvaPro: extensão do Chrome no PC do escritório (pasta avapro-robo). Ela olha as notificações de lead
// da Ademicon, clica em "Qualificar" dentro do prazo e conta tudo ao CRM só por chamadas de saída, como o
// conector do WhatsApp. O CRM guarda, avisa a equipe pelo chip e entrega o lead para a IA começar a conversa.

export const ORIGEM_AVAPRO = "avapro";
export const PRAZO_QUALIFICAR_H = 4;   // depois disso o botão "Qualificar" some da notificação
export const LIMITE_ROBO_MIN = 15;     // sem conseguir ler as notificações há mais que isso: conta como parado
export const DIAS_PARA_DECIDIR = 7;    // lead sem decisão há mais tempo sai do aviso do Kanban (no Dash fica como "sem decisão")
const LIMITE_CONTATO_MIN = 3;          // a extensão fala com o CRM a cada minuto
const MAX_EVENTOS = 40;
const MAX_CAPTURAS = 60;
const MAX_HTML = 60_000;

const ESTADOS_ROBO = ["vigiando", "deslogado", "verificacao", "sem_resposta", "iniciando"];
// do menos para o mais definitivo: um estado nunca volta para trás
const ESTADOS_LEAD = ["recebido", "aguardando", "sem_botao", "falhou", "clicado", "qualificado"];

export type ConfigAvapro = { clicar: boolean; intervalo_min: number; avisar: string[]; primeiro_contato: boolean; primeira_mensagem: string };
export type Robo = {
  id: string; nome: string; conta: string | null; estado: string; detalhe: string | null; versao: string | null;
  visto_em: string | null; olhou_em: string | null; avisado_em: string | null; vendedor_id: string | null; criado_em: string;
};
type LeadAvapro = {
  id: string; robo_id: string; chave: string; nome: string; produto: string | null; recebido_em: string; estado: string;
  telefone: string | null; email: string | null; valor: string | null; lead_id: string | null;
};
type Campos = Record<string, unknown>;

// A extensão se autentica pelo segredo dela, não por login.
export function roboAutorizado(req: Request) {
  const segredo = process.env.AVAPRO_ROBO_SECRET;
  if (!segredo) return false;
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${segredo}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const data = (v: unknown) => {
  const d = new Date(typeof v === "string" ? v : "");
  return isNaN(d.getTime()) ? null : d;
};
const hora = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const minutosDesde = (iso: string | null, agora: Date) => (iso ? Math.floor((agora.getTime() - new Date(iso).getTime()) / 60_000) : null);
const apelido = (r: Pick<Robo, "nome" | "conta">) => r.nome || r.conta || "sem nome";
export const prazoDe = (recebidoEm: string | Date) => new Date(new Date(recebidoEm).getTime() + PRAZO_QUALIFICAR_H * 3_600_000);

// Como o robô está, para a tela e para os avisos. "ok" só quando leu as notificações há pouco tempo.
export function situacaoDoRobo(r: Pick<Robo, "estado" | "visto_em" | "olhou_em">, agora = new Date()) {
  const semContato = minutosDesde(r.visto_em, agora);
  if (semContato === null || semContato >= LIMITE_CONTATO_MIN)
    return { tipo: "off" as const, texto: "Sem contato com o CRM. Confira se o PC do escritório está ligado e se o Chrome deste acesso está aberto." };
  if (r.estado === "deslogado") return { tipo: "off" as const, texto: "O AvaPro pediu login. Entre de novo com a matrícula neste perfil do Chrome." };
  if (r.estado === "verificacao") return { tipo: "aviso" as const, texto: "O site está mostrando a verificação de segurança. Se não passar sozinha, abra a aba do AvaPro e confirme." };
  if (r.estado === "sem_resposta") return { tipo: "aviso" as const, texto: "A página do AvaPro não respondeu. O robô tenta de novo sozinho." };
  const semOlhar = minutosDesde(r.olhou_em, agora);
  if (r.estado !== "vigiando" || semOlhar === null) return { tipo: "aviso" as const, texto: "Ligando: ainda não leu as notificações." };
  if (semOlhar >= LIMITE_ROBO_MIN) return { tipo: "aviso" as const, texto: `Não consegue ler as notificações há ${semOlhar} min.` };
  return { tipo: "ok" as const, texto: `Vigiando. Leu as notificações às ${hora(new Date(r.olhou_em!))}.` };
}

// Aviso interno pelo chip do CRM. A conversa fica com a IA pausada: quem responde o aviso não vira lead
// nem recebe resposta da IA.
async function avisar(numeros: string[], mensagem: string, agora: Date) {
  const supa = db();
  for (const numero of numeros) {
    const telefone = telefoneWhatsapp(numero);
    if (!telefone) continue;
    const chave = chaveConversa(telefone);
    const { data: conversa } = await supa.from("whatsapp_conversas").select("telefone").eq("chave", chave).maybeSingle();
    const destino = conversa?.telefone ?? telefone; // o número como o WhatsApp conhece, se já houve conversa
    await supa.from("whatsapp_mensagens").insert({ telefone: destino, texto: mensagem, direcao: "enviada", origem: "crm", status: "pendente" });
    await supa.from("whatsapp_conversas").upsert({
      chave, telefone: destino, ia_pausada: true, aguardando_ia: false, motivo: "Recebe os avisos do AvaPro", pausada_em: agora.toISOString(),
    }, { onConflict: "chave" });
  }
}

function avisoDoResultado(estado: string, robo: Pick<Robo, "nome" | "conta">, lead: Pick<LeadAvapro, "nome" | "recebido_em">, detalhe: string) {
  const ate = `até ${hora(prazoDe(lead.recebido_em))}`;
  const quem = `AvaPro (${apelido(robo)})`;
  if (estado === "qualificado") return `✅ ${quem}: o robô qualificou o lead ${lead.nome}.`;
  if (estado === "clicado") return `⚠️ ${quem}: o robô clicou em Qualificar no lead ${lead.nome}, mas não deu para confirmar que valeu. Confira no AvaPro ${ate}.`;
  // "sem_botao" não avisa: a notificação do AvaPro não tem o botão, e o aviso do Kanban já pede a decisão
  if (estado === "falhou") return `⚠️ ${quem}: não consegui qualificar o lead ${lead.nome}${detalhe ? ` (${detalhe})` : ""}. Qualifique pelo AvaPro ${ate}.`;
  return null; // "aguardando": o aviso da chegada já pediu para qualificar à mão
}

// O lead qualificado entra no CRM como qualquer lead, com o consultor do acesso (ou a roleta de todas as
// equipes) e pronto para a primeira mensagem da IA. Quem já está no CRM (mesmo telefone ou e-mail) fica como
// está: nada é sobrescrito, o consultor não muda e a IA não manda "primeira mensagem" para quem já conversa.
async function entregarAoCrm(robo: Pick<Robo, "id" | "vendedor_id">, lead: LeadAvapro, telefone: string) {
  const supa = db();
  const jaExiste = (await leadsDosTelefones([telefone])).get(telefone);
  if (jaExiste) return jaExiste;
  if (lead.email) {
    const { data: mesmoEmail } = await supa.from("leads").select("id").eq("email", lead.email).order("created_at").limit(1);
    if (mesmoEmail?.length) return mesmoEmail[0].id as string;
  }
  let vendedor: string | null = null;
  if (robo.vendedor_id) {
    const { data: v } = await supa.from("vendedores").select("nome, email").eq("id", robo.vendedor_id).eq("ativo", true).maybeSingle();
    vendedor = v?.email ?? v?.nome ?? null;
  }
  await upsertLeads([{
    id: `${robo.id}:${lead.chave}`, nome: lead.nome, telefone, email: lead.email, interesse: lead.produto, valor: lead.valor,
    "criado em": lead.recebido_em, ...(vendedor ? { vendedor } : {}),
  }], ORIGEM_AVAPRO, { modo: "automatica", equipes: [] });
  return (await leadsDosTelefones([telefone])).get(telefone) ?? null;
}

async function tratarEvento(e: Campos, robo: Robo, config: ConfigAvapro, agora: Date) {
  const supa = db();
  const chave = texto(e.chave, 200);
  const doLead = () => supa.from("avapro_leads").select("*").eq("robo_id", robo.id).eq("chave", chave).maybeSingle();

  if (e.tipo === "lead") {
    const nome = texto(e.nome, 200);
    const recebido = data(e.recebido_em);
    if (!chave || !nome || !recebido) return;
    const produto = texto(e.produto, 60) || null;
    const { data: novo, error } = await supa.from("avapro_leads")
      .upsert({ robo_id: robo.id, chave, nome, produto, recebido_em: recebido.toISOString() }, { onConflict: "robo_id,chave", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(error.message);
    if (!novo?.length) return; // reenvio: a equipe já foi avisada
    await avisar(config.avisar, `🔔 Lead novo no AvaPro (${apelido(robo)}): ${nome}${produto ? ` · ${produto}` : ""}. `
      + `Chegou às ${hora(recebido)} e o prazo para qualificar vai até ${hora(prazoDe(recebido))}. `
      + "Depois marque no Kanban do CRM se ficou qualificado ou foi perdido.", agora);
    return;
  }

  if (e.tipo === "resultado") {
    const estado = texto(e.estado, 20);
    const { data: lead } = await doLead();
    if (!lead || !ESTADOS_LEAD.includes(estado) || ESTADOS_LEAD.indexOf(estado) <= ESTADOS_LEAD.indexOf(lead.estado)) return;
    const detalhe = texto(e.detalhe, 300);
    const { error } = await supa.from("avapro_leads").update({ estado, detalhe: detalhe || null, atualizado_em: agora.toISOString() }).eq("id", lead.id);
    if (error) throw new Error(error.message);
    const aviso = avisoDoResultado(estado, robo, lead as LeadAvapro, detalhe);
    if (aviso) await avisar(config.avisar, aviso, agora);
    return;
  }

  if (e.tipo === "dados") {
    const { data: atual } = await doLead();
    if (!atual) return;
    const telefone = telefoneWhatsapp(texto(e.telefone, 30));
    const lead = {
      ...(atual as LeadAvapro),
      telefone: telefone ?? atual.telefone,
      email: texto(e.email, 200).toLowerCase() || atual.email,
      valor: texto(e.valor, 40) || atual.valor,
      produto: texto(e.produto, 60) || atual.produto,
    };
    const leadId = lead.telefone && !lead.lead_id ? await entregarAoCrm(robo, lead, lead.telefone) : lead.lead_id;
    const { error } = await supa.from("avapro_leads").update({
      telefone: lead.telefone, email: lead.email, valor: lead.valor, produto: lead.produto, lead_id: leadId, atualizado_em: agora.toISOString(),
    }).eq("id", lead.id);
    if (error) throw new Error(error.message);
    return;
  }

  if (e.tipo === "captura") {
    const id = texto(e.id, 80);
    const html = typeof e.html === "string" ? e.html.slice(0, MAX_HTML) : "";
    if (!id || !html) return;
    const { error } = await supa.from("avapro_capturas").upsert({
      id, robo_id: robo.id, momento: texto(e.momento, 30) || "tela", resumo: texto(e.resumo, 500) || null, html,
    }, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
}

// Chamada da extensão: como ela está e o que aconteceu desde a última vez. A resposta leva a configuração
// e quais eventos já foram guardados (os outros ela manda de novo).
export async function receberDoRobo(corpo: unknown, agora = new Date()) {
  const c = (corpo ?? {}) as { robo?: Campos; eventos?: unknown };
  const r = c.robo ?? {};
  const id = texto(r.id, 64);
  if (!/^[a-z0-9-]{8,64}$/i.test(id)) return { status: 400, corpo: { error: "robô sem identificação" } };

  const supa = db();
  const lida = await supa.from("avapro_config").select("*").eq("id", 1).maybeSingle();
  if (lida.error || !lida.data) return { status: 503, corpo: { error: "rode o SQL 020_avapro.sql no Supabase" } };
  const config = lida.data as ConfigAvapro;

  const estado = ESTADOS_ROBO.includes(texto(r.estado, 20)) ? texto(r.estado, 20) : "iniciando";
  const olhou = data(r.olhou_em);
  const gravou = await supa.from("avapro_robos").upsert({
    id, nome: texto(r.nome, 60), conta: texto(r.conta, 120) || null, estado, detalhe: texto(r.detalhe, 300) || null,
    versao: texto(r.versao, 20) || null, visto_em: agora.toISOString(),
    // relógio do PC adiantado não pode fazer o robô parecer vivo para sempre
    ...(olhou ? { olhou_em: new Date(Math.min(olhou.getTime(), agora.getTime())).toISOString() } : {}),
  }, { onConflict: "id" }).select("*").maybeSingle();
  if (gravou.error || !gravou.data) return { status: 500, corpo: { error: gravou.error?.message ?? "não consegui registrar o robô" } };
  const robo = gravou.data as Robo;

  // em ordem e parando no primeiro erro: o que não entrou volta na próxima chamada
  const recebidos: string[] = [];
  const eventos = (Array.isArray(c.eventos) ? c.eventos : []).slice(0, MAX_EVENTOS) as Campos[];
  for (const e of eventos) {
    const idEvento = texto(e?.id, 80);
    if (!idEvento) continue;
    try {
      await tratarEvento(e, robo, config, agora);
    } catch (erro) {
      console.error("Robô AvaPro:", (erro as Error).message);
      break;
    }
    recebidos.push(idEvento);
  }
  if (eventos.some((e) => e?.tipo === "captura")) await limparCapturas();
  await vigiarRobos(agora).catch((erro) => console.error("Vigia do AvaPro:", erro.message));

  return { status: 200, corpo: { recebidos, config: { clicar: config.clicar, intervalo_min: config.intervalo_min } } };
}

async function limparCapturas() {
  const supa = db();
  const { data: antigas } = await supa.from("avapro_capturas").select("id").order("criado_em", { ascending: false }).range(MAX_CAPTURAS, MAX_CAPTURAS + 200);
  if (antigas?.length) await supa.from("avapro_capturas").delete().in("id", antigas.map((c) => c.id));
}

// Avisa a equipe uma vez quando um robô para de conseguir ler as notificações (login caiu, Chrome fechado,
// verificação de segurança) e outra quando ele volta. Chamada pelas extensões e pelo conector do WhatsApp:
// com o PC do escritório desligado ninguém chama, e a situação aparece só na tela AvaPro.
export async function vigiarRobos(agora = new Date()) {
  const supa = db();
  const { data: robos, error } = await supa.from("avapro_robos").select("*");
  if (error || !robos?.length) return; // SQL 020 ainda não rodou ou nenhuma extensão instalada
  const limite = agora.getTime() - LIMITE_ROBO_MIN * 60_000;
  const olhouHaPouco = (r: Robo) => !!r.olhou_em && new Date(r.olhou_em).getTime() >= limite;
  const parados = (robos as Robo[]).filter((r) => !r.avisado_em && !olhouHaPouco(r) && new Date(r.criado_em).getTime() < limite);
  const voltaram = (robos as Robo[]).filter((r) => r.avisado_em && olhouHaPouco(r));
  if (!parados.length && !voltaram.length) return;
  const { data: config } = await supa.from("avapro_config").select("avisar").eq("id", 1).maybeSingle();
  const numeros: string[] = config?.avisar ?? [];

  for (const r of parados) {
    // marca antes de avisar: duas chamadas ao mesmo tempo não mandam o aviso em dobro
    const { data: marcou } = await supa.from("avapro_robos").update({ avisado_em: agora.toISOString() }).eq("id", r.id).is("avisado_em", null).select("id");
    if (marcou?.length) await avisar(numeros, `⚠️ Robô do AvaPro parado (${apelido(r)}). ${situacaoDoRobo(r, agora).texto} Enquanto isso, lead novo não é qualificado sozinho.`, agora);
  }
  for (const r of voltaram) {
    const { data: marcou } = await supa.from("avapro_robos").update({ avisado_em: null }).eq("id", r.id).not("avisado_em", "is", null).select("id");
    if (marcou?.length) await avisar(numeros, `✅ Robô do AvaPro (${apelido(r)}) voltou a vigiar as notificações.`, agora);
  }
}

// Texto da primeira mensagem para os leads do AvaPro, ou null com o primeiro contato desligado
// (ou sem o SQL 020). Sem texto próprio, vale o da tela WhatsApp.
export async function primeiraMensagemDoAvapro(padrao: string) {
  const { data: config } = await db().from("avapro_config").select("primeiro_contato, primeira_mensagem").eq("id", 1).maybeSingle();
  if (!config?.primeiro_contato) return null;
  return String(config.primeira_mensagem ?? "").trim() || padrao.trim() || null;
}

// Quais robôs cada um enxerga: admin todos (null = sem filtro); consultor os acessos ligados a ele;
// coordenador os acessos dos consultores da equipe. Robô sem consultor (vai para a roleta) só o admin vê.
async function robosDoPerfil(p: Perfil): Promise<string[] | null> {
  if (p.papel === "admin") return null;
  const supa = db();
  let consultores = [p.id];
  if (p.papel === "coordenador") {
    const { data } = await supa.from("vendedores").select("id").eq("equipe_id", p.equipe_id ?? "00000000-0000-0000-0000-000000000000");
    consultores = (data ?? []).map((v) => v.id as string);
  }
  if (!consultores.length) return [];
  const { data } = await supa.from("avapro_robos").select("id").in("vendedor_id", consultores);
  return (data ?? []).map((r) => r.id as string);
}

export type LeadParaDecidir = { id: string; nome: string; produto: string | null; acesso: string; recebido_em: string; prazo: string };

// Leads do AvaPro que ainda esperam alguém marcar "Qualificado" ou "Perdido" (o aviso do Kanban).
export async function leadsParaDecidir(p: Perfil, agora = new Date()): Promise<{ leads: LeadParaDecidir[]; sqlFaltando?: boolean }> {
  const robos = await robosDoPerfil(p);
  if (robos && !robos.length) return { leads: [] };
  const desde = new Date(agora.getTime() - DIAS_PARA_DECIDIR * 86_400_000).toISOString();
  const q = db().from("avapro_leads").select("id, nome, produto, recebido_em, avapro_robos(nome, conta)")
    .is("decisao", null).gte("recebido_em", desde).order("recebido_em", { ascending: false }).limit(20);
  if (robos) q.in("robo_id", robos);
  const { data, error } = await q;
  if (error) return { leads: [], sqlFaltando: true }; // SQL 020 ou 025 ainda não rodou
  return {
    leads: (data ?? []).map((l) => {
      const robo = (Array.isArray(l.avapro_robos) ? l.avapro_robos[0] : l.avapro_robos) as Pick<Robo, "nome" | "conta"> | null;
      return {
        id: l.id, nome: l.nome, produto: l.produto, acesso: robo ? apelido(robo) : "AvaPro",
        recebido_em: l.recebido_em, prazo: prazoDe(l.recebido_em).toISOString(),
      };
    }),
  };
}

// Marca o lead como qualificado ou perdido. Vale o primeiro clique: se outra pessoa já marcou, avisa.
export async function decidirLead(p: Perfil, id: string, decisao: string, agora = new Date()) {
  if (decisao !== "qualificado" && decisao !== "perdido") return { status: 400, erro: "Escolha Qualificado ou Perdido." };
  const supa = db();
  const { data: lead } = await supa.from("avapro_leads").select("robo_id, decisao").eq("id", id).maybeSingle();
  const robos = await robosDoPerfil(p);
  if (!lead || (robos && !robos.includes(lead.robo_id))) return { status: 404, erro: "Lead do AvaPro não encontrado." };
  if (lead.decisao) return { status: 409, erro: `Outra pessoa já marcou este lead como ${lead.decisao}.` };
  const { data: marcou, error } = await supa.from("avapro_leads")
    .update({ decisao, decidido_em: agora.toISOString(), decidido_por: p.id, atualizado_em: agora.toISOString() })
    .eq("id", id).is("decisao", null).select("id");
  if (error) return { status: 500, erro: error.message };
  if (!marcou?.length) return { status: 409, erro: "Outra pessoa marcou este lead agora há pouco." };
  return { status: 200, erro: null };
}
