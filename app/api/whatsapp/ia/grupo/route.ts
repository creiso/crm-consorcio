import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi } from "@/lib/auth";
import { CAMPOS_LEAD, avisarGrupo, type LeadIa } from "@/lib/ia";
import { telefoneWhatsapp } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// "Enviar teste para o grupo" (tela da IA, só admin): manda ao grupo dos leads prontos o aviso de um lead,
// no formato de verdade e marcado como teste. Não muda nada no lead nem na conversa.
// nome: o lead mais recente com esse nome; sem nome, o último que a IA passou para um consultor.
export async function POST(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const b = await req.json().catch(() => ({}));
  const supa = db();
  const { data: config } = await supa.from("whatsapp_ia").select("*").eq("id", 1).maybeSingle();
  if (!config || !("grupo_aviso" in config)) return NextResponse.json({ error: "Rode o SQL 027_grupo_dos_leads_prontos.sql no Supabase." }, { status: 400 });
  if (!config.grupo_aviso) return NextResponse.json({ error: "Escolha o grupo e clique em Salvar antes de testar." }, { status: 400 });

  const nome = String(b.nome ?? "").trim().slice(0, 80);
  const busca = supa.from("leads").select(`${CAMPOS_LEAD}, telefone, whatsapp_motivo`).order("created_at", { ascending: false }).limit(1);
  // % e _ digitados viram texto comum na busca
  if (nome) busca.ilike("nome", `%${nome.replace(/[%_\\]/g, (c) => "\\" + c)}%`);
  else busca.not("whatsapp_motivo", "is", null);
  const { data, error } = await busca;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const lead = data?.[0] as (LeadIa & { telefone: string | null; whatsapp_motivo: string | null }) | undefined;
  if (!lead) return NextResponse.json({ error: nome ? `Nenhum lead com o nome "${nome}".` : "Nenhum lead foi passado ao consultor pela IA ainda. Digite o nome de um lead." }, { status: 404 });

  const telefone = telefoneWhatsapp(lead.telefone) ?? lead.telefone ?? "sem telefone";
  try {
    await avisarGrupo(config.grupo_aviso, telefone, lead, lead.whatsapp_motivo ?? "", true);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, lead: lead.nome, grupo: config.grupo_aviso_nome ?? null });
}
