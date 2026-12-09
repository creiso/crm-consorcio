"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { STATUSES, LeadStatus, brl } from "@/lib/supabase";
import Avatar from "../Avatar";
import { textoFormulario } from "@/lib/texto";
import { MAX_OBS_DESCARTE, MOTIVOS_DESCARTE, nomeDoMotivo } from "@/lib/descarte";
import { diasAteFechar, nomeDoTipo, textoDias, tipoDoInteresse } from "@/lib/cotas";
import { haQuanto } from "@/lib/followup";
import ConversaWhatsapp from "./ConversaWhatsapp";
import { CotasDoLead, PagamentoModal } from "./Cotas";
import { FollowUp } from "./FollowUp";
import { AlertasAvapro } from "./AlertasAvapro";

type Lead = {
  id: string; nome: string; telefone: string | null; email: string | null; cidade: string | null;
  interesse: string | null; valor_pretendido: number | null; status: LeadStatus; observacoes: string | null;
  renda: string | null; valor_consorcio: string | null; conhece_consorcio: string | null;
  plataforma: string | null; campanha: string | null; conjunto: string | null; anuncio: string | null; formulario: string | null;
  criado_em: string | null; created_at: string; updated_at: string;
  vendedor_id: string | null; vendedores: { nome: string; foto_url: string | null } | null;
  equipe_id: string | null; equipes: { nome: string } | null;
  reuniao_em?: string | null; reuniao_status?: "agendada" | "feita" | "nao_compareceu" | null; reuniao_remarcacoes?: number | null;
  whatsapp_status?: string | null; whatsapp_motivo?: string | null;
  motivo_descarte?: string | null; descarte_obs?: string | null;
  fechado_em?: string | null; pago_em?: string | null;
  origem?: string | null;
  // follow-up (SQL 023): sem o SQL esses campos não vêm
  valor_proposta?: number | null; tipo_interesse?: string | null;
  qtd_ligacoes?: number; qtd_mensagens?: number; qtd_observacoes?: number; ultimo_contato_em?: string | null;
  dados_extras: Record<string, unknown> | null;
};
type CorpoReuniao = { status?: "reuniao"; reuniao: { acao: "agendar" | "feita" | "nao_compareceu"; em?: string } };
type Vendedor = { id: string; nome: string; papel?: string; equipe_id?: string | null };
type Equipe = { id: string; nome: string };

const ATUALIZA_MS = 15000;
// no celular a lista se atualiza menos vezes (bateria e dados); ao voltar para o app atualiza na hora
const ATUALIZA_CELULAR_MS = 15000;
const CELULAR = "(max-width: 640px)";
const POR_PAGINA = 50;
const PLATAFORMA: Record<string, string> = { ig: "Instagram", fb: "Facebook", msg: "Messenger", an: "Audience Network", wa: "WhatsApp" };

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Leads antigos (antes da próxima sincronização) ainda têm estes dados só nas colunas extras da planilha.
function extra(l: Lead, palavras: string[]) {
  for (const [k, v] of Object.entries(l.dados_extras ?? {})) {
    if (palavras.some((p) => norm(k).includes(p)) && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

// respostas "em código" da Meta (entre_r$_2.000_a_r$_3.000) aparecem legíveis
const renda = (l: Lead) => textoFormulario(l.renda ?? extra(l, ["renda", "salario"]));
const conhece = (l: Lead) => textoFormulario(l.conhece_consorcio ?? extra(l, ["conhece", "sabe como funciona"]));
const valorConsorcio = (l: Lead) => (l.valor_pretendido ? brl(Number(l.valor_pretendido)) : textoFormulario(l.valor_consorcio));
const plataforma = (l: Lead) => (l.plataforma ? PLATAFORMA[l.plataforma] ?? l.plataforma : null);
const origemDoLead = (l: Lead) => plataforma(l) ?? (l.origem === "avapro" ? "AvaPro" : null);
// tipo de interesse escolhido no follow-up; sem ele, o que a pessoa disse no formulário
function interesseDoLead(l: Lead) {
  const tipo = nomeDoTipo(l.tipo_interesse) ?? nomeDoTipo(tipoDoInteresse(l.interesse));
  if (tipo) return tipo;
  const t = (l.interesse ?? "").trim();
  return t.length > 22 ? `${t.slice(0, 21)}…` : t || null;
}
// etiquetas do card e do topo do lead: valor da proposta, tipo de interesse e de onde veio
function etiquetas(l: Lead) {
  const lista: { classe: string; texto: string; titulo: string }[] = [];
  if (l.valor_proposta) lista.push({ classe: "valor", texto: brl(Number(l.valor_proposta)), titulo: "Valor da proposta" });
  const interesse = interesseDoLead(l);
  if (interesse) lista.push({ classe: "tipo", texto: interesse, titulo: "Tipo de interesse" });
  const origem = origemDoLead(l);
  if (origem) lista.push({ classe: "origem", texto: origem, titulo: "De onde veio o lead" });
  return lista;
}
const ETAPAS_ATIVAS = ["lead", "atendimento", "reuniao", "proposta", "fechamento"];
const simNao = (v: unknown) => (String(v).toLowerCase() === "true" ? "sim" : String(v).toLowerCase() === "false" ? "não" : null);

// Quando o lead foi criado de verdade (created_time da planilha); sem isso, quando entrou no sistema.
function criadoEm(l: Lead) {
  const d = new Date(l.criado_em ?? extra(l, ["created time"]) ?? l.created_at);
  return isNaN(d.getTime()) ? new Date(l.created_at) : d;
}

const fmtData = (d: Date, completo = false) =>
  d.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "short",
    ...(completo ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit",
  });

// "qui., 30 out. · 14:00" no horário de Brasília
const fmtReuniao = (iso: string) => {
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "short" });
  return `${dia} · ${d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}`;
};
function falta(iso: string) {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (min < 60) return `em ${Math.max(min, 1)} min`;
  if (min < 24 * 60) return `em ${Math.round(min / 60)} h`;
  const dias = Math.round(min / 1440);
  return dias === 1 ? "em 1 dia" : `em ${dias} dias`;
}
const reuniaoPassou = (l: Lead) => !!l.reuniao_em && new Date(l.reuniao_em).getTime() <= Date.now();
const fechou = (l: Lead) => !!l.fechado_em && (l.status === "fechamento" || l.status === "pago");
const diaCurto = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

// Selo da reunião no card e no painel. Depois do horário liberam "feita" e "não apareceu".
function SeloReuniao({ lead, onFeita, onNaoVeio, onRemarcar }: {
  lead: Lead; onFeita: () => void; onNaoVeio: () => void; onRemarcar: () => void;
}) {
  if (!lead.reuniao_em || !lead.reuniao_status) return null;
  const parar = (f: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); f(); };
  if (lead.reuniao_status === "feita")
    return <div className="reuniao feita">✓ Reunião feita · {fmtReuniao(lead.reuniao_em)}</div>;
  if (lead.reuniao_status === "nao_compareceu")
    return (
      <>
        <div className="reuniao faltou">✕ Não compareceu · {fmtReuniao(lead.reuniao_em)}</div>
        <div className="reuniao-acoes"><button onClick={parar(onRemarcar)}>📅 Remarcar</button></div>
      </>
    );
  if (!reuniaoPassou(lead))
    return <div className="reuniao agendada">📅 {fmtReuniao(lead.reuniao_em)} <em>{falta(lead.reuniao_em)}</em></div>;
  return (
    <>
      <div className="reuniao pendente">⏰ Reunião {fmtReuniao(lead.reuniao_em)} — como foi?</div>
      <div className="reuniao-acoes">
        <button className="ok" onClick={parar(onFeita)}>✓ Feita</button>
        <button className="nao" onClick={parar(onNaoVeio)}>✕ Não apareceu / remarcou</button>
      </div>
    </>
  );
}

function whatsapp(tel: string | null) {
  const d = (tel ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return `https://wa.me/${d.length <= 11 ? "55" + d : d}`;
}
// "tel:" para o botão Ligar do celular (número brasileiro sem DDI ganha o +55)
function ligar(tel: string | null) {
  const d = (tel ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return `tel:+${d.length <= 11 ? "55" + d : d}`;
}

export default function Kanban() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const [over, setOver] = useState<string | null>(null);
  const [pagamentoLead, setPagamentoLead] = useState<Lead | null>(null);
  const [reuniaoLead, setReuniaoLead] = useState<{ lead: Lead; modo: "agendar" | "nao_compareceu" } | null>(null);
  const [descarteLead, setDescarteLead] = useState<Lead | null>(null);
  const [aviso, setAviso] = useState("");
  const [colunasComErro, setColunasComErro] = useState<string[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [novoLead, setNovoLead] = useState(false);
  const [etapa, setEtapa] = useState<LeadStatus>("lead"); // celular: uma etapa por vez, escolhida nas abas
  const [busca, setBusca] = useState("");
  const [papel, setPapel] = useState<string>("vendedor");
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [minhaEquipe, setMinhaEquipe] = useState<string | null>(null);
  const [filtroEquipe, setFiltroEquipe] = useState("");
  const [novos, setNovos] = useState<Set<string>>(new Set());
  const [totais, setTotais] = useState<Record<string, number>>({});
  const [carregando, setCarregando] = useState<string | null>(null);
  const limitesRef = useRef<Record<string, number>>({}); // quantos leads cada coluna mostra
  const buscaRef = useRef("");
  const equipeRef = useRef("");
  const maisRecente = useRef<string | null>(null);
  const arrastando = useRef(false);

  const load = useCallback(async () => {
    if (arrastando.current) return; // não mexe no quadro no meio de um arraste
    const params = new URLSearchParams();
    STATUSES.forEach((s) => params.set(s.id, String(limitesRef.current[s.id] ?? POR_PAGINA)));
    if (buscaRef.current) params.set("q", buscaRef.current);
    if (equipeRef.current) params.set("equipe", equipeRef.current);
    const r = await fetch(`/api/leads?${params}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (!r?.leads || arrastando.current) return;
    const lista: Lead[] = r.leads;

    // destaca só leads criados depois do mais recente já visto (não os que vieram pelo "carregar mais")
    const topo = lista.reduce<string | null>((m, l) => (!m || l.created_at > m ? l.created_at : m), null);
    if (maisRecente.current && !buscaRef.current) {
      const chegaram = lista.filter((l) => l.created_at > maisRecente.current!).map((l) => l.id);
      if (chegaram.length) {
        setNovos((s) => new Set([...s, ...chegaram]));
        setTimeout(() => setNovos((s) => { const n = new Set(s); chegaram.forEach((id) => n.delete(id)); return n; }), 15000);
      }
    }
    if (topo && (!maisRecente.current || topo > maisRecente.current)) maisRecente.current = topo;
    setLeads(lista);
    setTotais(r.totais ?? {});
    setColunasComErro(r.colunasComErro ?? []);
    setVendedores(r.vendedores ?? []);
    setEquipes(r.equipes ?? []);
    setPapel(r.perfil?.papel ?? "vendedor");
    setMinhaEquipe(r.perfil?.equipe_id ?? null);
  }, []);

  // Atualiza sozinho a cada 15 s (junto com as planilhas a cada 15 s, o lead novo aparece em até 30 s) enquanto a aba está visível, e na hora ao voltar para a aba.
  useEffect(() => {
    load();
    const ms = window.matchMedia(CELULAR).matches ? ATUALIZA_CELULAR_MS : ATUALIZA_MS;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, ms);
    const voltar = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", voltar);
    window.addEventListener("focus", voltar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", voltar); window.removeEventListener("focus", voltar); };
  }, [load]);

  // link "Abrir no CRM" do grupo dos leads prontos (/kanban?abrir=<id>): abre a ficha quando o lead chegar no quadro.
  // Lead que a pessoa não pode ver não vem na lista, então nada abre.
  const abrirRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    abrirRef.current = params.get("abrir");
    if (abrirRef.current) {
      params.delete("abrir");
      window.history.replaceState(null, "", window.location.pathname + (params.size ? `?${params}` : ""));
    }
  }, []);
  useEffect(() => {
    const alvo = abrirRef.current && leads.find((l) => l.id === abrirRef.current);
    if (!alvo) return;
    abrirRef.current = null;
    setEtapa(alvo.status);
    setAberto(alvo.id);
  }, [leads]);

  // busca no servidor, esperando a pessoa parar de digitar
  useEffect(() => {
    const t = setTimeout(() => { buscaRef.current = busca.trim(); load(); }, 350);
    return () => clearTimeout(t);
  }, [busca, load]);

  async function carregarMais(status: string) {
    setCarregando(status);
    const novo = { ...limitesRef.current, [status]: (limitesRef.current[status] ?? POR_PAGINA) + POR_PAGINA };
    limitesRef.current = novo;
    await load();
    setCarregando(null);
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, ...body } : l)));
    await fetch("/api/leads", { method: "PATCH", body: JSON.stringify({ id, ...body }) });
    load();
  }

  function mover(id: string, status: LeadStatus) {
    const lead = leads.find((l) => l.id === id);
    if (!lead || lead.status === status) return;
    if (status === "pago") return setPagamentoLead(lead); // pede as cotas
    if (status === "reuniao") return setReuniaoLead({ lead, modo: "agendar" }); // pede data e horário
    if (status === "descarte") return setDescarteLead(lead); // pede o motivo
    patch(id, { status });
  }

  // salva e devolve a mensagem de erro (ou null); aviso do servidor (ex.: falta SQL) aparece embaixo
  async function salvarLead(id: string, corpo: Record<string, unknown>) {
    const r = await fetch("/api/leads", { method: "PATCH", body: JSON.stringify({ id, ...corpo }) });
    const j = await r.json().catch(() => ({})) as { error?: string; aviso?: string };
    if (!r.ok) return j.error ?? "não foi possível salvar";
    if (j.aviso) { setAviso(j.aviso); setTimeout(() => setAviso(""), 8000); }
    load();
    return null;
  }

  // agendar / feita / não apareceu: devolve a mensagem de erro (ou null se deu certo)
  async function enviarReuniao(lead: Lead, corpo: CorpoReuniao) {
    const r = await fetch("/api/leads", { method: "PATCH", body: JSON.stringify({ id: lead.id, ...corpo }) });
    if (!r.ok) return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "não foi possível salvar";
    load();
    return null;
  }
  async function reuniaoFeita(lead: Lead) {
    const erro = await enviarReuniao(lead, { reuniao: { acao: "feita" } });
    if (erro) { setAviso(erro); setTimeout(() => setAviso(""), 5000); }
  }

  function filtrarEquipe(v: string) {
    setFiltroEquipe(v);
    equipeRef.current = v;
    load();
  }

  const leadAberto = leads.find((l) => l.id === aberto) ?? null;
  const lider = papel === "admin" || papel === "coordenador";
  const nomeEquipe = (id: string | null | undefined) => equipes.find((e) => e.id === id)?.nome;

  return (
    <>
      <div className="kanban-tela">
        <div className="kanban-topo">
          <h1 style={{ margin: 0 }}>
            <span className="so-desk">Kanban de leads</span>
            <span className="so-cel">{lider ? "Leads" : "Meus leads"}</span>
          </h1>
          {papel === "coordenador" && <span className="pill-equipe">{nomeEquipe(minhaEquipe) ?? "sem equipe"}</span>}
          <input placeholder="Buscar nome, telefone, cidade" value={busca} onChange={(e) => setBusca(e.target.value)} className="busca-leads" type="search" enterKeyHint="search" />
          {papel === "admin" && equipes.length > 0 && (
            <select value={filtroEquipe} onChange={(e) => filtrarEquipe(e.target.value)} style={{ maxWidth: 220 }} aria-label="Filtrar por equipe">
              <option value="">Todas as equipes</option>
              {equipes.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              <option value="sem">Sem equipe</option>
            </select>
          )}
          <button type="button" className="btn so-desk" onClick={() => setNovoLead(true)}>+ Novo lead</button>
          <span className="ao-vivo"><i /> ao vivo</span>
          {papel === "admin" && ["proposta", "fechamento", "pago"].some((s) => colunasComErro.includes(s)) && (
            <span className="pill-aviso">⚠ Rode o SQL 021_etapas_e_cotas.sql no Supabase para ativar as etapas novas</span>
          )}
          {papel === "admin" && colunasComErro.includes("reuniao") && (
            <span className="pill-aviso">⚠ Rode o SQL 009_reuniao.sql no Supabase para ativar a coluna Reunião agendada</span>
          )}
        </div>
        <AlertasAvapro />
        {/* celular: em vez do quadro, uma lista por etapa */}
        <div className="etapas-abas" role="tablist" aria-label="Etapas">
          {STATUSES.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={etapa === s.id} className={etapa === s.id ? "on" : ""} onClick={() => setEtapa(s.id)}>
              {s.label} <span>{Math.max(totais[s.id] ?? 0, leads.filter((l) => l.status === s.id).length)}</span>
            </button>
          ))}
        </div>
        <div className="board">
          {STATUSES.map((s) => {
            const items = leads.filter((l) => l.status === s.id);
            const total = Math.max(totais[s.id] ?? 0, items.length);
            return (
              <div
                key={s.id}
                className={`col ${over === s.id ? "over" : ""} ${etapa === s.id ? "ativa" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setOver(s.id); }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => { setOver(null); arrastando.current = false; mover(e.dataTransfer.getData("id"), s.id); }}
              >
                <h3>{s.label} <span>{total}</span></h3>
                {items.length === 0 && <div className="col-vazia">{busca.trim() ? "Nenhum lead encontrado nesta etapa." : "Nenhum lead nesta etapa."}</div>}
                {items.map((l) => {
                  const chips = etiquetas(l);
                  // com proposta, o valor dela já está na etiqueta; sem, mostra o que o cliente pediu
                  const valor = l.valor_proposta ? null : valorConsorcio(l);
                  const rendaLead = valor || l.valor_proposta ? null : renda(l);
                  const wa = whatsapp(l.telefone);
                  const tel = ligar(l.telefone);
                  return (
                    <div
                      key={l.id}
                      className={`lead ${novos.has(l.id) ? "novo" : ""} ${!l.vendedor_id ? "sem-dono" : ""}`}
                      draggable
                      onDragStart={(e) => { arrastando.current = true; e.dataTransfer.setData("id", l.id); }}
                      onDragEnd={() => { arrastando.current = false; }}
                      onClick={() => setAberto(l.id)}
                    >
                      <div className="lead-top">
                        <strong>{l.nome}</strong>
                        {novos.has(l.id) && <span className="badge-novo">novo</span>}
                        {l.whatsapp_status === "aguardando" && <span className="badge-wa" title={l.whatsapp_motivo ?? "Cliente esperando resposta no WhatsApp"}>🔔 WhatsApp</span>}
                        {l.whatsapp_status === "ia" && <span title="A IA está respondendo no WhatsApp">🤖</span>}
                      </div>
                      {chips.length > 0 && (
                        <div className="lead-chips">
                          {chips.map((c) => <span key={c.classe} className={`etq ${c.classe}`} title={c.titulo}>{c.texto}</span>)}
                        </div>
                      )}
                      {valor && <div className="lead-valor">{valor}</div>}
                      {rendaLead && <div className="lead-valor"><span className="lead-rotulo">Renda</span> {rendaLead}</div>}
                      {l.cidade && <small>📍 {l.cidade}</small>}
                      {l.qtd_ligacoes !== undefined && (
                        <div className="lead-contatos" title="Ligações, mensagens e observações registradas no follow-up">
                          <span>📞 {l.qtd_ligacoes}</span>
                          <span>💬 {l.qtd_mensagens ?? 0}</span>
                          <span>📝 {l.qtd_observacoes ?? 0}</span>
                          {l.ultimo_contato_em
                            ? <em title={`Último contato: ${fmtData(new Date(l.ultimo_contato_em))}`}>{haQuanto(l.ultimo_contato_em)}</em>
                            : ETAPAS_ATIVAS.includes(l.status) && <em className="sem">sem contato</em>}
                        </div>
                      )}
                      {l.status === "descarte" && nomeDoMotivo(l.motivo_descarte) && <span className="chip-descarte">{nomeDoMotivo(l.motivo_descarte)}</span>}
                      {fechou(l) && <span className="chip-fechou" title="Do dia em que o lead chegou até o fechamento">⏱ Fechou em {textoDias(diasAteFechar(criadoEm(l), l.fechado_em!))}</span>}
                      {l.status === "reuniao" && (
                        <SeloReuniao lead={l} onFeita={() => reuniaoFeita(l)}
                          onNaoVeio={() => setReuniaoLead({ lead: l, modo: "nao_compareceu" })}
                          onRemarcar={() => setReuniaoLead({ lead: l, modo: "agendar" })} />
                      )}
                      <div className="lead-rodape">
                        <small title="Quando o lead chegou">{fmtData(criadoEm(l))}</small>
                        <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          {tel && <a href={tel} onClick={(e) => e.stopPropagation()} title="Ligar" aria-label={`Ligar para ${l.nome}`} className="ico-wa so-cel">📞</a>}
                          {wa && <a href={wa} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="WhatsApp" aria-label={`WhatsApp de ${l.nome}`} className="ico-wa">💬</a>}
                          {lider && l.vendedores && <span className="lead-dono">{l.vendedores.nome.split(" ")[0]}</span>}
                          {l.vendedores
                            ? <Avatar nome={l.vendedores.nome} foto={l.vendedores.foto_url} />
                            : <span className="avatar vazio" title="Sem consultor">!</span>}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {total > items.length && (
                  <button className="btn secondary mais" disabled={carregando === s.id} onClick={() => carregarMais(s.id)}>
                    {carregando === s.id ? "Carregando…" : `Carregar mais (${total - items.length} restantes)`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* celular: botão fixo para cadastrar um lead */}
      <button type="button" className="fab-novo so-cel" onClick={() => setNovoLead(true)} aria-label="Novo lead" title="Novo lead">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      {novoLead && (
        <NovoLeadModal lider={lider} mostrarEquipe={papel === "admin"} vendedores={vendedores} nomeEquipe={nomeEquipe}
          onClose={() => setNovoLead(false)}
          onSaved={async (id) => { setNovoLead(false); setEtapa("lead"); await load(); setAberto(id); }} />
      )}
      {leadAberto && (
        <Detalhe
          lead={leadAberto} lider={lider} mostrarEquipe={papel === "admin"} vendedores={vendedores} nomeEquipe={nomeEquipe}
          onClose={() => setAberto(null)}
          onMudou={load}
          onStatus={(status) => mover(leadAberto.id, status)}
          onVendedor={(vendedor_id) => patch(leadAberto.id, { vendedor_id: vendedor_id || null })}
          onReuniao={(modo) => setReuniaoLead({ lead: leadAberto, modo })}
          onReuniaoFeita={() => reuniaoFeita(leadAberto)}
          onDescarte={() => setDescarteLead(leadAberto)}
          onPagamento={() => setPagamentoLead(leadAberto)}
          salvar={(corpo) => salvarLead(leadAberto.id, corpo)}
        />
      )}
      {descarteLead && (
        <DescarteModal lead={descarteLead} onClose={() => setDescarteLead(null)}
          enviar={async (corpo) => {
            const erro = await salvarLead(descarteLead.id, corpo);
            if (!erro) setDescarteLead(null);
            return erro;
          }} />
      )}
      {reuniaoLead && (
        <ReuniaoModal {...reuniaoLead} onClose={() => setReuniaoLead(null)}
          enviar={async (corpo) => {
            const erro = await enviarReuniao(reuniaoLead.lead, corpo);
            if (!erro) setReuniaoLead(null);
            return erro;
          }} />
      )}
      {aviso && <div className="aviso-flutuante" role="status">{aviso}</div>}
      {pagamentoLead && (
        <PagamentoModal lead={pagamentoLead} vendedores={vendedores} escolheConsultor={lider}
          onClose={() => setPagamentoLead(null)} onSaved={() => { setPagamentoLead(null); load(); }} />
      )}
    </>
  );
}

// Lead aberto no meio da tela: o follow-up (proposta, contadores e observações) à esquerda e os dados à direita;
// no celular, um embaixo do outro. Admin e coordenador (líderes) trocam o vendedor; o coordenador só
// recebe a lista da equipe dele.
function Detalhe({ lead, lider, mostrarEquipe, vendedores, nomeEquipe, onClose, onMudou, onStatus, onVendedor, onReuniao, onReuniaoFeita, onDescarte, onPagamento, salvar }: {
  lead: Lead; lider: boolean; mostrarEquipe: boolean; vendedores: Vendedor[]; nomeEquipe: (id?: string | null) => string | undefined;
  onClose: () => void; onMudou: () => void; onStatus: (s: LeadStatus) => void; onVendedor: (id: string) => void;
  onReuniao: (modo: "agendar" | "nao_compareceu") => void; onReuniaoFeita: () => void;
  onDescarte: () => void; onPagamento: () => void; salvar: (corpo: Record<string, unknown>) => Promise<string | null>;
}) {
  const [editando, setEditando] = useState(false);
  const wa = whatsapp(lead.telefone);
  const tel = ligar(lead.telefone);
  // o que já aparece nas seções acima não se repete em "outros dados"
  const usados = ["renda", "salario", "conhece", "sabe como funciona", "created time", "valor do consorcio",
    "platform", "campaign name", "adset name", "ad name", "form name", "is organic"];
  const outros = Object.entries(lead.dados_extras ?? {}).filter(([k, v]) => v !== null && String(v) !== "" && !usados.some((u) => norm(k).includes(u)));
  const organico = simNao(lead.dados_extras?.is_organic);
  const temOrigem = lead.plataforma || lead.campanha || lead.conjunto || lead.anuncio || lead.formulario;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const linha = (rotulo: string, valor: React.ReactNode) => (
    <div className="det-linha"><span>{rotulo}</span><b>{valor || "—"}</b></div>
  );

  const etapa = STATUSES.find((s) => s.id === lead.status)?.label ?? lead.status;

  return (
    <div className="modal-bg lead-modal-bg" onClick={onClose}>
      <div className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="lead-modal-nome" onClick={(e) => e.stopPropagation()}>
        <header className="lead-modal-topo">
          <div className="lead-modal-titulo">
            <h2 id="lead-modal-nome">{lead.nome}</h2>
            <div className="lead-chips">
              <span className="etq etapa">{etapa}</span>
              {etiquetas(lead).map((c) => <span key={c.classe} className={`etq ${c.classe}`} title={c.titulo}>{c.texto}</span>)}
            </div>
            <small>Chegou em {fmtData(criadoEm(lead), true)} · {lead.vendedores?.nome ?? "sem consultor"}</small>
          </div>
          <div className="lead-modal-acoes">
            {tel && <a className="btn btn-ligar so-cel" href={tel}>📞 Ligar</a>}
            {wa && <a className="btn btn-wa" href={wa} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
            {!editando && <button className="btn secondary" onClick={() => setEditando(true)}>✏️ Editar</button>}
            {/* celular: mudar a etapa sem rolar até o fim da ficha */}
            <label className="mover-cel so-cel">
              <span>Mover para</span>
              <select value={lead.status} onChange={(e) => onStatus(e.target.value as LeadStatus)} aria-label="Mover o lead para a etapa">
                {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
          </div>
          <button className="btn secondary lead-modal-fechar" onClick={onClose} aria-label="Fechar">✕</button>
        </header>

        <div className="lead-modal-corpo">
          <div className="lead-modal-col">
            <FollowUp key={lead.id} lead={lead} onMudou={onMudou} salvarProposta={(proposta) => salvar({ proposta })} />
          </div>

          <div className="lead-modal-col lado">
            <ConversaWhatsapp leadId={lead.id} status={lead.whatsapp_status} motivo={lead.whatsapp_motivo} />

            {editando ? (
              <EditarLead lead={lead} onCancelar={() => setEditando(false)}
                salvar={async (dados) => {
                  const erro = await salvar({ dados });
                  if (!erro) setEditando(false);
                  return erro;
                }} />
            ) : (
              <section>
                <div className="det-label" style={{ marginBottom: 4 }}>Dados do lead</div>
                {linha("Valor pedido", valorConsorcio(lead))}
                {linha("Renda mensal", renda(lead))}
                {linha("Cidade", lead.cidade)}
                {linha("Conhece consórcio", conhece(lead))}
                {linha("Criado em", fmtData(criadoEm(lead), true) + " (Brasília)")}
                {linha("Telefone", lead.telefone)}
                {linha("E-mail", lead.email)}
                {lead.interesse && linha("Interesse", lead.interesse)}
              </section>
            )}

            {lead.status === "descarte" && (
              <section style={{ display: "grid", gap: 6 }}>
                <div className="det-label">Motivo do descarte</div>
                <b style={{ fontWeight: 500 }}>{nomeDoMotivo(lead.motivo_descarte) ?? "Não informado"}</b>
                {lead.descarte_obs && <small style={{ color: "var(--muted)", overflowWrap: "anywhere" }}>{lead.descarte_obs}</small>}
                <div><button className="btn secondary" onClick={onDescarte}>{lead.motivo_descarte ? "Trocar motivo" : "Informar motivo"}</button></div>
              </section>
            )}

            {fechou(lead) && (
              <section>
                <div className="det-label" style={{ marginBottom: 4 }}>Fechamento</div>
                {linha("Chegou em", diaCurto(criadoEm(lead).toISOString()))}
                {linha("Fechou em", diaCurto(lead.fechado_em!))}
                {linha("Tempo até o fechamento", textoDias(diasAteFechar(criadoEm(lead), lead.fechado_em!)))}
                {lead.pago_em && lead.status === "pago" && linha("1ª parcela paga em", diaCurto(lead.pago_em))}
              </section>
            )}

            {(lead.status === "fechamento" || lead.status === "pago") && (
              <CotasDoLead leadId={lead.id} pago={lead.status === "pago"} atualizadoEm={lead.updated_at} onEditar={onPagamento} />
            )}

            {lead.reuniao_em && lead.reuniao_status && (
              <section>
                <div className="det-label" style={{ marginBottom: 6 }}>Reunião</div>
                <SeloReuniao lead={lead} onFeita={onReuniaoFeita} onNaoVeio={() => onReuniao("nao_compareceu")} onRemarcar={() => onReuniao("agendar")} />
                {!!lead.reuniao_remarcacoes && <small style={{ color: "var(--muted)", display: "block", marginTop: 6 }}>Remarcada {lead.reuniao_remarcacoes}×</small>}
                {lead.reuniao_status === "agendada" && !reuniaoPassou(lead) && (
                  <div className="reuniao-acoes"><button onClick={() => onReuniao("agendar")}>Alterar horário</button></div>
                )}
              </section>
            )}

            {temOrigem && (
              <section>
                <div className="det-label" style={{ marginBottom: 4 }}>Origem do lead</div>
                {linha("Plataforma", [plataforma(lead), organico === "sim" ? "orgânico" : organico === "não" ? "anúncio pago" : null].filter(Boolean).join(" · "))}
                {lead.campanha && linha("Campanha", lead.campanha)}
                {lead.conjunto && linha("Conjunto", lead.conjunto)}
                {lead.anuncio && linha("Anúncio", lead.anuncio)}
                {lead.formulario && linha("Formulário", lead.formulario)}
              </section>
            )}

            <section style={{ display: "grid", gap: 8 }}>
              <label className="det-label">Etapa</label>
              <select value={lead.status} onChange={(e) => onStatus(e.target.value as LeadStatus)}>
                {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
              {mostrarEquipe && <>
                <label className="det-label">Equipe</label>
                <b>{lead.equipes?.nome ?? "Sem equipe"}</b>
              </>}
              <label className="det-label">Consultor</label>
              {lider ? (
                <select value={lead.vendedor_id ?? ""} onChange={(e) => onVendedor(e.target.value)}
                  style={{ borderColor: lead.vendedor_id ? "#ccc" : "#e3262f" }}>
                  <option value="">⚠ Sem consultor</option>
                  {vendedores.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.nome}{v.papel === "coordenador" ? " (coord.)" : ""}{mostrarEquipe && nomeEquipe(v.equipe_id) ? ` — ${nomeEquipe(v.equipe_id)}` : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Avatar nome={lead.vendedores?.nome} foto={lead.vendedores?.foto_url} tamanho={28} />
                  <b>{lead.vendedores?.nome ?? "—"}</b>
                </span>
              )}
            </section>

            {outros.length > 0 && (
              <details>
                <summary className="det-label" style={{ cursor: "pointer" }}>Outros dados da planilha ({outros.length})</summary>
                {outros.map(([k, v]) => linha(k, String(v)))}
              </details>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Cadastrar um lead à mão (indicação, cliente que ligou, contato de rua). Entra na etapa Novo.
// O consultor fica dono do lead que cadastra; admin e coordenador escolhem para quem vai.
function NovoLeadModal({ lider, mostrarEquipe, vendedores, nomeEquipe, onClose, onSaved }: {
  lider: boolean; mostrarEquipe: boolean; vendedores: Vendedor[]; nomeEquipe: (id?: string | null) => string | undefined;
  onClose: () => void; onSaved: (id: string) => void;
}) {
  const [d, setD] = useState({ nome: "", telefone: "", email: "", cidade: "", valor: "", interesse: "", observacoes: "" });
  const [plataforma, setPlataforma] = useState("");
  const [vendedorId, setVendedorId] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const campo = (nome: keyof typeof d, rotulo: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>{rotulo}<input value={d[nome]} onChange={(e) => setD({ ...d, [nome]: e.target.value })} {...extra} /></label>
  );

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!d.telefone.trim() && !d.email.trim()) return setErro("Informe o telefone ou o e-mail do lead.");
    setBusy(true);
    setErro("");
    try {
      const r = await fetch("/api/leads", { method: "POST", body: JSON.stringify({ dados: d, plataforma, vendedor_id: vendedorId || null }) });
      const j = await r.json().catch(() => ({})) as { id?: string; error?: string };
      if (!r.ok || !j.id) return setErro(j.error ?? "Não foi possível cadastrar o lead.");
      onSaved(j.id);
    } catch {
      setErro("Sem conexão: tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal largo editar-lead" onClick={(e) => e.stopPropagation()} onSubmit={enviar}>
        <h3 style={{ margin: 0 }}>Novo lead</h3>
        {campo("nome", "Nome", { required: true, minLength: 2, maxLength: 120, autoFocus: true, autoComplete: "off" })}
        {campo("telefone", "Telefone (com DDD)", { type: "tel", inputMode: "tel", maxLength: 20, autoComplete: "off" })}
        {campo("email", "E-mail", { type: "email", maxLength: 120, autoComplete: "off" })}
        {campo("cidade", "Cidade", { maxLength: 120 })}
        {campo("valor", "Valor do consórcio", { maxLength: 60, placeholder: "Ex.: R$ 150.000" })}
        {campo("interesse", "Interesse", { maxLength: 120, placeholder: "Imóvel, carro, moto…" })}
        <label>De onde veio
          <select value={plataforma} onChange={(e) => setPlataforma(e.target.value)}>
            <option value="">Indicação ou outro</option>
            <option value="ig">Instagram</option>
            <option value="fb">Facebook</option>
            <option value="wa">WhatsApp</option>
          </select>
        </label>
        {lider && (
          <label>Consultor
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)}>
              <option value="">Sem consultor (fica na fila)</option>
              {vendedores.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nome}{v.papel === "coordenador" ? " (coord.)" : ""}{mostrarEquipe && nomeEquipe(v.equipe_id) ? ` — ${nomeEquipe(v.equipe_id)}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>Observações<textarea rows={2} maxLength={2000} value={d.observacoes} onChange={(e) => setD({ ...d, observacoes: e.target.value })} /></label>
        <small style={{ color: "var(--muted)" }}>
          {lider ? "O lead entra na etapa Novo." : "O lead entra na etapa Novo, já no seu nome."} Precisa de telefone ou e-mail.
        </small>
        {erro && <small style={{ color: "#b4232c" }} role="alert">{erro}</small>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancelar</button>
          <button className="btn" disabled={busy}>{busy ? "Salvando…" : "Cadastrar lead"}</button>
        </div>
      </form>
    </div>
  );
}

// Corrigir os dados do lead. O que for mudado aqui não volta ao valor da planilha na sincronização.
function EditarLead({ lead, onCancelar, salvar }: {
  lead: Lead; onCancelar: () => void; salvar: (dados: Record<string, string>) => Promise<string | null>;
}) {
  const [d, setD] = useState({
    nome: lead.nome ?? "", telefone: lead.telefone ?? "", email: lead.email ?? "", cidade: lead.cidade ?? "",
    valor: lead.valor_consorcio ?? (lead.valor_pretendido ? brl(Number(lead.valor_pretendido)) : ""),
    renda: lead.renda ?? "", conhece_consorcio: lead.conhece_consorcio ?? "", interesse: lead.interesse ?? "",
    observacoes: lead.observacoes ?? "",
  });
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const campo = (nome: keyof typeof d, rotulo: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>{rotulo}<input value={d[nome]} onChange={(e) => setD({ ...d, [nome]: e.target.value })} {...extra} /></label>
  );

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const msg = await salvar(d);
    setBusy(false);
    if (msg) setErro(msg);
  }

  return (
    <form className="editar-lead" onSubmit={enviar}>
      {campo("nome", "Nome", { required: true, maxLength: 120, autoFocus: true })}
      {campo("telefone", "Telefone (com DDD)", { inputMode: "tel", maxLength: 20 })}
      {campo("email", "E-mail", { type: "email", maxLength: 120 })}
      {campo("cidade", "Cidade", { maxLength: 120 })}
      {campo("valor", "Valor do consórcio", { maxLength: 60, placeholder: "Ex.: R$ 150.000" })}
      {campo("renda", "Renda mensal", { maxLength: 120 })}
      {campo("conhece_consorcio", "Conhece consórcio", { maxLength: 120 })}
      {campo("interesse", "Interesse", { maxLength: 120, placeholder: "Imóvel, carro, moto…" })}
      <label>Observações<textarea rows={3} maxLength={2000} value={d.observacoes} onChange={(e) => setD({ ...d, observacoes: e.target.value })} /></label>
      <small style={{ color: "var(--muted)" }}>O que você corrigir aqui não volta ao valor da planilha.</small>
      {erro && <small style={{ color: "#b4232c" }}>{erro}</small>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" className="btn secondary" onClick={onCancelar}>Cancelar</button>
        <button className="btn" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
      </div>
    </form>
  );
}

// Descartar (ou trocar o motivo): o motivo serve para ações futuras por tipo de insucesso.
function DescarteModal({ lead, onClose, enviar }: {
  lead: Lead; onClose: () => void; enviar: (corpo: Record<string, unknown>) => Promise<string | null>;
}) {
  const [motivo, setMotivo] = useState(lead.motivo_descarte ?? "");
  const [obs, setObs] = useState(lead.descarte_obs ?? "");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const jaDescartado = lead.status === "descarte";

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!motivo) return setErro("Escolha o motivo do descarte.");
    if (motivo === "outro" && !obs.trim()) return setErro("Conte qual foi o motivo.");
    setBusy(true);
    const msg = await enviar({ ...(jaDescartado ? {} : { status: "descarte" }), descarte: { motivo, obs } });
    setBusy(false);
    if (msg) setErro(msg);
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal largo" onClick={(e) => e.stopPropagation()} onSubmit={salvar}>
        <h3 style={{ margin: 0 }}>{jaDescartado ? "Motivo do descarte" : "Descartar lead"} — {lead.nome}</h3>
        <div className="motivos" role="radiogroup" aria-label="Motivo do descarte">
          {MOTIVOS_DESCARTE.map((m) => (
            <label key={m.id} className={`motivo ${motivo === m.id ? "on" : ""}`}>
              <input type="radio" name="motivo-descarte" checked={motivo === m.id} onChange={() => setMotivo(m.id)} />
              {m.label}
            </label>
          ))}
        </div>
        <label style={{ display: "grid", gap: 6 }}>
          <span className="det-label">{motivo === "outro" ? "Qual foi o motivo?" : "Observação (opcional)"}</span>
          <textarea rows={2} maxLength={MAX_OBS_DESCARTE} value={obs} onChange={(e) => setObs(e.target.value)} />
        </label>
        {erro && <small style={{ color: "#b4232c" }}>{erro}</small>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancelar</button>
          <button className="btn" disabled={busy}>{busy ? "Salvando…" : jaDescartado ? "Salvar" : "Descartar"}</button>
        </div>
      </form>
    </div>
  );
}

// Agendar (ou trocar o horário) e "não apareceu": com nova data remarca, sem data só registra a falta.
function ReuniaoModal({ lead, modo, onClose, enviar }: {
  lead: Lead; modo: "agendar" | "nao_compareceu"; onClose: () => void;
  enviar: (corpo: CorpoReuniao) => Promise<string | null>;
}) {
  // valor do campo datetime-local no horário do computador de quem está usando
  const paraCampo = (iso: string) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const pendenteFutura = lead.reuniao_status === "agendada" && !reuniaoPassou(lead);
  const [quando, setQuando] = useState(modo === "agendar" && pendenteFutura && lead.reuniao_em ? paraCampo(lead.reuniao_em) : "");
  const [remarcar, setRemarcar] = useState(true);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const precisaData = modo === "agendar" || remarcar;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (precisaData && !quando) return setErro("Escolha a data e o horário");
    setBusy(true);
    const em = precisaData ? new Date(quando).toISOString() : undefined;
    const msg = await enviar(modo === "agendar"
      ? { status: "reuniao", reuniao: { acao: "agendar", em } }
      : { reuniao: { acao: "nao_compareceu", em } });
    setBusy(false);
    if (msg) setErro(msg);
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={salvar}>
        <h3 style={{ margin: 0 }}>
          {modo === "agendar" ? (pendenteFutura ? "Alterar horário da reunião" : "Agendar reunião") : "Cliente não apareceu"} — {lead.nome}
        </h3>
        {modo === "nao_compareceu" && (
          <div className="seg" style={{ width: "fit-content" }}>
            <button type="button" className={remarcar ? "on" : ""} onClick={() => setRemarcar(true)}>📅 Remarcou</button>
            <button type="button" className={!remarcar ? "on" : ""} onClick={() => setRemarcar(false)}>Sem nova data</button>
          </div>
        )}
        {precisaData && (
          <label style={{ display: "grid", gap: 6 }}>
            <span className="det-label">{modo === "agendar" ? "Data e horário da reunião" : "Nova data e horário"}</span>
            <input type="datetime-local" value={quando} onChange={(e) => setQuando(e.target.value)} required autoFocus />
          </label>
        )}
        <small style={{ color: "var(--muted)" }}>
          {modo === "agendar"
            ? "Depois desse horário o card libera os botões “Reunião feita” e “Não apareceu / remarcou”."
            : remarcar ? "A falta fica registrada e a reunião volta para a agenda na nova data." : "A falta fica registrada; dá para remarcar depois pelo card."}
        </small>
        {erro && <small style={{ color: "#b4232c" }}>{erro}</small>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancelar</button>
          <button className="btn" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </form>
    </div>
  );
}
