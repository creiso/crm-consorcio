"use client";
import { useEffect, useState } from "react";
import { brl } from "@/lib/supabase";
import { TIPOS_COTA } from "@/lib/cotas";
import { MAX_TEXTO_FOLLOWUP, haQuanto, tipoDoFollowup } from "@/lib/followup";

// Follow-up do lead, sempre à vista quando o lead é aberto: valor da proposta e tipo de interesse,
// quantas ligações e mensagens já foram tentadas e o histórico de observações (SQL 023).

type Item = { id: string; tipo: string; texto: string | null; criado_em: string; autor: string | null; podeApagar: boolean };
export type LeadFollowUp = {
  id: string; updated_at: string; observacoes: string | null; interesse: string | null;
  valor_pretendido: number | null; valor_consorcio: string | null;
  valor_proposta?: number | null; tipo_interesse?: string | null;
  qtd_ligacoes?: number; qtd_mensagens?: number; qtd_observacoes?: number; ultimo_contato_em?: string | null;
};
type Proposta = { valor: string; tipo: string };
type Tipo = "ligacao" | "mensagem" | "observacao";

// "12/11, 14:32" (com o ano quando não é deste ano), no horário de Brasília
const quando = (iso: string) => {
  const d = new Date(iso);
  const outroAno = d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", ...(outroAno ? { year: "2-digit" } : {}), hour: "2-digit", minute: "2-digit",
  });
};
const valorNaTela = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FollowUp({ lead, onMudou, salvarProposta }: {
  lead: LeadFollowUp; onMudou: () => void; salvarProposta: (p: Proposta) => Promise<string | null>;
}) {
  const [itens, setItens] = useState<Item[] | null>(null);
  const [faltaSql, setFaltaSql] = useState(false);
  const [texto, setTexto] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [erro, setErro] = useState("");

  // histórico do lead; carrega de novo quando o lead muda (cada registro reconta e atualiza o lead)
  useEffect(() => {
    let vivo = true;
    fetch(`/api/leads/followup?lead=${lead.id}`, { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!vivo) return;
        if (ok) { setItens(j.itens ?? []); setFaltaSql(false); }
        else if (j.sqlFaltando) setFaltaSql(true);
        else setErro(j.error ?? "Não foi possível carregar o follow-up.");
      })
      .catch(() => { if (vivo) setErro("Sem conexão para carregar o follow-up."); });
    return () => { vivo = false; };
  }, [lead.id, lead.updated_at]);

  // os números saem do histórico já carregado (na hora, sem esperar o Kanban); antes disso, do lead
  const conta = (tipo: Tipo, doLead: number | undefined) => (itens ? itens.filter((i) => i.tipo === tipo).length : doLead ?? 0);
  const ultimo = itens ? itens.find((i) => i.tipo !== "observacao")?.criado_em ?? null : lead.ultimo_contato_em ?? null;
  const contadores = [
    { tipo: "ligacao" as const, rotulo: "Ligações", icone: "📞", n: conta("ligacao", lead.qtd_ligacoes) },
    { tipo: "mensagem" as const, rotulo: "Mensagens", icone: "💬", n: conta("mensagem", lead.qtd_mensagens) },
    { tipo: "observacao" as const, rotulo: "Observações", icone: "📝", n: conta("observacao", lead.qtd_observacoes) },
  ];

  async function registrar(tipo: Tipo) {
    setErro("");
    if (tipo === "observacao" && !texto.trim()) return setErro("Escreva a observação antes de salvar.");
    setBusy(tipo);
    try {
      const r = await fetch("/api/leads/followup", { method: "POST", body: JSON.stringify({ lead_id: lead.id, tipo, texto }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (j.sqlFaltando) setFaltaSql(true);
        return setErro(j.error ?? "Não foi possível salvar.");
      }
      setItens((l) => [j.item as Item, ...(l ?? [])]);
      setTexto("");
      onMudou();
    } catch {
      setErro("Sem conexão: tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  async function apagar(item: Item) {
    const nome = tipoDoFollowup(item.tipo)?.label.toLowerCase() ?? "anotação";
    if (!window.confirm(`Apagar a ${nome} de ${quando(item.criado_em)}?`)) return;
    setErro("");
    setBusy(item.id);
    try {
      const r = await fetch(`/api/leads/followup?id=${item.id}`, { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setErro(j.error ?? "Não foi possível apagar.");
      setItens((l) => (l ?? []).filter((i) => i.id !== item.id));
      onMudou();
    } catch {
      setErro("Sem conexão: tente de novo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PropostaDoLead lead={lead} salvar={salvarProposta} />

      <section className="follow" aria-label="Follow-up">
        <div className="follow-topo">
          <h3>Follow-up</h3>
          <small>{ultimo ? `Último contato ${haQuanto(ultimo)} (${quando(ultimo)})` : "Nenhuma ligação ou mensagem registrada"}</small>
        </div>

        <div className="follow-contadores">
          {contadores.map((c) => (
            <div key={c.tipo} className={`follow-contador ${c.tipo}`}>
              <b>{c.n}</b>
              <span>{c.icone} {c.rotulo}</span>
            </div>
          ))}
        </div>

        {faltaSql ? (
          <div className="follow-aviso">⚠ Rode o SQL 023_follow_up.sql no Supabase para registrar ligações, mensagens e observações.</div>
        ) : (
          <div className="follow-novo">
            <textarea rows={3} maxLength={MAX_TEXTO_FOLLOWUP} value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Observação do follow-up"
              placeholder="Como foi o contato? Ex.: não atendeu; pediu para ligar sexta às 10h; mandei a simulação…" />
            <div className="follow-botoes">
              <button type="button" className="btn secondary" disabled={!!busy} onClick={() => registrar("ligacao")}>
                {busy === "ligacao" ? "Salvando…" : "📞 Registrar ligação"}
              </button>
              <button type="button" className="btn secondary" disabled={!!busy} onClick={() => registrar("mensagem")}>
                {busy === "mensagem" ? "Salvando…" : "💬 Registrar mensagem"}
              </button>
              <button type="button" className="btn" disabled={!!busy || !texto.trim()} onClick={() => registrar("observacao")}>
                {busy === "observacao" ? "Salvando…" : "📝 Salvar observação"}
              </button>
            </div>
            <small className="follow-dica">Cada clique em ligação ou mensagem conta uma tentativa. O que estiver escrito acima vai junto.</small>
          </div>
        )}
        {erro && <small className="follow-erro" role="alert">{erro}</small>}

        <ul className="follow-lista">
          {(itens ?? []).map((i) => {
            const t = tipoDoFollowup(i.tipo);
            return (
              <li key={i.id} className={`follow-item ${i.tipo}`}>
                <div className="follow-item-topo">
                  <span><b>{t ? `${t.icone} ${t.label}` : i.tipo}</b>{i.autor ? ` · ${i.autor}` : ""}</span>
                  <span>
                    <time dateTime={i.criado_em} title={haQuanto(i.criado_em)}>{quando(i.criado_em)}</time>
                    {i.podeApagar && (
                      <button type="button" className="follow-apagar" disabled={busy === i.id} onClick={() => apagar(i)}>Apagar</button>
                    )}
                  </span>
                </div>
                {i.texto && <p>{i.texto}</p>}
              </li>
            );
          })}
          {lead.observacoes && (
            <li className="follow-item fixo">
              <div className="follow-item-topo"><span><b>📌 Observação do cadastro</b></span></div>
              <p>{lead.observacoes}</p>
            </li>
          )}
        </ul>
        {itens === null && !faltaSql && !erro && <small className="follow-dica">Carregando o histórico…</small>}
        {itens?.length === 0 && !lead.observacoes && <small className="follow-dica">Nada registrado ainda.</small>}
      </section>
    </>
  );
}

// Valor da proposta e tipo de interesse (os mesmos tipos das cotas: já vêm preenchidos no Pagamento efetuado).
function PropostaDoLead({ lead, salvar }: { lead: LeadFollowUp; salvar: (p: Proposta) => Promise<string | null> }) {
  const doLead = (): Proposta => ({ valor: lead.valor_proposta ? valorNaTela(Number(lead.valor_proposta)) : "", tipo: lead.tipo_interesse ?? "" });
  const [d, setD] = useState<Proposta>(doLead);
  const [salvo, setSalvo] = useState<Proposta>(doLead);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const mudou = d.valor.trim() !== salvo.valor.trim() || d.tipo !== salvo.tipo;
  const pedido = lead.valor_pretendido ? brl(Number(lead.valor_pretendido)) : lead.valor_consorcio;
  const interesseDoFormulario = !d.tipo && lead.interesse ? lead.interesse : null;
  const mudar = (novo: Partial<Proposta>) => { setD({ ...d, ...novo }); setMsg(null); };

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!mudou || busy) return;
    setBusy(true);
    const erro = await salvar(d);
    setBusy(false);
    if (erro) return setMsg({ ok: false, texto: erro });
    setSalvo(d);
    setMsg({ ok: true, texto: "Proposta salva." });
  }

  return (
    <form className="follow-proposta" onSubmit={enviar} aria-label="Proposta">
      <label className="cota-campo">
        Valor da proposta
        <input inputMode="decimal" placeholder="Ex.: 150.000,00" maxLength={20} value={d.valor} onChange={(e) => mudar({ valor: e.target.value })} />
        {pedido && <small>Pedido no formulário: {pedido}</small>}
      </label>
      <div className="cota-campo">
        Tipo de interesse
        <div className="seg" role="radiogroup" aria-label="Tipo de interesse">
          {TIPOS_COTA.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={d.tipo === t.id} className={d.tipo === t.id ? "on" : ""}
              onClick={() => mudar({ tipo: d.tipo === t.id ? "" : t.id })}>{t.label}</button>
          ))}
        </div>
        {interesseDoFormulario && <small>No formulário: {interesseDoFormulario}</small>}
      </div>
      {(mudou || msg) && (
        <div className="follow-proposta-rodape">
          {msg && <small className={msg.ok ? "follow-ok" : "follow-erro"} role={msg.ok ? "status" : "alert"}>{msg.texto}</small>}
          {mudou && <button className="btn" disabled={busy}>{busy ? "Salvando…" : "Salvar proposta"}</button>}
        </div>
      )}
    </form>
  );
}
