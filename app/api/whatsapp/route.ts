import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi } from "@/lib/auth";
import { CHIP, LIMITE_ONLINE_SEG, PEDIDO_VALE_MS, leadsDosTelefones, lerConexoes, telefoneWhatsapp } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// WhatsApp de cada consultor; sem o SQL 024 vem sem a escolha de com quem a IA fala.
async function numerosDosConsultores() {
  const supa = db();
  const campos = "id, ativa, estado, numero, aviso, visto_em, pedido_em, vendedores(nome)";
  const com = await supa.from("whatsapp_conexao").select(`${campos}, ia_para`).neq("id", CHIP).order("id");
  if (!com.error) return com.data ?? [];
  return (await supa.from("whatsapp_conexao").select(campos).neq("id", CHIP).order("id")).data ?? [];
}

// Situação do chip, do WhatsApp de cada consultor e últimas mensagens (tela WhatsApp, só admin).
export async function GET() {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const supa = db();
  const { multi } = await lerConexoes();
  const [conexao, mensagens, consultores] = await Promise.all([
    supa.from("whatsapp_conexao").select("estado, qr, numero, aviso, visto_em").eq("id", CHIP).maybeSingle(),
    supa.from("whatsapp_mensagens").select(`id, telefone, direcao, origem, texto, status, erro, criada_em, leads(nome)${multi ? ", conexao_id" : ""}`)
      .order("criada_em", { ascending: false }).limit(30),
    multi ? numerosDosConsultores() : Promise.resolve([]),
  ]);
  if (conexao.error) return NextResponse.json({ sqlFaltando: true });
  const agora = Date.now();
  const recente = (iso?: string | null) => !!iso && agora - new Date(iso).getTime() < LIMITE_ONLINE_SEG * 1000;
  type Linha = {
    id: number; ativa: boolean; estado: string; numero: string | null; aviso: string | null; visto_em: string | null; pedido_em: string | null;
    vendedores: { nome: string } | null; ia_para?: string | null;
  };
  return NextResponse.json({
    ...conexao.data,
    online: recente(conexao.data?.visto_em),
    mensagens: mensagens.data ?? [],
    consultores: (consultores as unknown as Linha[]).filter((c) => c.ativa).map((c) => ({
      id: c.id, nome: c.vendedores?.nome ?? "Consultor que saiu do CRM", numero: c.numero, aviso: c.aviso, iaPara: c.ia_para ?? null,
      situacao: recente(c.visto_em) && c.estado === "conectado" ? "conectado"
        : c.pedido_em && agora - new Date(c.pedido_em).getTime() < PEDIDO_VALE_MS ? "conectando" : "fora",
    })),
  });
}

// Desligar o WhatsApp de um consultor (o conector sai do WhatsApp dele e apaga a sessão).
export async function PATCH(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const { conexao, acao } = await req.json().catch(() => ({}));
  if (acao !== "desligar" || !Number.isInteger(conexao) || conexao === CHIP) return NextResponse.json({ error: "pedido inválido" }, { status: 400 });
  const { error } = await db().from("whatsapp_conexao").update({ ativa: false, pedido_em: null, estado: "desconectado", qr: null }).eq("id", conexao);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// Coloca uma mensagem na fila; o conector envia na próxima chamada.
export async function POST(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const { telefone, texto } = await req.json().catch(() => ({}));
  const tel = telefoneWhatsapp(telefone);
  const msg = String(texto ?? "").trim();
  if (!tel) return NextResponse.json({ error: "Telefone inválido. Use DDD + número." }, { status: 400 });
  if (!msg) return NextResponse.json({ error: "Escreva a mensagem." }, { status: 400 });
  if (msg.length > 4000) return NextResponse.json({ error: "Mensagem longa demais (máx. 4000 caracteres)." }, { status: 400 });

  const leads = await leadsDosTelefones([tel]);
  const { error } = await db().from("whatsapp_mensagens").insert({
    telefone: tel, texto: msg, lead_id: leads.get(tel) ?? null,
    direcao: "enviada", origem: "crm", status: "pendente", criada_por: p.id,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
