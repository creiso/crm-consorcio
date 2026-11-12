import { timingSafeEqual } from "crypto";
import { db } from "./supabase";

// WhatsApp pela API própria: o conector no PC do escritório só faz conexões de saída.
// Ele envia ao CRM o que chegou e, na mesma chamada, recebe o que precisa enviar.

// resposta parada na fila por mais tempo que isso não sai mais (ficaria fora de contexto)
export const LIMITE_PENDENTE_MIN = 30;
// sem confirmação do conector depois disso, conta como falha (reenviar poderia duplicar)
export const LIMITE_ENVIANDO_MIN = 5;
// sem notícias do conector há mais tempo que isso, a tela mostra "desligado"
export const LIMITE_ONLINE_SEG = 120;
// depois que o consultor pede para conectar o WhatsApp dele, o conector mostra o QR code por este tempo
export const PEDIDO_VALE_MS = 3 * 60_000;

// Só dígitos e com 55: "(42) 99906-0600" → "5542999060600"
export function telefoneWhatsapp(v: string | null | undefined) {
  const d = String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length < 10 || d.length > 15) return null;
  return d.length <= 11 ? "55" + d : d;
}

// O mesmo celular pode aparecer com e sem o 55 e com e sem o 9 (o WhatsApp usa os dois formatos no Brasil)
export function variacoesCelular(tel: string) {
  const local = tel.startsWith("55") && tel.length >= 12 ? tel.slice(2) : tel;
  const locais = new Set([local]);
  if (local.length === 11 && local[2] === "9") locais.add(local.slice(0, 2) + local.slice(3));
  if (local.length === 10) locais.add(local.slice(0, 2) + "9" + local.slice(2));
  return [...locais].flatMap((l) => [l, "55" + l]);
}

// O mesmo celular com ou sem o 9 é uma conversa só: "5542999060600" e "554299060600" viram "554299060600"
export function chaveConversa(tel: string) {
  return /^55\d{2}9\d{8}$/.test(tel) ? tel.slice(0, 4) + tel.slice(5) : tel;
}

// Conexão 1 = chip da empresa; as outras são o WhatsApp de cada consultor (SQL 022).
export const CHIP = 1;

// O mesmo cliente pode falar com o chip e com o WhatsApp do consultor: são duas conversas.
// No chip a chave continua só o telefone (como antes do SQL 022); no consultor, começa pelo número da conexão.
export function chaveDaConversa(tel: string, conexao: number = CHIP) {
  return conexao === CHIP ? chaveConversa(tel) : `${conexao}:${chaveConversa(tel)}`;
}

// Com quem a IA fala no WhatsApp de um consultor (SQL 024): só com os leads dele ou com todos os contatos.
export const IA_PARA = ["leads", "todos"] as const;
export type IaPara = (typeof IA_PARA)[number];

export type Conexao = {
  id: number; vendedor_id: string | null; ativa: boolean; estado: string; numero: string | null;
  aviso: string | null; visto_em: string | null; pedido_em: string | null; ia_para: IaPara;
};

// Todas as conexões cadastradas. Sem o SQL 022 só existe a do chip (multi = false); sem o 024, todo número é "só leads".
export async function lerConexoes(): Promise<{ conexoes: Conexao[]; multi: boolean }> {
  const supa = db();
  const campos = "id, vendedor_id, ativa, estado, numero, aviso, visto_em, pedido_em";
  const completo = await supa.from("whatsapp_conexao").select(`${campos}, ia_para`).order("id");
  if (!completo.error) return { conexoes: (completo.data ?? []) as Conexao[], multi: true };
  const sem024 = await supa.from("whatsapp_conexao").select(campos).order("id");
  if (!sem024.error) return { conexoes: (sem024.data ?? []).map((c) => ({ ...c, ia_para: "leads" })) as Conexao[], multi: true };
  const antigo = await supa.from("whatsapp_conexao").select("id, estado, numero, aviso, visto_em").order("id");
  return {
    conexoes: (antigo.data ?? []).map((c) => ({ ...c, vendedor_id: null, ativa: true, pedido_em: null, ia_para: "leads" })) as Conexao[],
    multi: false,
  };
}

// O WhatsApp do consultor está no ar agora (o conector avisa a cada poucos segundos)?
export const conexaoNoAr = (c: Pick<Conexao, "estado" | "visto_em" | "ativa">, agora = new Date()) =>
  c.ativa && c.estado === "conectado" && !!c.visto_em && agora.getTime() - new Date(c.visto_em).getTime() < LIMITE_ONLINE_SEG * 1000;

// O conector se autentica pelo segredo dele, não por login.
export function conectorAutorizado(req: Request) {
  const segredo = process.env.WHATSAPP_CONECTOR_SECRET;
  if (!segredo) return false;
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${segredo}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Lead de cada telefone (o mais antigo, se houver mais de um), com o consultor dele
export async function leadsComDono(telefones: string[]) {
  const unicos = [...new Set(telefones)];
  const procurar = [...new Set(unicos.flatMap(variacoesCelular))];
  const achados = new Map<string, { id: string; vendedor_id: string | null }>();
  if (!procurar.length) return achados;
  const { data } = await db().from("leads").select("id, telefone, vendedor_id").in("telefone", procurar).order("created_at", { ascending: false });
  for (const t of unicos) {
    const variacoes = new Set(variacoesCelular(t));
    for (const l of data ?? []) if (l.telefone && variacoes.has(l.telefone)) achados.set(t, { id: l.id, vendedor_id: l.vendedor_id ?? null });
  }
  return achados;
}

export async function leadsDosTelefones(telefones: string[]) {
  return new Map([...(await leadsComDono(telefones))].map(([t, l]) => [t, l.id]));
}
