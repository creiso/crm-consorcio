"use client";
import { useEffect, useState } from "react";
import { brl } from "@/lib/supabase";
import { MAX_COTAS, PLANOS, TIPOS_COTA, erroDaCota, hojeEmBrasilia, lerValor, nomeDoPlano, nomeDoTipo } from "@/lib/cotas";

// Cotas do cliente: lista no painel do lead e a janela de Pagamento efetuado (uma ou várias cotas).

type CotaSalva = {
  id: string; tipo: string; grupo: string | null; cota: string | null; contrato: string | null; valor: number;
  data_fechamento: string | null; data_primeira_parcela: string | null; com_seguro: boolean | null; plano: string | null;
  pagamento: string; vendedor_id: string;
};
type Linha = {
  id?: string; tipo: string; grupo: string; cota: string; contrato: string; valor: string;
  data_fechamento: string; data_primeira_parcela: string; com_seguro: boolean | null; plano: string;
};
type LeadPagamento = { id: string; nome: string; vendedor_id: string | null; valor_pretendido: number | null; interesse: string | null; fechado_em?: string | null };
type Vendedor = { id: string; nome: string };

const dataBR = (dia: string | null) => (dia ? dia.split("-").reverse().join("/") : "—");
const diaDoHorario = (iso: string | null | undefined) => (iso ? hojeEmBrasilia(new Date(iso)) : null);
const valorNaTela = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// tipo pelo que a pessoa disse que queria (formulário), quando dá para saber
function tipoDoInteresse(interesse: string | null) {
  const t = (interesse ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/imovel|casa|apartamento|terreno/.test(t)) return "imovel";
  if (/carro|auto|veiculo|moto|caminhao/.test(t)) return "automovel";
  if (/servico/.test(t)) return "servicos";
  return "";
}

async function lerCotas(leadId: string) {
  const r = await fetch(`/api/vendas?lead=${leadId}`, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "não foi possível carregar as cotas");
  return j as { cotas: CotaSalva[]; fechado_em: string | null };
}

export function CotasDoLead({ leadId, pago, atualizadoEm, onEditar }: { leadId: string; pago: boolean; atualizadoEm: string; onEditar: () => void }) {
  const [cotas, setCotas] = useState<CotaSalva[] | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let vivo = true;
    lerCotas(leadId).then((j) => vivo && setCotas(j.cotas)).catch((e) => vivo && setErro(e.message));
    return () => { vivo = false; };
  }, [leadId, atualizadoEm]);

  const validas = (cotas ?? []).filter((c) => c.pagamento !== "cancelado");
  return (
    <section style={{ display: "grid", gap: 8 }}>
      <div className="det-label">Cotas {validas.length > 0 && `· ${validas.length} · ${brl(validas.reduce((s, c) => s + Number(c.valor), 0))}`}</div>
      {erro && <small style={{ color: "#b4232c" }}>{erro}</small>}
      {cotas && cotas.length === 0 && !erro && <small style={{ color: "var(--muted)" }}>Nenhuma cota registrada ainda.</small>}
      {cotas && cotas.length > 0 && (
        <div className="cotas-lista">
          {cotas.map((c) => (
            <div key={c.id} className={`cota-item ${c.pagamento === "cancelado" ? "cancelada" : ""}`}>
              <b>{brl(Number(c.valor))} · {nomeDoTipo(c.tipo) ?? c.tipo}{c.pagamento === "cancelado" ? " · cancelada" : ""}</b>
              <span>Grupo {c.grupo ?? "—"} · Cota {c.cota ?? "—"}{c.contrato ? ` · Contrato ${c.contrato}` : ""}</span>
              <span>
                {[nomeDoPlano(c.plano), c.com_seguro === true ? "com seguro" : c.com_seguro === false ? "sem seguro" : null].filter(Boolean).join(" · ") || "Plano não informado"}
              </span>
              <span>Fechou em {dataBR(c.data_fechamento)} · 1ª parcela paga em {dataBR(c.data_primeira_parcela)}</span>
            </div>
          ))}
        </div>
      )}
      <div><button className="btn secondary" onClick={onEditar}>{pago ? "Corrigir ou adicionar cotas" : "Registrar pagamento"}</button></div>
    </section>
  );
}

export function PagamentoModal({ lead, vendedores, escolheConsultor, onClose, onSaved }: {
  lead: LeadPagamento; vendedores: Vendedor[]; escolheConsultor: boolean; onClose: () => void; onSaved: () => void;
}) {
  const hoje = hojeEmBrasilia();
  const vazia = (base?: Linha): Linha => ({
    tipo: base?.tipo ?? tipoDoInteresse(lead.interesse), grupo: "", cota: "", contrato: "",
    valor: base ? "" : lead.valor_pretendido ? valorNaTela(Number(lead.valor_pretendido)) : "",
    data_fechamento: base?.data_fechamento ?? diaDoHorario(lead.fechado_em) ?? hoje,
    data_primeira_parcela: base?.data_primeira_parcela ?? hoje,
    com_seguro: base?.com_seguro ?? null, plano: base?.plano ?? "",
  });
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [vendedorId, setVendedorId] = useState(lead.vendedor_id ?? (vendedores.length === 1 ? vendedores[0].id : ""));
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let vivo = true;
    lerCotas(lead.id).then((j) => {
      if (!vivo) return;
      const salvas = j.cotas.filter((c) => c.pagamento !== "cancelado").map((c): Linha => ({
        id: c.id, tipo: c.tipo, grupo: c.grupo ?? "", cota: c.cota ?? "", contrato: c.contrato ?? "", valor: valorNaTela(Number(c.valor)),
        data_fechamento: c.data_fechamento ?? diaDoHorario(j.fechado_em) ?? hoje, data_primeira_parcela: c.data_primeira_parcela ?? hoje,
        com_seguro: c.com_seguro, plano: c.plano ?? "",
      }));
      setLinhas(salvas.length ? salvas : [vazia()]);
    }).catch((e) => { if (vivo) { setErro(e.message); setLinhas([vazia()]); } });
    return () => { vivo = false; };
  }, [lead.id]); // só ao abrir: as linhas são do formulário daqui em diante

  const mudar = (i: number, campo: keyof Linha, valor: Linha[keyof Linha]) =>
    setLinhas((ls) => ls!.map((l, j) => (j === i ? { ...l, [campo]: valor } : l)));
  const total = (linhas ?? []).reduce((s, l) => s + (lerValor(l.valor) ?? 0), 0);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!linhas) return;
    if (escolheConsultor && !vendedorId) return setErro("Escolha o consultor que fez a venda.");
    for (const [i, l] of linhas.entries()) {
      const msg = erroDaCota(l, i + 1, hoje);
      if (msg) return setErro(msg);
    }
    setBusy(true);
    const r = await fetch("/api/vendas", { method: "POST", body: JSON.stringify({ lead_id: lead.id, vendedor_id: vendedorId, cotas: linhas }) });
    setBusy(false);
    if (r.ok) return onSaved();
    setErro(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "não foi possível salvar");
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal largo" onClick={(e) => e.stopPropagation()} onSubmit={salvar}>
        <h3 style={{ margin: 0 }}>Pagamento efetuado — {lead.nome}</h3>
        {escolheConsultor && (
          <label className="cota-campo">Consultor que fez a venda
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)}>
              <option value="">Escolha…</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
            </select>
          </label>
        )}
        {!linhas ? <small style={{ color: "var(--muted)" }}>Carregando…</small> : linhas.map((l, i) => (
          <fieldset key={l.id ?? `nova-${i}`} className="cota-form">
            <legend>
              Cota {i + 1}{l.id ? " (já registrada)" : ""}
              {!l.id && linhas.length > 1 && (
                <button type="button" className="cota-tirar" onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}>Tirar</button>
              )}
            </legend>
            <div className="cota-campo">Tipo
              <div className="seg" role="radiogroup" aria-label={`Tipo da cota ${i + 1}`}>
                {TIPOS_COTA.map((t) => <button key={t.id} type="button" className={l.tipo === t.id ? "on" : ""} onClick={() => mudar(i, "tipo", t.id)}>{t.label}</button>)}
              </div>
            </div>
            <div className="cota-campos">
              <label className="cota-campo">Grupo<input value={l.grupo} maxLength={30} onChange={(e) => mudar(i, "grupo", e.target.value)} /></label>
              <label className="cota-campo">Cota<input value={l.cota} maxLength={30} onChange={(e) => mudar(i, "cota", e.target.value)} /></label>
              <label className="cota-campo">Nº do contrato<input value={l.contrato} maxLength={40} onChange={(e) => mudar(i, "contrato", e.target.value)} /></label>
            </div>
            <label className="cota-campo">Valor (R$)
              <input value={l.valor} inputMode="decimal" placeholder="Ex.: 150.000,00" onChange={(e) => mudar(i, "valor", e.target.value)} />
            </label>
            <div className="cota-campos dois">
              <label className="cota-campo">Data de fechamento<input type="date" max={hoje} value={l.data_fechamento} onChange={(e) => mudar(i, "data_fechamento", e.target.value)} /></label>
              <label className="cota-campo">1ª parcela paga em<input type="date" max={hoje} value={l.data_primeira_parcela} onChange={(e) => mudar(i, "data_primeira_parcela", e.target.value)} /></label>
            </div>
            <div className="cota-campos dois">
              <div className="cota-campo">Seguro
                <div className="seg" role="radiogroup" aria-label={`Seguro da cota ${i + 1}`}>
                  <button type="button" className={l.com_seguro === true ? "on" : ""} onClick={() => mudar(i, "com_seguro", true)}>Com seguro</button>
                  <button type="button" className={l.com_seguro === false ? "on" : ""} onClick={() => mudar(i, "com_seguro", false)}>Sem seguro</button>
                </div>
              </div>
              <div className="cota-campo">Plano de venda
                <div className="seg" role="radiogroup" aria-label={`Plano de venda da cota ${i + 1}`}>
                  {PLANOS.map((p) => <button key={p.id} type="button" className={l.plano === p.id ? "on" : ""} onClick={() => mudar(i, "plano", p.id)}>{p.label}</button>)}
                </div>
              </div>
            </div>
          </fieldset>
        ))}
        {linhas && linhas.length < MAX_COTAS && (
          <div><button type="button" className="btn secondary" onClick={() => setLinhas([...linhas, vazia(linhas[linhas.length - 1])])}>+ Adicionar outra cota</button></div>
        )}
        {linhas && <div className="cota-total">Total: <b>{brl(total)}</b> em {linhas.length} {linhas.length === 1 ? "cota" : "cotas"}</div>}
        <small style={{ color: "var(--muted)" }}>Cota já registrada só pode ser corrigida aqui. Para cancelar uma, o admin marca “cancelado” na lista de vendas do Dashboard.</small>
        {erro && <small style={{ color: "#b4232c" }}>{erro}</small>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancelar</button>
          <button className="btn" disabled={busy || !linhas}>{busy ? "Salvando…" : "Salvar pagamento"}</button>
        </div>
      </form>
    </div>
  );
}
