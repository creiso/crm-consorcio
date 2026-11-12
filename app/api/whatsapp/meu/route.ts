import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi } from "@/lib/auth";
import { CHIP, IA_PARA, LIMITE_ONLINE_SEG, PEDIDO_VALE_MS } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

type Minha = { id: number; ativa: boolean; estado: string; qr: string | null; numero: string | null; aviso: string | null;
  visto_em: string | null; pedido_em: string | null; ia_para: string | null };

// A conexão do consultor; sem o SQL 024 vem sem a escolha de com quem a IA fala (ia_para = null). null = falta o SQL 022.
async function minhaConexao(vendedorId: string) {
  const supa = db();
  const campos = "id, ativa, estado, qr, numero, aviso, visto_em, pedido_em";
  const com = await supa.from("whatsapp_conexao").select(`${campos}, ia_para`).eq("vendedor_id", vendedorId).maybeSingle();
  if (!com.error) return { c: com.data as Minha | null };
  const sem = await supa.from("whatsapp_conexao").select(campos).eq("vendedor_id", vendedorId).maybeSingle();
  if (sem.error) return null;
  return { c: sem.data ? { ...(sem.data as Omit<Minha, "ia_para">), ia_para: null } : null };
}

// O WhatsApp do próprio consultor (tela Meu perfil). O conector no PC do escritório mantém a conexão;
// aqui o consultor pede para conectar ou desligar, escolhe com quem a IA fala e vê a situação
// (com o QR code enquanto estiver pedindo).
export async function GET() {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const [meu, chip] = await Promise.all([
    minhaConexao(p.id),
    db().from("whatsapp_conexao").select("visto_em").eq("id", CHIP).maybeSingle(),
  ]);
  if (!meu) return NextResponse.json({ sqlFaltando: true });
  const agora = Date.now();
  const recente = (iso?: string | null) => !!iso && agora - new Date(iso).getTime() < LIMITE_ONLINE_SEG * 1000;
  const conectorNoAr = recente(chip.data?.visto_em);
  const c = meu.c;
  if (!c || !c.ativa) return NextResponse.json({ conectorNoAr, situacao: "desligado", aviso: c?.aviso ?? null });
  const pedindo = !!c.pedido_em && agora - new Date(c.pedido_em).getTime() < PEDIDO_VALE_MS;
  const situacao = recente(c.visto_em) && c.estado === "conectado" ? "conectado"
    : recente(c.visto_em) && c.estado === "qr" && pedindo ? "qr"
    : pedindo ? "aguardando" // pediu e o conector ainda não mostrou o QR code
    : "fora";                // ligado, mas sem conexão agora (celular sem internet, conector desligado...)
  return NextResponse.json({ conectorNoAr, situacao, qr: situacao === "qr" ? c.qr : null, numero: c.numero, aviso: c.aviso, iaPara: c.ia_para });
}

export async function POST(req: Request) {
  const p = await perfilApi();
  if (p instanceof NextResponse) return p;
  const { acao, valor } = await req.json().catch(() => ({}));
  const supa = db();
  // com quem a IA fala neste número: só os leads do consultor ou todos os contatos
  if (acao === "ia_para") {
    if (!IA_PARA.includes(valor)) return NextResponse.json({ error: "Escolha com quem a IA fala." }, { status: 400 });
    const { data, error } = await supa.from("whatsapp_conexao").update({ ia_para: valor }).eq("vendedor_id", p.id).select("id");
    if (error) return NextResponse.json({ error: "Peça ao admin para rodar o SQL 024_ia_para_todos.sql no Supabase." }, { status: 503 });
    if (!data?.length) return NextResponse.json({ error: "Conecte o seu WhatsApp primeiro." }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (acao === "conectar") {
    const { data: atual, error } = await supa.from("whatsapp_conexao").select("id").eq("vendedor_id", p.id).maybeSingle();
    if (error) return NextResponse.json({ error: "Rode o SQL 022_whatsapp_dos_consultores.sql no Supabase." }, { status: 503 });
    const pedido = { ativa: true, pedido_em: new Date().toISOString(), aviso: null };
    const r = atual
      ? await supa.from("whatsapp_conexao").update(pedido).eq("id", atual.id)
      : await supa.from("whatsapp_conexao").insert({ vendedor_id: p.id, estado: "desconectado", ...pedido });
    if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  if (acao === "desligar") {
    const { error } = await supa.from("whatsapp_conexao")
      .update({ ativa: false, pedido_em: null, estado: "desconectado", qr: null, aviso: null }).eq("vendedor_id", p.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "ação desconhecida" }, { status: 400 });
}
