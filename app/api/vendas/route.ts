import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi, type Perfil } from "@/lib/auth";
import { MAX_COTAS, diaComoHorario, erroDaCota, limparCota } from "@/lib/cotas";

export const dynamic = "force-dynamic";

const CAMPOS_COTA = "id, tipo, grupo, cota, contrato, valor, data_fechamento, data_primeira_parcela, com_seguro, plano, pagamento, vendedor_id, created_at";

// Quem mexe nas cotas de um lead: as mesmas regras de quem vê o lead no Kanban.
async function leadPermitido(p: Perfil, id: unknown) {
  if (typeof id !== "string" || !id) return null;
  const { data: lead } = await db().from("leads").select("id, status, vendedor_id, equipe_id, fechado_em").eq("id", id).maybeSingle();
  if (!lead) return null;
  if (p.papel === "admin") return lead;
  if (p.papel === "coordenador" && lead.equipe_id && lead.equipe_id === p.equipe_id) return lead;
  if (p.papel === "vendedor" && lead.vendedor_id === p.id) return lead;
  return null;
}

// Cotas já registradas do lead (para o painel e para editar).
export async function GET(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const lead = await leadPermitido(p, new URL(req.url).searchParams.get("lead"));
  if (!lead) return NextResponse.json({ error: "lead não encontrado" }, { status: 404 });
  const { data, error } = await db().from("vendas").select(CAMPOS_COTA).eq("lead_id", lead.id).order("created_at");
  if (error) return NextResponse.json({ error: "rode o SQL 021_etapas_e_cotas.sql no Supabase", sqlFaltando: true }, { status: 503 });
  return NextResponse.json({ cotas: data ?? [], fechado_em: lead.fechado_em ?? null });
}

// Registra (ou corrige) as cotas e passa o lead para Pagamento efetuado.
// Vendedor: só em nome próprio. Coordenador: leads e consultores da equipe dele. Admin: qualquer um.
// Cada cota guarda a equipe do consultor no momento da venda (é o que conta no placar das equipes).
export async function POST(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const body = await req.json().catch(() => ({})) as { lead_id?: string; vendedor_id?: string; cotas?: unknown };
  const lead = await leadPermitido(p, body.lead_id);
  if (!lead) return NextResponse.json({ error: "lead fora do seu acesso" }, { status: 403 });
  const vendedorId = p.papel === "vendedor" ? p.id : body.vendedor_id;
  if (!vendedorId) return NextResponse.json({ error: "Escolha o consultor que fez a venda." }, { status: 400 });

  const cotas = Array.isArray(body.cotas) ? body.cotas as Record<string, unknown>[] : [];
  if (!cotas.length) return NextResponse.json({ error: "Informe pelo menos uma cota." }, { status: 400 });
  if (cotas.length > MAX_COTAS) return NextResponse.json({ error: `No máximo ${MAX_COTAS} cotas por vez.` }, { status: 400 });
  for (const [i, c] of cotas.entries()) {
    const erro = erroDaCota(c, i + 1);
    if (erro) return NextResponse.json({ error: erro }, { status: 400 });
  }

  const supa = db();
  const { data: vendedor } = await supa.from("vendedores").select("id, equipe_id").eq("id", vendedorId).eq("ativo", true).maybeSingle();
  if (!vendedor) return NextResponse.json({ error: "consultor não encontrado" }, { status: 404 });
  if (p.papel === "coordenador" && vendedor.equipe_id !== p.equipe_id)
    return NextResponse.json({ error: "consultor fora da sua equipe" }, { status: 403 });

  // cota que já existe só é corrigida se for deste lead
  const { data: atuais, error: erroLeitura } = await supa.from("vendas").select("id").eq("lead_id", lead.id);
  if (erroLeitura) return NextResponse.json({ error: erroLeitura.message }, { status: 500 });
  const doLead = new Set((atuais ?? []).map((v) => v.id));
  const dono = { vendedor_id: vendedor.id, equipe_id: vendedor.equipe_id };
  const novas = [], corrigidas = [];
  for (const c of cotas) {
    const linha = { ...limparCota(c), ...dono };
    if (typeof c.id === "string" && doLead.has(c.id)) corrigidas.push({ id: c.id, ...linha });
    else novas.push({ lead_id: lead.id, pagamento: "concluido", ...linha });
  }
  for (const { id, ...linha } of corrigidas) {
    const { error } = await supa.from("vendas").update(linha).eq("id", id).eq("lead_id", lead.id);
    if (error) return NextResponse.json({ error: error.message.includes("contrato") ? "rode o SQL 021_etapas_e_cotas.sql no Supabase" : error.message }, { status: 500 });
  }
  if (novas.length) {
    const { error } = await supa.from("vendas").insert(novas);
    if (error) return NextResponse.json({ error: error.message.includes("contrato") ? "rode o SQL 021_etapas_e_cotas.sql no Supabase" : error.message }, { status: 500 });
  }

  // o lead fica com a data de fechamento e de pagamento mais antigas entre as cotas
  const menor = (campo: "data_fechamento" | "data_primeira_parcela") => cotas.map((c) => String(c[campo]).trim()).sort()[0];
  const { error } = await supa.from("leads").update({
    status: "pago", ...dono,
    fechado_em: diaComoHorario(menor("data_fechamento")),
    pago_em: diaComoHorario(menor("data_primeira_parcela")),
  }).eq("id", lead.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, novas: novas.length, corrigidas: corrigidas.length });
}

// Atualiza status do pagamento (aguardando / concluido / cancelado). Só admin.
export async function PATCH(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const { id, pagamento } = await req.json();
  if (!["aguardando", "concluido", "cancelado"].includes(pagamento))
    return NextResponse.json({ error: "pagamento inválido" }, { status: 400 });
  const { error } = await db().from("vendas").update({ pagamento }).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
