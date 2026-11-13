"use client";
import { useCallback, useEffect, useRef, useState } from "react";

// Aviso dos leads do AvaPro no Kanban. O botão "Qualificar" não aparece na notificação do AvaPro, então quem
// decide é uma pessoa: o lead novo toca um som, vira notificação do Windows e fica aqui até alguém marcar
// "Qualificado" ou "Perdido". Procura de 20 em 20 s mesmo com a aba escondida, que é quando o aviso mais importa.

type LeadAvapro = { id: string; nome: string; produto: string | null; acesso: string; recebido_em: string; prazo: string };

const PROCURA_MS = 20000;
const GUARDADOS = "avapro-avisados"; // ids já avisados neste navegador: recarregar a página não toca de novo

const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});

function lerAvisados(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(GUARDADOS) ?? "[]")); } catch { return new Set(); }
}
function guardarAvisados(ids: Set<string>) {
  try { localStorage.setItem(GUARDADOS, JSON.stringify([...ids].slice(-200))); } catch {}
}

// "Plim-plom" gerado na hora, sem arquivo de som. O navegador só toca depois de um clique na página.
function tocar() {
  try {
    const ctx = new AudioContext();
    [[880, 0], [660, 0.18], [880, 0.5], [660, 0.68]].forEach(([freq, em]) => {
      const osc = ctx.createOscillator(), vol = ctx.createGain();
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(0.0001, ctx.currentTime + em);
      vol.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + em + 0.02);
      vol.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + em + 0.3);
      osc.connect(vol).connect(ctx.destination);
      osc.start(ctx.currentTime + em);
      osc.stop(ctx.currentTime + em + 0.32);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {}
}

function notificar(l: LeadAvapro) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const n = new Notification("🔔 Lead novo no AvaPro", {
      body: `${l.nome}${l.produto ? ` · ${l.produto}` : ""}\n${l.acesso} · prazo ${fmt(l.prazo)}`,
      tag: `avapro-${l.id}`, icon: "/onioncrm.png", requireInteraction: true,
    });
    n.onclick = () => { window.focus(); n.close(); };
  } catch {}
}

export function AlertasAvapro() {
  const [leads, setLeads] = useState<LeadAvapro[]>([]);
  const [sqlFaltando, setSqlFaltando] = useState(false);
  const [permissao, setPermissao] = useState<string>("granted");
  const [salvando, setSalvando] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const avisados = useRef<Set<string> | null>(null);

  const procurar = useCallback(async () => {
    const r = await fetch("/api/avapro/decisao", { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (!r?.leads) return;
    const lista: LeadAvapro[] = r.leads;
    setLeads(lista);
    setSqlFaltando(!!r.sqlFaltando);
    avisados.current ??= lerAvisados();
    const novos = lista.filter((l) => !avisados.current!.has(l.id));
    if (!novos.length) return;
    tocar();
    novos.forEach(notificar);
    novos.forEach((l) => avisados.current!.add(l.id));
    guardarAvisados(avisados.current);
  }, []);

  useEffect(() => {
    setPermissao(typeof Notification === "undefined" ? "indisponivel" : Notification.permission);
    procurar();
    const t = setInterval(procurar, PROCURA_MS);
    return () => clearInterval(t);
  }, [procurar]);

  async function pedirPermissao() {
    const p = await Notification.requestPermission().catch(() => "denied");
    setPermissao(p);
    if (p === "granted") tocar(); // mostra como vai soar
  }

  async function decidir(l: LeadAvapro, decisao: "qualificado" | "perdido") {
    setSalvando(l.id);
    setErro("");
    const r = await fetch("/api/avapro/decisao", { method: "POST", body: JSON.stringify({ id: l.id, decisao }) });
    const j = await r.json().catch(() => ({})) as { error?: string };
    setSalvando(null);
    if (!r.ok) setErro(j.error ?? "Não foi possível salvar.");
    if (r.ok || r.status === 409) setLeads((ls) => ls.filter((x) => x.id !== l.id));
  }

  if (sqlFaltando) return <div style={{ marginBottom: 12 }}><span className="pill-aviso">⚠ Rode o SQL 025_avapro_decisao.sql no Supabase para ativar o aviso dos leads do AvaPro</span></div>;
  if (!leads.length) return null;
  const agora = Date.now();

  return (
    <div className="avapro-alertas">
      <div className="avapro-alertas-tit">
        <b>🔔 Leads do AvaPro</b>
        <span>{leads.length} esperando decisão</span>
        {permissao === "default" && (
          <button className="btn secondary" onClick={pedirPermissao}>Ativar notificação do Windows</button>
        )}
        {permissao === "denied" && <small>Notificação bloqueada: libere no cadeado ao lado do endereço do site.</small>}
        {erro && <small className="erro">{erro}</small>}
      </div>
      <div className="avapro-alertas-lista">
        {leads.map((l) => {
          const vencido = new Date(l.prazo).getTime() < agora;
          return (
            <div key={l.id} className="avapro-alerta">
              <b>{l.nome}{l.produto ? ` · ${l.produto}` : ""}</b>
              <small>{l.acesso} · chegou {fmt(l.recebido_em)} · <span className={vencido ? "vencido" : ""}>{vencido ? "prazo venceu" : "prazo"} {fmt(l.prazo)}</span></small>
              <div className="avapro-alerta-acoes">
                <button className="ok" disabled={salvando === l.id} onClick={() => decidir(l, "qualificado")}>✓ Qualificado</button>
                <button className="nao" disabled={salvando === l.id} onClick={() => decidir(l, "perdido")}>✕ Perdido</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
