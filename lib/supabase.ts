import { createClient } from "@supabase/supabase-js";

// Cliente com service role: use apenas em código de servidor (route handlers / server components).
export function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

// Etapas do Kanban (SQL 021). "pago" só entra pelo registro das cotas (/api/vendas).
export const STATUSES = [
  { id: "lead", label: "Novo" },
  { id: "atendimento", label: "Atendimento" },
  { id: "reuniao", label: "Reunião agendada" },
  { id: "proposta", label: "Proposta lançada" },
  { id: "fechamento", label: "Fechamento" },
  { id: "pago", label: "Pagamento efetuado" },
  { id: "descarte", label: "Descartado" },
] as const;

export type LeadStatus = (typeof STATUSES)[number]["id"];

export const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
