import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { vigiarRobos } from "@/lib/avapro";
import { atualizarConversas, criarLeadsDoWhatsapp, iniciarConversas, marcarLead, responderConversas } from "@/lib/ia";
import {
  CHIP, LIMITE_ENVIANDO_MIN, LIMITE_PENDENTE_MIN, PEDIDO_VALE_MS, chaveConversa, chaveDaConversa, conectorAutorizado, leadsComDono,
  lerConexoes, type Conexao,
} from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // a resposta da IA é gerada dentro desta chamada

type Recebida = { wa_id: string; telefone: string; texto: string; em: string; de_mim?: boolean; nome?: string | null; conexao?: number };
type Resultado = { id: string; ok: boolean; wa_id?: string; erro?: string };
type Grupo = { id: string; nome: string };
type Estado = { id: number; estado?: string; qr?: string | null; numero?: string | null; aviso?: string | null; grupos?: Grupo[] };
type Corpo = Omit<Estado, "id"> & { conexoes?: Estado[]; recebidas?: Recebida[]; resultados?: Resultado[] };

// O conector chama a cada poucos segundos; os robôs do AvaPro só precisam ser conferidos de vez em quando.
const VIGIA_AVAPRO_MS = 60_000;
let vigiaAvaproEm = 0;

const estadoValido = (e?: string) => (["conectado", "qr", "desconectado"].includes(e ?? "") ? e! : "desconectado");

const TELEFONE_BR = /^55\d{10,11}$/;

// No WhatsApp de um consultor entram as conversas com os leads dele (ou com lead, que já existiam ali) e com os
// números de teste. Amigos, família e qualquer outra conversa do celular dele não são guardados no CRM.
// Com "IA para todos os contatos" (SQL 024), quem chamar e ainda não for lead de ninguém também entra e vira
// lead dele ("novos") — menos quem ele mesmo chamou pelo celular: dessa conversa só fica a marca ("pessoais"),
// sem o texto, para a IA não entrar quando a pessoa responder.
async function separarDoConsultor(recebidas: Recebida[], donos: Map<string, { id: string; vendedor_id: string | null }>, conexoes: Map<number, Conexao>) {
  const doConsultor = recebidas.filter((m) => m.conexao !== CHIP);
  if (!doConsultor.length) return { ficam: recebidas, novos: [], pessoais: [] };
  const supa = db();
  const chaves = [...new Set(doConsultor.map((m) => chaveDaConversa(m.telefone, m.conexao)))];
  const [{ data: ia }, { data: jaExistem }] = await Promise.all([
    supa.from("whatsapp_ia").select("modo, numeros_teste").eq("id", 1).maybeSingle(),
    supa.from("whatsapp_conversas").select("chave, lead_id").in("chave", chaves),
  ]);
  const testes = new Set(((ia?.numeros_teste ?? []) as string[]).map(chaveConversa));
  const comLead = new Set((jaExistem ?? []).filter((c) => c.lead_id).map((c) => c.chave));
  const pessoal = new Set((jaExistem ?? []).filter((c) => !c.lead_id).map((c) => c.chave));
  const ficam: Recebida[] = [], novos: Recebida[] = [], pessoais: Recebida[] = [];
  for (const m of recebidas) {
    if (m.conexao === CHIP) { ficam.push(m); continue; }
    const conexao = conexoes.get(m.conexao!);
    if (!conexao?.vendedor_id) continue; // número que não é mais de ninguém no CRM
    const chave = chaveDaConversa(m.telefone, m.conexao);
    if (testes.has(chaveConversa(m.telefone)) || comLead.has(chave) || donos.get(m.telefone)?.vendedor_id === conexao.vendedor_id) {
      ficam.push(m);
      continue;
    }
    // só leads; lead de outro consultor (fica com ele); contato sem telefone conhecido: não entra
    if (conexao.ia_para !== "todos" || donos.has(m.telefone) || !TELEFONE_BR.test(m.telefone)) continue;
    if (m.de_mim) pessoais.push(m);
    else if (!pessoal.has(chave) && ia?.modo === "ligada") novos.push(m);
  }
  // falou pelo celular com a pessoa nesta mesma leva: a conversa é do consultor
  const chamou = new Set(pessoais.map((m) => chaveDaConversa(m.telefone, m.conexao)));
  return { ficam, novos: novos.filter((m) => !chamou.has(chaveDaConversa(m.telefone, m.conexao))), pessoais };
}

// Marca (sem guardar o texto) a conversa que o consultor começou pelo celular com quem não é lead.
async function marcarConversasPessoais(pessoais: Recebida[], agora: Date) {
  const marcas = new Map(pessoais.map((m) => {
    const chave = chaveDaConversa(m.telefone, m.conexao);
    return [chave, {
      chave, telefone: m.telefone, conexao_id: m.conexao, lead_id: null, aguardando_ia: false, tentativas_ia: 0,
      ia_pausada: true, motivo: "Conversa do consultor pelo celular", pausada_em: agora.toISOString(),
    }];
  }));
  if (marcas.size) await db().from("whatsapp_conversas").upsert([...marcas.values()], { onConflict: "chave" });
}

// Quem chamou o WhatsApp de um consultor com "IA para todos os contatos" vira lead dele (não vai para a roleta).
async function criarLeadsDosConsultores(novos: Recebida[], leads: Map<string, string>, conexoes: Map<number, Conexao>, agora: Date) {
  const porConexao = new Map<number, Recebida[]>();
  for (const m of novos) porConexao.set(m.conexao!, [...(porConexao.get(m.conexao!) ?? []), m]);
  if (!porConexao.size) return;
  const ids = [...new Set([...porConexao.keys()].map((c) => conexoes.get(c)?.vendedor_id).filter(Boolean))] as string[];
  const { data: consultores } = await db().from("vendedores").select("id, equipe_id").in("id", ids).eq("ativo", true);
  for (const [conexao, mensagens] of porConexao) {
    const dono = (consultores ?? []).find((v) => v.id === conexoes.get(conexao)?.vendedor_id);
    if (!dono) continue; // consultor desativado: ninguém recebe o lead
    await criarLeadsDoWhatsapp(mensagens, leads, agora, { conexao, vendedor_id: dono.id, equipe_id: dono.equipe_id ?? null })
      .catch((e) => console.error("Lead do WhatsApp do consultor:", e.message));
  }
}

// Rota principal do conector (autenticada pelo segredo dele, não por login).
// Ele conta como está cada número e o que chegou; a resposta traz o que ele precisa enviar e quais números manter.
// O conector antigo manda só a situação do chip (estado, qr...); o novo manda a lista "conexoes".
export async function POST(req: Request) {
  if (!conectorAutorizado(req)) return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  const c = (await req.json().catch(() => ({}))) as Corpo;
  const supa = db();
  const agora = new Date();

  const { conexoes: cadastradas, multi } = await lerConexoes();
  if (!cadastradas.some((x) => x.id === CHIP)) return NextResponse.json({ error: "rode o SQL 016_whatsapp.sql no Supabase" }, { status: 503 });
  const porId = new Map(cadastradas.map((x) => [x.id, x]));
  const estados: Estado[] = (Array.isArray(c.conexoes) ? c.conexoes : [{ ...c, id: CHIP }])
    .map((e) => ({ ...e, id: Number(e.id) })).filter((e) => porId.has(e.id) && (e.id === CHIP || multi));

  for (const e of estados) {
    const estado = estadoValido(e.estado);
    const atualizacao: Record<string, unknown> = {
      estado, qr: estado === "qr" ? e.qr ?? null : null, numero: e.numero ?? null, aviso: e.aviso ?? null, visto_em: agora.toISOString(),
    };
    // o mesmo número ligado duas vezes (o chip ou o de outro consultor): este é desligado
    const repetido = e.id !== CHIP && e.numero && cadastradas.some((o) => o.id !== e.id && (o.id === CHIP || o.ativa) && o.numero === e.numero);
    if (repetido) Object.assign(atualizacao, { ativa: false, aviso: "Este número já está ligado ao CRM (no chip da empresa ou com outro consultor)." });
    const { error } = await supa.from("whatsapp_conexao").update(atualizacao).eq("id", e.id);
    if (error && e.id === CHIP) return NextResponse.json({ error: "rode o SQL 016_whatsapp.sql no Supabase" }, { status: 503 });
    if (repetido) porId.set(e.id, { ...porId.get(e.id)!, ativa: false });
    // grupos do chip (só vêm quando mudaram): a tela da IA mostra para escolher o grupo dos leads prontos.
    // Separado do resto: sem o SQL 027 a coluna não existe, e isso não pode atrapalhar o conector.
    if (e.id === CHIP && Array.isArray(e.grupos)) {
      const grupos = e.grupos.filter((g) => typeof g?.id === "string" && g.id.endsWith("@g.us"))
        .slice(0, 500).map((g) => ({ id: g.id, nome: String(g.nome ?? "").slice(0, 100) }));
      await supa.from("whatsapp_conexao").update({ grupos, grupos_em: agora.toISOString() }).eq("id", CHIP);
    }
  }

  // o que chegou (mensagem de cliente ou digitada no celular); wa_id repetido é ignorado
  const chegaram = (c.recebidas ?? []).filter((m) => m.wa_id && m.telefone && m.texto)
    .map((m) => ({ ...m, conexao: Number(m.conexao) || CHIP }))
    .filter((m) => m.conexao === CHIP || (multi && porId.get(m.conexao)?.ativa));
  if (chegaram.length) {
    const donos = await leadsComDono(chegaram.map((m) => m.telefone));
    const leads = new Map([...donos].map(([t, l]) => [t, l.id]));
    const { ficam, novos, pessoais } = await separarDoConsultor(chegaram, donos, porId);
    // quem chamou sem ser lead vira lead antes de gravar: as mensagens e a conversa já saem ligadas a ele
    await criarLeadsDoWhatsapp(ficam.filter((m) => m.conexao === CHIP), leads, agora).catch((e) => console.error("Lead do WhatsApp:", e.message));
    await criarLeadsDosConsultores(novos, leads, porId, agora);
    await marcarConversasPessoais(pessoais, agora).catch((e) => console.error("Conversa pessoal WhatsApp:", e.message));
    // de quem chamou o consultor, só entra quem virou lead (número de teste, fora do Brasil, IA desligada... fica de fora)
    const entram = new Set([...ficam, ...novos.filter((m) => leads.has(m.telefone))]);
    const recebidas = chegaram.filter((m) => entram.has(m));
    if (recebidas.length) {
      const { error } = await supa.from("whatsapp_mensagens").upsert(recebidas.map((m) => ({
        wa_id: m.wa_id,
        telefone: m.telefone,
        lead_id: leads.get(m.telefone) ?? null,
        texto: m.texto,
        direcao: m.de_mim ? "enviada" : "recebida",
        origem: m.de_mim ? "celular" : "cliente",
        status: m.de_mim ? "enviada" : "recebida",
        criada_em: m.em,
        enviada_em: m.de_mim ? m.em : null,
        ...(m.conexao !== CHIP ? { conexao_id: m.conexao } : {}),
      })), { onConflict: "wa_id", ignoreDuplicates: true });
      // sem confirmar, o conector tenta de novo na próxima chamada
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      await atualizarConversas(recebidas, leads, agora).catch((e) => console.error("Conversas WhatsApp:", e.message));
    }
  }

  for (const r of c.resultados ?? []) {
    const { data: atualizada } = await supa.from("whatsapp_mensagens").update(r.ok
      ? { status: "enviada", wa_id: r.wa_id ?? null, enviada_em: agora.toISOString(), erro: null }
      : { status: "falhou", erro: r.erro ?? "falha no envio" }).eq("id", r.id).eq("status", "enviando").select("origem, lead_id");
    // a mensagem da IA não saiu (ex.: número sem WhatsApp): o consultor precisa saber
    if (!r.ok && atualizada?.[0]?.origem === "ia") await marcarLead(atualizada[0].lead_id, "aguardando", `A mensagem da IA não saiu: ${r.erro ?? "falha no envio"}`);
  }

  const minutosAtras = (m: number) => new Date(agora.getTime() - m * 60000).toISOString();
  await supa.from("whatsapp_mensagens").update({ status: "falhou", erro: "o conector não confirmou o envio (confira no celular)" })
    .eq("status", "enviando").lt("enviando_em", minutosAtras(LIMITE_ENVIANDO_MIN));
  await supa.from("whatsapp_mensagens").update({ status: "expirada", erro: `ficou mais de ${LIMITE_PENDENTE_MIN} min na fila com o WhatsApp fora do ar` })
    .eq("status", "pendente").lt("criada_em", minutosAtras(LIMITE_PENDENTE_MIN));

  // robô do AvaPro que parou de vigiar: o aviso entra na fila e sai nesta mesma chamada
  if (agora.getTime() - vigiaAvaproEm > VIGIA_AVAPRO_MS) {
    vigiaAvaproEm = agora.getTime();
    await vigiarRobos(agora).catch((e) => console.error("Vigia do AvaPro:", e.message));
  }

  // números que o conector deve manter: o chip e o de cada consultor ligado. "conectar" = mostrar o QR code agora.
  const manter = [...porId.values()].filter((x) => x.id === CHIP || (x.ativa && x.vendedor_id)).map((x) => ({
    id: x.id,
    conectar: x.id !== CHIP && !!x.pedido_em && agora.getTime() - new Date(x.pedido_em).getTime() < PEDIDO_VALE_MS,
  }));

  // entrega a fila só pelos números conectados; "enviando" impede de sair duas vezes
  const conectadas = new Set(estados.filter((e) => estadoValido(e.estado) === "conectado" && (e.id === CHIP || porId.get(e.id)?.ativa)).map((e) => e.id));
  if (!conectadas.size) return NextResponse.json({ enviar: [], conexoes: manter });
  const chamarEm = await responderConversas(agora, conectadas).catch((e) => {
    console.error("IA WhatsApp:", e.message);
    return null;
  });
  await iniciarConversas(agora, conectadas).catch((e) => console.error("Primeira mensagem WhatsApp:", e.message));
  const fila = supa.from("whatsapp_mensagens").select("id").eq("status", "pendente").order("criada_em").limit(5);
  if (multi) fila.in("conexao_id", [...conectadas]);
  const { data: pendentes } = await fila;
  const ids = (pendentes ?? []).map((m) => m.id);
  const { data: saindo } = ids.length
    ? await supa.from("whatsapp_mensagens").update({ status: "enviando", enviando_em: agora.toISOString() })
      .in("id", ids).eq("status", "pendente").select(multi ? "id, telefone, texto, conexao_id" : "id, telefone, texto")
    : { data: [] };
  const enviar = ((saindo ?? []) as unknown as { id: string; telefone: string; texto: string; conexao_id?: number }[])
    .map(({ conexao_id, ...m }) => ({ ...m, conexao: conexao_id ?? CHIP }));
  return NextResponse.json({ enviar, conexoes: manter, chamar_em_ms: chamarEm });
}
