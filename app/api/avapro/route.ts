import { NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { perfilApi } from "@/lib/auth";
import { PRAZO_QUALIFICAR_H, situacaoDoRobo, type Robo } from "@/lib/avapro";
import { erroDaPrimeiraMensagem } from "@/lib/ia";
import { telefoneWhatsapp } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// Tela AvaPro (só admin): robôs, configuração, leads que chegaram e capturas da tela.
// Com ?captura=id devolve o HTML de uma captura (fica fora da lista para a tela não pesar).
export async function GET(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const supa = db();

  const captura = new URL(req.url).searchParams.get("captura");
  if (captura) {
    const { data } = await supa.from("avapro_capturas").select("momento, resumo, html, criado_em").eq("id", captura).maybeSingle();
    return data ? NextResponse.json(data) : NextResponse.json({ error: "Captura não encontrada." }, { status: 404 });
  }

  const [config, robos, leads, capturas, vendedores] = await Promise.all([
    supa.from("avapro_config").select("*").eq("id", 1).maybeSingle(),
    supa.from("avapro_robos").select("*").order("criado_em"),
    // "*" e não a lista de colunas: antes do SQL 025 não existe "decisao" e a lista inteira falharia
    supa.from("avapro_leads").select("*")
      .order("criado_em", { ascending: false }).limit(30),
    supa.from("avapro_capturas").select("id, robo_id, momento, resumo, criado_em").order("criado_em", { ascending: false }).limit(12),
    supa.from("vendedores").select("id, nome").eq("ativo", true).order("nome"),
  ]);
  if (config.error || !config.data) return NextResponse.json({ sqlFaltando: true });
  const agora = new Date();
  return NextResponse.json({
    segredo: !!process.env.AVAPRO_ROBO_SECRET,
    prazoHoras: PRAZO_QUALIFICAR_H,
    config: config.data,
    robos: ((robos.data ?? []) as Robo[]).map((r) => ({ id: r.id, nome: r.nome, conta: r.conta, vendedor_id: r.vendedor_id, versao: r.versao, situacao: situacaoDoRobo(r, agora) })),
    leads: leads.data ?? [],
    capturas: capturas.data ?? [],
    vendedores: vendedores.data ?? [],
  });
}

export async function POST(req: Request) {
  const p = await perfilApi("admin");
  if (p instanceof NextResponse) return p;
  const b = await req.json().catch(() => ({}));
  const supa = db();

  if (b.acao === "config") {
    const intervalo = Number(b.intervalo_min);
    if (!Number.isInteger(intervalo) || intervalo < 2 || intervalo > 30) return NextResponse.json({ error: "O intervalo precisa ser de 2 a 30 minutos." }, { status: 400 });
    const digitados = String(b.avisar ?? "").split(/[,;\n]+/).map((n) => n.trim()).filter(Boolean);
    const numeros = digitados.map(telefoneWhatsapp);
    const invalido = digitados.find((_, i) => !numeros[i]);
    if (invalido) return NextResponse.json({ error: `Número de aviso inválido: ${invalido}` }, { status: 400 });
    const primeira = String(b.primeira_mensagem ?? "").trim();
    const ligar = b.primeiro_contato === true;
    // sem texto próprio vale o da tela WhatsApp, que é conferido lá
    const erro = ligar && primeira ? erroDaPrimeiraMensagem(primeira) : null;
    if (erro) return NextResponse.json({ error: erro }, { status: 400 });
    const { error } = await supa.from("avapro_config").update({
      clicar: b.clicar === true, intervalo_min: intervalo, avisar: numeros, primeiro_contato: ligar, primeira_mensagem: primeira,
    }).eq("id", 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, avisar: numeros });
  }

  const id = String(b.id ?? "");
  if (b.acao === "consultor") {
    const { error } = await supa.from("avapro_robos").update({ vendedor_id: b.vendedor_id || null }).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  if (b.acao === "remover") {
    // a extensão que continuar instalada aparece de novo no próximo contato
    const { error } = await supa.from("avapro_robos").delete().eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Ação desconhecida." }, { status: 400 });
}
