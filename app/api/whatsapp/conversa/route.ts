import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi, type Perfil } from "@/lib/auth";
import { marcarLead } from "@/lib/ia";
import { CHIP, chaveDaConversa, conexaoNoAr, lerConexoes, telefoneWhatsapp, variacoesCelular } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

type ConversaLinha = { chave: string; telefone: string; lead_id: string | null; conexao_id?: number; ultima_recebida_em: string | null; ia_pausada: boolean; motivo: string | null; aguardando_ia: boolean };

// Conversa de um lead no painel do Kanban: as mesmas regras de quem vê o quê da rota de leads.
async function leadPermitido(p: Perfil, id: string | null) {
  if (!id) return null;
  const { data: lead } = await db().from("leads").select("id, telefone, vendedor_id, equipe_id").eq("id", id).maybeSingle();
  if (!lead) return null;
  if (p.papel === "admin") return lead;
  if (p.papel === "coordenador" && lead.equipe_id && lead.equipe_id === p.equipe_id) return lead;
  if (p.papel === "vendedor" && lead.vendedor_id === p.id) return lead;
  return null;
}

// As conversas do lead em cada número (chip e WhatsApp dos consultores) e por qual número falar com ele:
// o da conversa em que o cliente escreveu por último; sem conversa, o WhatsApp do consultor do lead
// (se estiver no ar) ou o chip.
async function conversasDoLead(tel: string, vendedorId: string | null) {
  const { conexoes, multi } = await lerConexoes();
  const ids = multi ? conexoes.filter((c) => c.id === CHIP || c.ativa).map((c) => c.id) : [CHIP];
  const { data, error } = await db().from("whatsapp_conversas").select("*").in("chave", ids.map((id) => chaveDaConversa(tel, id)));
  const conversas = ((data ?? []) as ConversaLinha[]).map((c) => ({ ...c, conexao_id: c.conexao_id ?? CHIP }))
    .sort((a, b) => (b.ultima_recebida_em ?? "").localeCompare(a.ultima_recebida_em ?? ""));
  const doConsultor = multi && vendedorId ? conexoes.find((c) => c.vendedor_id === vendedorId && conexaoNoAr(c)) : undefined;
  const conexao = conversas[0]?.conexao_id ?? doConsultor?.id ?? CHIP;
  return { conversas, conexao, conexoes, multi, erro: error };
}

// Nome de cada número para a tela: "chip da empresa" ou "WhatsApp de Fulano"
async function nomesDosNumeros(ids: number[], conexoes: { id: number; vendedor_id: string | null }[]) {
  const donos = conexoes.filter((c) => ids.includes(c.id) && c.vendedor_id).map((c) => c.vendedor_id!);
  const { data } = donos.length ? await db().from("vendedores").select("id, nome").in("id", donos) : { data: [] };
  return Object.fromEntries(ids.map((id) => {
    const dono = conexoes.find((c) => c.id === id)?.vendedor_id;
    const nome = data?.find((v) => v.id === dono)?.nome;
    return [id, id === CHIP ? "chip da empresa" : `WhatsApp de ${nome ?? "um consultor"}`];
  }));
}

export async function GET(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const lead = await leadPermitido(p, new URL(req.url).searchParams.get("lead"));
  if (!lead) return NextResponse.json({ error: "lead não encontrado" }, { status: 404 });
  const tel = telefoneWhatsapp(lead.telefone);
  if (!tel) return NextResponse.json({ semTelefone: true });
  const { conversas, conexao, conexoes, multi, erro } = await conversasDoLead(tel, lead.vendedor_id);
  if (erro) return NextResponse.json({ sqlFaltando: true });
  const { data: mensagens } = await db().from("whatsapp_mensagens")
    .select(multi ? "id, direcao, origem, texto, status, erro, criada_em, conexao_id" : "id, direcao, origem, texto, status, erro, criada_em")
    .in("telefone", variacoesCelular(tel)).order("criada_em", { ascending: false }).limit(50);
  const lista = ((mensagens ?? []) as unknown as { conexao_id?: number }[]).reverse();
  // o nome de cada número só aparece quando a conversa passou por mais de um
  const usados = [...new Set([...lista.map((m) => m.conexao_id ?? CHIP), conexao])];
  return NextResponse.json({
    conversa: conversas.find((c) => c.conexao_id === conexao) ?? null,
    mensagens: lista,
    numeros: usados.length > 1 || conexao !== CHIP ? await nomesDosNumeros(usados, conexoes) : null,
    numeroDaResposta: conexao,
  });
}

// O consultor responde pelo CRM: a mensagem sai pelo número da conversa e a IA para nela.
export async function POST(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const { lead: leadId, texto } = await req.json().catch(() => ({}));
  const lead = await leadPermitido(p, leadId);
  if (!lead) return NextResponse.json({ error: "lead não encontrado" }, { status: 404 });
  const tel = telefoneWhatsapp(lead.telefone);
  const msg = String(texto ?? "").trim();
  if (!tel) return NextResponse.json({ error: "Este lead não tem telefone válido." }, { status: 400 });
  if (!msg) return NextResponse.json({ error: "Escreva a mensagem." }, { status: 400 });
  if (msg.length > 4000) return NextResponse.json({ error: "Mensagem longa demais (máx. 4000 caracteres)." }, { status: 400 });

  const supa = db();
  const { conversas, conexao } = await conversasDoLead(tel, lead.vendedor_id);
  const atual = conversas.find((c) => c.conexao_id === conexao);
  const telefone = atual?.telefone ?? tel; // o número como o WhatsApp conhece, se já houve conversa
  const doNumero = conexao !== CHIP ? { conexao_id: conexao } : {};
  const { error } = await supa.from("whatsapp_mensagens").insert({
    telefone, texto: msg, lead_id: lead.id, direcao: "enviada", origem: "crm", status: "pendente", criada_por: p.id, ...doNumero,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await supa.from("whatsapp_conversas").upsert({
    chave: chaveDaConversa(tel, conexao), telefone, lead_id: lead.id, aguardando_ia: false, tentativas_ia: 0, ...doNumero,
    ia_pausada: true, motivo: `${p.nome} assumiu a conversa`, pausada_em: new Date().toISOString(),
  }, { onConflict: "chave" });
  await marcarLead(lead.id, "consultor");
  return NextResponse.json({ ok: true });
}

// Pausar a IA, devolver a conversa para ela ou tirar o aviso do card (o consultor já atendeu por fora).
// Pelo lead (Kanban: vale para a conversa dele em todos os números) ou pela chave da conversa (tela WhatsApp, só admin).
export async function PATCH(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const { lead: leadId, chave: chaveAdmin, acao } = await req.json().catch(() => ({}));
  if (acao !== "pausar" && acao !== "devolver" && acao !== "visto") return NextResponse.json({ error: "ação desconhecida" }, { status: 400 });
  const supa = db();

  // as conversas que a ação atinge; a primeira é a "atual" (criada se ainda não existir)
  let alvo: { chave: string; telefone: string; conexao: number; existe: boolean }[];
  let lead: string | null;
  let multi: boolean;
  if (leadId) {
    const l = await leadPermitido(p, leadId);
    const tel = telefoneWhatsapp(l?.telefone);
    if (!l || !tel) return NextResponse.json({ error: "lead não encontrado" }, { status: 404 });
    const doLead = await conversasDoLead(tel, l.vendedor_id);
    const atual = doLead.conversas.find((c) => c.conexao_id === doLead.conexao);
    alvo = [
      { chave: chaveDaConversa(tel, doLead.conexao), telefone: atual?.telefone ?? tel, conexao: doLead.conexao, existe: !!atual },
      ...doLead.conversas.filter((c) => c.conexao_id !== doLead.conexao).map((c) => ({ chave: c.chave, telefone: c.telefone, conexao: c.conexao_id, existe: true })),
    ];
    lead = l.id;
    multi = doLead.multi;
  } else {
    if (p.papel !== "admin") return NextResponse.json({ error: "apenas administradores" }, { status: 403 });
    const { data: c } = await supa.from("whatsapp_conversas").select("*").eq("chave", String(chaveAdmin ?? "")).maybeSingle();
    if (!c) return NextResponse.json({ error: "conversa não encontrada" }, { status: 404 });
    alvo = [{ chave: c.chave, telefone: c.telefone, conexao: c.conexao_id ?? CHIP, existe: true }];
    lead = c.lead_id;
    multi = "conexao_id" in c;
  }

  if (acao === "visto") {
    await marcarLead(lead, "consultor");
    return NextResponse.json({ ok: true });
  }
  for (const [i, c] of alvo.entries()) {
    if (i > 0 && !c.existe) continue;
    const doNumero = c.conexao !== CHIP ? { conexao_id: c.conexao } : {};
    let mudanca: Record<string, unknown>;
    if (acao === "pausar") {
      mudanca = { aguardando_ia: false, tentativas_ia: 0, ia_pausada: true, motivo: `Pausada por ${p.nome}`, pausada_em: new Date().toISOString() };
    } else {
      // devolver: se a última mensagem deste número é do cliente, a IA responde em seguida
      const ultimaQ = supa.from("whatsapp_mensagens").select("direcao, criada_em")
        .in("telefone", variacoesCelular(c.telefone)).not("status", "in", "(falhou,expirada)")
        .order("registrada_em", { ascending: false }).order("criada_em", { ascending: false }).limit(1);
      if (multi) ultimaQ.eq("conexao_id", c.conexao);
      const { data: ultima } = await ultimaQ.maybeSingle();
      mudanca = {
        ia_pausada: false, motivo: null, pausada_em: null, tentativas_ia: 0, aguardando_ia: ultima?.direcao === "recebida",
        ...(ultima?.direcao === "recebida" ? { ultima_recebida_em: ultima.criada_em } : {}),
      };
    }
    const { error } = await supa.from("whatsapp_conversas").upsert({ chave: c.chave, telefone: c.telefone, lead_id: lead, ...doNumero, ...mudanca }, { onConflict: "chave" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  await marcarLead(lead, acao === "pausar" ? "consultor" : null);
  return NextResponse.json({ ok: true });
}
