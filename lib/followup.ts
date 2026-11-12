// Follow-up do lead (SQL 023): cada ligação, mensagem ou observação que o consultor registra,
// mais o valor da proposta e o tipo de interesse. Serve para o servidor e para a tela.
import { TIPOS_COTA, lerValor } from "./cotas";

export const TIPOS_FOLLOWUP = [
  { id: "ligacao", label: "Ligação", icone: "📞" },
  { id: "mensagem", label: "Mensagem", icone: "💬" },
  { id: "observacao", label: "Observação", icone: "📝" },
] as const;
export type TipoFollowup = (typeof TIPOS_FOLLOWUP)[number]["id"];
export const MAX_TEXTO_FOLLOWUP = 2000;

export const tipoDoFollowup = (id: string | null | undefined) => TIPOS_FOLLOWUP.find((t) => t.id === id) ?? null;

// null = ok; senão, a mensagem para a tela. Ligação e mensagem podem ir sem texto (só contam a tentativa).
export function erroDoFollowup(tipo: unknown, texto: unknown) {
  if (!TIPOS_FOLLOWUP.some((t) => t.id === tipo)) return "Escolha ligação, mensagem ou observação.";
  const t = String(texto ?? "").trim();
  if (tipo === "observacao" && !t) return "Escreva a observação antes de salvar.";
  if (t.length > MAX_TEXTO_FOLLOWUP) return `O texto passa de ${MAX_TEXTO_FOLLOWUP} caracteres.`;
  return null;
}

// Valor da proposta e tipo de interesse (o mesmo tipo das cotas). Vazio apaga; só muda o que veio.
export function lerProposta(p: { valor?: unknown; tipo?: unknown }) {
  const vazio = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  const patch: { valor_proposta?: number | null; tipo_interesse?: string | null } = {};
  if ("valor" in p) {
    const valor = vazio(p.valor) ? null : lerValor(p.valor);
    if (!vazio(p.valor) && valor === null) return { erro: "Valor da proposta inválido. Escreva assim: 150.000,00" };
    if (valor !== null && valor >= 1e11) return { erro: "Valor da proposta alto demais." };
    patch.valor_proposta = valor;
  }
  if ("tipo" in p) {
    const tipo = vazio(p.tipo) ? null : String(p.tipo);
    if (tipo !== null && !TIPOS_COTA.some((t) => t.id === tipo)) return { erro: "Escolha o tipo de interesse." };
    patch.tipo_interesse = tipo;
  }
  if (!Object.keys(patch).length) return { erro: "Informe o valor da proposta ou o tipo de interesse." };
  return { patch };
}

// "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias" e, depois de um mês, a data (dia em Brasília)
export function haQuanto(iso: string, agora = new Date()) {
  const quando = new Date(iso);
  const ms = agora.getTime() - quando.getTime();
  if (ms < 60_000) return "agora";
  if (ms < 3_600_000) return `há ${Math.floor(ms / 60_000)} min`;
  const dia = (d: Date) => Math.floor((d.getTime() - 3 * 3_600_000) / 86_400_000);
  const dias = dia(agora) - dia(quando);
  if (dias <= 0) return `há ${Math.floor(ms / 3_600_000)} h`;
  if (dias === 1) return "ontem";
  if (dias < 30) return `há ${dias} dias`;
  return quando.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit" });
}
