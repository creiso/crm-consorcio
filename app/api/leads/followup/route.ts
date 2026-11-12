import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi, type Perfil } from "@/lib/auth";
import { erroDoFollowup } from "@/lib/followup";

export const dynamic = "force-dynamic";

// Follow-up do lead (SQL 023): histórico de ligações, mensagens e observações de quem atende o lead.
// Os contadores do card ficam na própria tabela leads e são recontados pelo banco a cada registro.

const FALTA_SQL = "Rode o SQL 023_follow_up.sql no Supabase para usar o follow-up.";
const CAMPOS = "id, tipo, texto, criado_em, autor_id, vendedores!autor_id(nome)";
const CONTADORES = "qtd_ligacoes, qtd_mensagens, qtd_observacoes, ultimo_contato_em";
const MAX_ITENS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Linha = { id: string; tipo: string; texto: string | null; criado_em: string; autor_id: string | null; vendedores: { nome: string } | null };
type ErroBanco = { message?: string; code?: string } | null;

// tabela ou coluna que ainda não existe = o SQL 023 não rodou
const semSql = (e: ErroBanco) => !!e && (/lead_followups|qtd_|ultimo_contato_em|schema cache|does not exist/.test(e.message ?? "") || e.code === "42P01");
const falhou = (e: ErroBanco) => semSql(e)
  ? NextResponse.json({ error: FALTA_SQL, sqlFaltando: true }, { status: 503 })
  : NextResponse.json({ error: e?.message ?? "erro no banco" }, { status: 500 });

// Quem vê e registra o follow-up de um lead: as mesmas regras de quem vê o lead no Kanban.
async function leadPermitido(p: Perfil, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { data: lead } = await db().from("leads").select("id, vendedor_id, equipe_id").eq("id", id).maybeSingle();
  if (!lead) return null;
  if (p.papel === "admin") return lead;
  if (p.papel === "coordenador" && lead.equipe_id && lead.equipe_id === p.equipe_id) return lead;
  if (p.papel === "vendedor" && lead.vendedor_id === p.id) return lead;
  return null;
}

// quem registrou apaga (para desfazer um clique errado); o admin apaga qualquer um
const podeApagar = (p: Perfil, autorId: string | null) => p.papel === "admin" || (!!autorId && autorId === p.id);

const paraTela = (p: Perfil) => (l: Linha) => ({
  id: l.id, tipo: l.tipo, texto: l.texto, criado_em: l.criado_em,
  autor: l.vendedores?.nome ?? null, podeApagar: podeApagar(p, l.autor_id),
});

async function contadores(leadId: string) {
  const { data } = await db().from("leads").select(CONTADORES).eq("id", leadId).maybeSingle();
  return data ?? null;
}

// GET ?lead=<id>: o histórico, do mais recente para o mais antigo
export async function GET(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const lead = await leadPermitido(p, new URL(req.url).searchParams.get("lead"));
  if (!lead) return NextResponse.json({ error: "lead não encontrado" }, { status: 404 });
  const { data, error } = await db().from("lead_followups").select(CAMPOS)
    .eq("lead_id", lead.id).order("criado_em", { ascending: false }).limit(MAX_ITENS);
  if (error) return falhou(error);
  return NextResponse.json({ itens: ((data ?? []) as unknown as Linha[]).map(paraTela(p)) });
}

// POST { lead_id, tipo: ligacao | mensagem | observacao, texto? }
export async function POST(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const b = await req.json().catch(() => ({})) as { lead_id?: unknown; tipo?: unknown; texto?: unknown };
  const lead = await leadPermitido(p, b.lead_id);
  if (!lead) return NextResponse.json({ error: "lead fora do seu acesso" }, { status: 403 });
  const erro = erroDoFollowup(b.tipo, b.texto);
  if (erro) return NextResponse.json({ error: erro }, { status: 400 });
  const { data, error } = await db().from("lead_followups")
    .insert({ lead_id: lead.id, tipo: b.tipo, texto: String(b.texto ?? "").trim() || null, autor_id: p.id })
    .select(CAMPOS).single();
  if (error || !data) return falhou(error);
  return NextResponse.json({ item: paraTela(p)(data as unknown as Linha), contadores: await contadores(lead.id) });
}

// DELETE ?id=<id do registro>
export async function DELETE(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!UUID.test(id)) return NextResponse.json({ error: "registro inválido" }, { status: 400 });
  const supa = db();
  const { data: item, error } = await supa.from("lead_followups").select("id, lead_id, autor_id").eq("id", id).maybeSingle();
  if (error) return falhou(error);
  if (!item || !(await leadPermitido(p, item.lead_id))) return NextResponse.json({ error: "registro não encontrado" }, { status: 404 });
  if (!podeApagar(p, item.autor_id)) return NextResponse.json({ error: "Só quem registrou pode apagar." }, { status: 403 });
  const { error: erroApagar } = await supa.from("lead_followups").delete().eq("id", id);
  if (erroApagar) return falhou(erroApagar);
  return NextResponse.json({ ok: true, contadores: await contadores(item.lead_id) });
}
