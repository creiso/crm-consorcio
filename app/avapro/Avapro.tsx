"use client";
import { useCallback, useEffect, useState } from "react";

type Situacao = { tipo: "ok" | "aviso" | "off"; texto: string };
type Robo = { id: string; nome: string; conta: string | null; vendedor_id: string | null; versao: string | null; situacao: Situacao };
type Lead = {
  id: string; robo_id: string; nome: string; produto: string | null; recebido_em: string; estado: string;
  detalhe: string | null; telefone: string | null; lead_id: string | null; decisao?: "qualificado" | "perdido" | null;
};
type Captura = { id: string; robo_id: string; momento: string; resumo: string | null; criado_em: string };
type Dados = {
  sqlFaltando?: boolean; segredo?: boolean; prazoHoras?: number;
  config?: { clicar: boolean; intervalo_min: number; avisar: string[]; primeiro_contato: boolean; primeira_mensagem: string };
  robos?: Robo[]; leads?: Lead[]; capturas?: Captura[]; vendedores?: { id: string; nome: string }[];
};

const ATUALIZA_MS = 10000;
const ICONE = { ok: "✓", aviso: "⚠", off: "✕" } as const;
const ESTADO: Record<string, string> = {
  recebido: "⏳ Chegou, ainda sem qualificar",
  aguardando: "👤 Esperando alguém qualificar (clique automático desligado)",
  sem_botao: "⚠ Sem botão Qualificar na notificação",
  falhou: "✕ O robô não conseguiu qualificar",
  clicado: "⚠ O robô clicou, falta confirmar no AvaPro",
  qualificado: "✓ Qualificado",
};
const MOMENTO: Record<string, string> = { notificacao: "Notificação aberta", depois_do_clique: "Depois do clique", card: "Card no Pipeline" };
const MODELO_PRIMEIRA = `Oi, [nome]! Aqui é [seu nome], da [empresa], representante da Ademicon. Recebemos seu interesse em consórcio e quero te ajudar. Você está buscando para imóvel, carro, moto ou serviços?

Se preferir não receber mensagens, é só me avisar.`;
const AVISO_PRIMEIRA = "A partir de agora, cada lead que chegar pelo AvaPro recebe esta mensagem sozinho, pelo número do chip, assim que o robô entregar o lead ao CRM.\n\n"
  + "Mandar a primeira mensagem de forma automática é o uso que mais arrisca bloqueio do número. Ligar mesmo assim?";
const hora = (iso: string | number) => new Date(iso).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});

// Robô do AvaPro: como cada acesso está, como ele trabalha, os leads que chegaram e como a tela do site estava.
export default function Avapro() {
  const [s, setS] = useState<Dados | null>(null);
  const [clicar, setClicar] = useState(true);
  const [intervalo, setIntervalo] = useState("3");
  const [avisar, setAvisar] = useState("");
  const [primeiroContato, setPrimeiroContato] = useState(false);
  const [primeira, setPrimeira] = useState("");
  const [carregado, setCarregado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [copiada, setCopiada] = useState("");

  const load = useCallback(async () => {
    const r = await fetch("/api/avapro", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null) as Dados | null;
    if (r) setS(r);
    return r;
  }, []);

  useEffect(() => {
    load().then((r) => {
      if (!r?.config) return;
      setClicar(r.config.clicar);
      setIntervalo(String(r.config.intervalo_min));
      setAvisar(r.config.avisar.join(", "));
      setPrimeiroContato(r.config.primeiro_contato);
      // em branco e ligado = escolheu usar a mensagem da tela WhatsApp; desligado, o modelo serve de ponto de partida
      setPrimeira(r.config.primeira_mensagem || (r.config.primeiro_contato ? "" : MODELO_PRIMEIRA));
      setCarregado(true);
    });
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, ATUALIZA_MS);
    return () => clearInterval(t);
  }, [load]);

  async function enviar(corpo: object) {
    const r = await fetch("/api/avapro", { method: "POST", body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({})) as { error?: string; avisar?: string[] };
    return { ok: r.ok, ...j };
  }

  async function salvar() {
    if (primeiroContato && !s?.config?.primeiro_contato && !window.confirm(AVISO_PRIMEIRA)) return;
    setSalvando(true);
    setAviso(null);
    const r = await enviar({
      acao: "config", clicar, intervalo_min: Number(intervalo), avisar, primeiro_contato: primeiroContato,
      // o modelo com [colchetes] não é texto de verdade: desligado, não vale a pena guardar
      primeira_mensagem: primeira === MODELO_PRIMEIRA && !primeiroContato ? "" : primeira,
    });
    setSalvando(false);
    if (!r.ok) return setAviso({ ok: false, texto: r.error ?? "Não foi possível salvar." });
    setAvisar((r.avisar ?? []).join(", "));
    setAviso({ ok: true, texto: "Salvo. Os robôs pegam a mudança em até um minuto." });
    load();
  }

  async function consultor(id: string, vendedor_id: string) {
    await enviar({ acao: "consultor", id, vendedor_id });
    load();
  }

  async function remover(r: Robo) {
    if (!window.confirm(`Tirar "${r.nome || r.conta || "este robô"}" da lista?\n\nSe a extensão continuar instalada e ligada, ele aparece de novo sozinho.`)) return;
    await enviar({ acao: "remover", id: r.id });
    load();
  }

  async function copiar(c: Captura) {
    const j = await fetch(`/api/avapro?captura=${encodeURIComponent(c.id)}`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!j) return;
    await navigator.clipboard.writeText(JSON.stringify(j, null, 1)).catch(() => null);
    setCopiada(c.id);
  }

  if (!s) return null;
  if (s.sqlFaltando) return <div className="card vazio">Rode o SQL 020_avapro.sql no Supabase para ativar esta tela.</div>;
  if (!carregado) return null;

  const nomeDoRobo = (id: string) => {
    const r = s.robos?.find((x) => x.id === id);
    return r ? r.nome || r.conta || "robô sem nome" : "robô removido";
  };

  return (
    <>
      <div className="dash-topo">
        <div>
          <h1>AvaPro</h1>
          <p>Robô que vigia os leads da Ademicon, clica em Qualificar dentro do prazo e entrega o lead para a IA do WhatsApp.</p>
        </div>
      </div>

      <div className="grid2">
        <div className="card" style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <h3 style={{ margin: 0 }}>Como o robô trabalha</h3>
          {!s.segredo && <div className="wa-estado off">✕ Falta cadastrar o segredo do robô (AVAPRO_ROBO_SECRET) na Vercel. Sem ele a extensão não consegue falar com o CRM.</div>}
          {!s.config?.avisar.length && <div className="wa-estado aviso">⚠ Cadastre pelo menos um WhatsApp para receber os avisos.</div>}

          <label className="wa-opcao">
            <input type="checkbox" checked={clicar} onChange={(e) => setClicar(e.target.checked)} />
            <span>
              <b>Clicar em Qualificar sozinho</b>
              <small>Desligado, o robô só avisa que o lead chegou e uma pessoa qualifica pelo AvaPro. Depois de {s.prazoHoras} horas o botão some.</small>
            </span>
          </label>

          <label className="wa-campo">
            Avisar no WhatsApp
            <input placeholder="42 99906-0600, 42 98888-7777" value={avisar} onChange={(e) => setAvisar(e.target.value)} />
            <small>Estes números recebem, pelo chip do CRM: lead novo, se o robô qualificou e se algum robô parou (login caiu, Chrome fechado). A IA não responde nesses números.</small>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            Olhar as notificações a cada
            <input type="number" min={2} max={30} style={{ width: 70 }} value={intervalo} onChange={(e) => setIntervalo(e.target.value)} />
            minutos
          </label>

          <div className="wa-campo">
            Primeira mensagem da IA
            <label className="wa-opcao" style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={primeiroContato} onChange={(e) => setPrimeiroContato(e.target.checked)} />
              <span>
                <b>Iniciar a conversa com o lead do AvaPro</b>
                <small>Vale das 8h às 22h; quem chegar fora desse horário recebe a partir das 8h. Segue o modo e os limites da IA na tela WhatsApp: com a IA desligada nada sai, e em &quot;Só números de teste&quot; só esses números recebem. Quando o lead responde, a IA continua e passa para o consultor.</small>
              </span>
            </label>
            <textarea rows={5} maxLength={1000} value={primeira} onChange={(e) => setPrimeira(e.target.value)} />
            <small>Troque o que está entre colchetes; só [nome] fica, e vira o primeiro nome do lead. Deixe em branco para usar a mesma primeira mensagem da tela WhatsApp.</small>
          </div>

          {aviso && <small style={{ color: aviso.ok ? "#006300" : "#b4232c" }}>{aviso.texto}</small>}
          <div><button className="btn" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button></div>
        </div>

        <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
          <div className="card" style={{ display: "grid", gap: 4 }}>
            <h3 style={{ margin: "0 0 4px" }}>Robôs</h3>
            {!s.robos?.length && (
              <span style={{ color: "var(--muted)", fontSize: 13 }}>
                Nenhum robô ligado ainda. Instale a extensão da pasta <b>avapro-robo</b> em um perfil do Chrome para cada acesso; o passo a passo está no LEIA-ME dessa pasta.
              </span>
            )}
            {s.robos?.map((r) => (
              <div key={r.id} className="wa-conversa" style={{ alignItems: "flex-start" }}>
                <span style={{ display: "grid", gap: 6, minWidth: 0 }}>
                  <b>{r.nome || r.conta || "Robô sem nome"}</b>
                  <small>{r.conta ? `Logado no AvaPro como ${r.conta}` : "Conta do AvaPro ainda não identificada"}{r.versao ? ` · versão ${r.versao}` : ""}</small>
                  <div className={`wa-estado ${r.situacao.tipo}`}>{ICONE[r.situacao.tipo]} {r.situacao.texto}</div>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    Leads deste acesso vão para
                    <select style={{ width: "auto" }} value={r.vendedor_id ?? ""} onChange={(e) => consultor(r.id, e.target.value)}>
                      <option value="">a roleta</option>
                      {s.vendedores?.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
                    </select>
                  </label>
                </span>
                <button className="btn secondary" onClick={() => remover(r)}>Remover</button>
              </div>
            ))}
          </div>

          <div className="card" style={{ display: "grid", gap: 4 }}>
            <h3 style={{ margin: "0 0 4px" }}>Leads que chegaram</h3>
            {!s.leads?.length && <span style={{ color: "var(--muted)", fontSize: 13 }}>Nenhum lead desde que o robô foi ligado.</span>}
            {s.leads?.map((l) => (
              <div key={l.id} className="wa-conversa">
                <span>
                  <b>{l.nome}{l.produto ? ` · ${l.produto}` : ""}</b>
                  <small>
                    {nomeDoRobo(l.robo_id)} · chegou {hora(l.recebido_em)} · prazo {hora(new Date(l.recebido_em).getTime() + (s.prazoHoras ?? 4) * 3_600_000)}
                  </small>
                  <small>
                    {ESTADO[l.estado] ?? l.estado}{l.detalhe ? ` · ${l.detalhe}` : ""}
                    {l.lead_id ? " · 🤖 entregue ao Kanban" : l.estado === "qualificado" ? " · ainda sem telefone para entregar ao Kanban" : ""}
                  </small>
                  <small>{l.decisao === "qualificado" ? "✅ Marcado como qualificado" : l.decisao === "perdido" ? "✕ Marcado como perdido" : "⏳ Esperando alguém marcar no Kanban"}</small>
                </span>
              </div>
            ))}
          </div>

          <div className="card" style={{ display: "grid", gap: 4 }}>
            <h3 style={{ margin: "0 0 4px" }}>Como a tela do AvaPro estava</h3>
            <small style={{ color: "var(--muted)" }}>O robô guarda a estrutura da tela, sem nome, números nem e-mail, cada vez que abre uma notificação de lead. Serve para ajustar o robô quando o site muda: copie e mande para quem cuida do sistema.</small>
            {!s.capturas?.length && <span style={{ color: "var(--muted)", fontSize: 13 }}>Nenhuma captura ainda.</span>}
            {s.capturas?.map((c) => (
              <div key={c.id} className="wa-conversa">
                <span>
                  <b>{MOMENTO[c.momento] ?? c.momento}</b>
                  <small>{nomeDoRobo(c.robo_id)} · {hora(c.criado_em)}{c.resumo ? ` · ${c.resumo}` : ""}</small>
                </span>
                <button className="btn secondary" onClick={() => copiar(c)}>{copiada === c.id ? "Copiado ✓" : "Copiar"}</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
