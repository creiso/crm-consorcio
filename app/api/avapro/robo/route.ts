import { NextResponse } from "next/server";
import { receberDoRobo, roboAutorizado } from "@/lib/avapro";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// A chamada sai de dentro do Chrome: quando o navegador pergunta antes se pode (CORS), só a extensão ouve "sim".
function cors(req: Request) {
  const origem = req.headers.get("origin") ?? "";
  return {
    "access-control-allow-origin": origem.startsWith("chrome-extension://") ? origem : "null",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
  };
}

export function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req) });
}

// Rota do robô do AvaPro (autenticada pelo segredo dele, não por login).
// Ele conta como está e o que aconteceu; a resposta traz a configuração e o que já foi guardado.
export async function POST(req: Request) {
  if (!roboAutorizado(req)) return NextResponse.json({ error: "não autorizado" }, { status: 401, headers: cors(req) });
  const r = await receberDoRobo(await req.json().catch(() => ({})));
  return NextResponse.json(r.corpo, { status: r.status, headers: cors(req) });
}
