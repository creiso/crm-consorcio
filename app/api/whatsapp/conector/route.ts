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
type Estado = { id: number; estado?: string; qr?: string | null; numero?: string | null; aviso?: string | null };
type Corpo = Omit<Estado, "id"> & { conexoes?: Estado[]; recebidas?: Recebida[]; resultados?: Resultado[] };

// O conector chama a cada poucos segundos; os robôs do AvaPro só precisam ser conferidos de vez em quando.
const VIGIA_AVAPRO_MS = 60_000;
let vigiaAvaproEm = 0;

const estadoValido = (e?: string) => (["conectado", "qr", "desconectado"].includes(e ?? "") ? e! : "desconectado");

// No WhatsApp de um consultor só entram as conversas com os leads dele (ou que já existiam ali) e com os números
// de teste. Amigos, família e qualquer outra conversa do celular dele não são guardados no CRM.
async function soDoTrabalho(recebidas: Recebida[], donos: Map<string, { id: string; vendedor_id: string | null }>, conexoes: Map<number, Conexao>) {
  const doConsultor = recebidas.filter((m) => m.conexao !== CHIP);
  if (!doConsultor.length) return recebidas;
  const supa = db();
  const chaves = [...new Set(doConsultor.map((m) => chaveDaConversa(m.telefone, m.conexao)))];
  const [{ data: ia }, { data: jaExistem }] = await Promise.all([
    supa.from("whatsapp_ia").select("numeros_teste").eq("id", 1).maybeSingle(),
    supa.from("whatsapp_conversas").select("chave").in("chave", chaves),
  ]);
  const testes = new Set(((ia?.numeros_teste ?? []) as string[]).map(chaveConversa));
  const existentes = new Set((jaExistem ?? []).map((c) => c.chave));
  return recebidas.filter((m) => {
    if (m.conexao === CHIP) return true;
    const dono = conexoes.get(m.conexao!)?.vendedor_id;
    if (!dono) return false; // número que não é mais de ninguém no CRM
    return testes.has(chaveConversa(m.telefone)) || existentes.has(chaveDaConversa(m.telefone, m.conexao))
      || donos.get(m.telefone)?.vendedor_id === dono;
  });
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
  }

  // o que chegou (mensagem de cliente ou digitada no celular); wa_id repetido é ignorado
  const chegaram = (c.recebidas ?? []).filter((m) => m.wa_id && m.telefone && m.texto)
    .map((m) => ({ ...m, conexao: Number(m.conexao) || CHIP }))
    .filter((m) => m.conexao === CHIP || (multi && porId.get(m.conexao)?.ativa));
  if (chegaram.length) {
    const donos = await leadsComDono(chegaram.map((m) => m.telefone));
    const leads = new Map([...donos].map(([t, l]) => [t, l.id]));
    const recebidas = await soDoTrabalho(chegaram, donos, porId);
    // quem chamou o chip sem ser lead vira lead antes de gravar: as mensagens e a conversa já saem ligadas a ele
    await criarLeadsDoWhatsapp(recebidas.filter((m) => m.conexao === CHIP), leads, agora).catch((e) => console.error("Lead do WhatsApp:", e.message));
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
