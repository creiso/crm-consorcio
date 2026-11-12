// Cotas que o cliente fechou (tabela vendas, SQL 021). Um cliente pode fechar várias; todas são informadas
// juntas quando o lead passa para Pagamento efetuado. Serve para o servidor e para a tela.

export const TIPOS_COTA = [
  { id: "imovel", label: "Imóvel" },
  { id: "automovel", label: "Automóvel" },
  { id: "servicos", label: "Serviços" },
] as const;

export const PLANOS = [
  { id: "black_18x", label: "Black 18x" },
  { id: "normal_13x", label: "Normal 13x" },
] as const;

export const MAX_COTAS = 20;

export type Cota = {
  id?: string;
  tipo: string; grupo: string; cota: string; contrato: string; valor: number;
  data_fechamento: string; data_primeira_parcela: string; // AAAA-MM-DD
  com_seguro: boolean; plano: string;
};

export const nomeDoTipo = (id: string | null | undefined) => TIPOS_COTA.find((t) => t.id === id)?.label ?? null;
export const nomeDoPlano = (id: string | null | undefined) => PLANOS.find((p) => p.id === id)?.label ?? null;

// tipo pelo que a pessoa disse que queria (formulário ou AvaPro), quando dá para saber
export function tipoDoInteresse(interesse: string | null | undefined) {
  const t = (interesse ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/imovel|casa|apartamento|terreno/.test(t)) return "imovel";
  if (/carro|auto|veiculo|moto|caminhao/.test(t)) return "automovel";
  if (/servico/.test(t)) return "servicos";
  return "";
}

// "150.000,00", "R$ 150.000", "150000" e 150000 viram 150000
export function lerValor(v: unknown) {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  let s = String(v ?? "").replace(/r\$|\s/gi, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d+(,\d{1,2})?$/.test(s)) s = s.replace(",", ".");
  else if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

// Dia de hoje em Brasília (AAAA-MM-DD); Brasília é UTC-3 o ano todo.
export const hojeEmBrasilia = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10);
const dataValida = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().startsWith(s);

// null = ok; senão, o que falta. n = posição da cota na tela, para a mensagem.
export function erroDaCota(c: Partial<Record<keyof Cota, unknown>>, n: number, hoje = hojeEmBrasilia()) {
  const qual = `Cota ${n}`;
  const texto = (v: unknown) => String(v ?? "").trim();
  if (!TIPOS_COTA.some((t) => t.id === c.tipo)) return `${qual}: escolha o tipo.`;
  if (!texto(c.grupo)) return `${qual}: informe o grupo.`;
  if (!texto(c.cota)) return `${qual}: informe a cota.`;
  if (!texto(c.contrato)) return `${qual}: informe o número do contrato.`;
  if (texto(c.grupo).length > 30 || texto(c.cota).length > 30 || texto(c.contrato).length > 40) return `${qual}: grupo, cota ou contrato longo demais.`;
  if (!lerValor(c.valor)) return `${qual}: informe o valor (ex.: 150.000,00).`;
  const fechou = texto(c.data_fechamento), pagou = texto(c.data_primeira_parcela);
  if (!dataValida(fechou)) return `${qual}: informe a data de fechamento.`;
  if (!dataValida(pagou)) return `${qual}: informe a data em que a primeira parcela foi paga.`;
  if (fechou > hoje || pagou > hoje) return `${qual}: a data não pode estar no futuro.`;
  if (fechou < "2000-01-01" || pagou < "2000-01-01") return `${qual}: confira as datas.`;
  if (typeof c.com_seguro !== "boolean") return `${qual}: diga se foi com seguro ou sem.`;
  if (!PLANOS.some((p) => p.id === c.plano)) return `${qual}: escolha o plano de venda (Black 18x ou Normal 13x).`;
  return null;
}

// A cota como vai para o banco (valida antes com erroDaCota).
export function limparCota(c: Partial<Record<keyof Cota, unknown>>) {
  return {
    tipo: String(c.tipo), grupo: String(c.grupo).trim(), cota: String(c.cota).trim(), contrato: String(c.contrato).trim(),
    valor: lerValor(c.valor)!, data_fechamento: String(c.data_fechamento).trim(), data_primeira_parcela: String(c.data_primeira_parcela).trim(),
    com_seguro: c.com_seguro as boolean, plano: String(c.plano),
  };
}

// Um dia (AAAA-MM-DD) como horário: meio-dia em Brasília, para não virar o dia anterior em nenhum fuso.
export const diaComoHorario = (dia: string) => `${dia}T15:00:00.000Z`;

// Tempo de fechamento: dias corridos entre o dia em que o lead chegou e o dia em que fechou (em Brasília).
const diaBrasilia = (d: string | Date) => Math.floor((new Date(d).getTime() - 3 * 3600000) / 86400000);
export const diasAteFechar = (chegou: string | Date, fechou: string | Date) => Math.max(0, diaBrasilia(fechou) - diaBrasilia(chegou));
export const textoDias = (n: number) => (n === 0 ? "no mesmo dia" : n === 1 ? "1 dia" : `${Math.round(n)} dias`);
