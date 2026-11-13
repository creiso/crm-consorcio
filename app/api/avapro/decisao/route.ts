import { NextResponse } from "next/server";
import { perfilApi } from "@/lib/auth";
import { decidirLead, leadsParaDecidir } from "@/lib/avapro";

export const dynamic = "force-dynamic";

// Aviso do Kanban: leads do AvaPro esperando alguém marcar "Qualificado" ou "Perdido".
// Cada um vê os do próprio acesso (consultor), os da equipe (coordenador) ou todos (admin).
export async function GET() {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const r = await leadsParaDecidir(p);
  return NextResponse.json({ leads: r.leads, sqlFaltando: p.papel === "admin" && !!r.sqlFaltando });
}

export async function POST(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const b = await req.json().catch(() => ({}));
  const r = await decidirLead(p, String(b.id ?? ""), String(b.decisao ?? ""));
  return r.erro ? NextResponse.json({ error: r.erro }, { status: r.status }) : NextResponse.json({ ok: true });
}
