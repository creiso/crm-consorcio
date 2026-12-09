"use client";
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { LEADS_PELO_WHATSAPP } from "@/lib/pausas";

// O consultor liga o próprio WhatsApp ao CRM: a IA passa a falar com os leads dele por esse número.
type Situacao = {
  sqlFaltando?: boolean; conectorNoAr?: boolean;
  situacao?: "desligado" | "aguardando" | "qr" | "conectado" | "fora";
  qr?: string | null; numero?: string | null; aviso?: string | null;
  iaPara?: "leads" | "todos" | null; // null: o admin ainda não rodou o SQL 024
};

const AVISO_TODOS = "A IA vai responder qualquer pessoa que chamar o seu WhatsApp e ainda não for lead, inclusive amigos e família. "
  + "Cada uma vira um lead seu no Kanban, e as mensagens dela ficam guardadas no CRM e são lidas pela IA.\n\n"
  + "Quem você mesmo chamar pelo celular continua com você: a IA não entra nessa conversa.\n\n"
  + "Ligar a IA para todos os contatos?";

const AVISO_CONECTAR = "O CRM usa uma conexão não oficial do WhatsApp, como o WhatsApp Web. Existe risco de o WhatsApp bloquear o número, "
  + "principalmente se ele mandar muitas mensagens para quem não tem o seu contato salvo.\n\n"
  + "Só as conversas com os seus leads entram no CRM. As outras conversas do seu celular não são guardadas e a IA não responde nelas.\n\n"
  + "Conectar mesmo assim?";

const telefoneLegivel = (n?: string | null) => {
  const m = (n ?? "").match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : n ?? "";
};

// semTitulo: na aba Meu WhatsApp o título já está na página
export default function MeuWhatsapp({ semTitulo = false }: { semTitulo?: boolean }) {
  const [s, setS] = useState<Situacao | null>(null);
  const [imagemQr, setImagemQr] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");

  const load = useCallback(async () => {
    const r = await fetch("/api/whatsapp/meu", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (r) setS(r);
  }, []);

  // rápido enquanto espera o QR code e a leitura pelo celular; devagar no resto
  const rapido = s?.situacao === "aguardando" || s?.situacao === "qr";
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, rapido ? 2500 : 15000);
    return () => clearInterval(t);
  }, [load, rapido]);

  useEffect(() => {
    if (!s?.qr) return setImagemQr(null);
    QRCode.toDataURL(s.qr, { width: 260, margin: 2 }).then(setImagemQr).catch(() => setImagemQr(null));
  }, [s?.qr]);

  async function pedir(acao: "conectar" | "desligar") {
    if (acao === "conectar" && !window.confirm(AVISO_CONECTAR)) return;
    if (acao === "desligar" && !window.confirm("Desligar o seu WhatsApp do CRM? A IA para de falar com os seus leads por ele.")) return;
    setOcupado(true);
    setErro("");
    const r = await fetch("/api/whatsapp/meu", { method: "POST", body: JSON.stringify({ acao }) });
    setOcupado(false);
    if (!r.ok) setErro(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível concluir.");
    load();
  }

  async function escolher(valor: "leads" | "todos") {
    if (valor === s?.iaPara) return;
    if (valor === "todos" && !window.confirm(AVISO_TODOS)) return;
    setOcupado(true);
    setErro("");
    const r = await fetch("/api/whatsapp/meu", { method: "POST", body: JSON.stringify({ acao: "ia_para", valor }) });
    setOcupado(false);
    if (!r.ok) setErro(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Não foi possível salvar.");
    load();
  }

  if (!s) return semTitulo ? <small style={{ color: "var(--muted)" }}>Carregando…</small> : null;
  if (s.sqlFaltando) return semTitulo ? <small style={{ color: "var(--muted)" }}>O admin ainda precisa ativar esta opção (SQL 022).</small> : null;
  const paraTodos = s.iaPara === "todos";
  return (
    <section className="meu-wa">
      {!semTitulo && <div className="det-label">Meu WhatsApp no CRM</div>}
      {s.situacao === "desligado" && (
        <>
          <p>Conecte o seu WhatsApp para a IA mandar a primeira mensagem e responder os seus leads pelo seu número. Só as conversas com os seus leads entram no CRM.</p>
          <div><button className="btn" disabled={ocupado} onClick={() => pedir("conectar")}>Conectar meu WhatsApp</button></div>
        </>
      )}
      {s.situacao === "aguardando" && (
        <p>⏳ Gerando o QR code…{!s.conectorNoAr && " O conector do escritório está desligado: o código aparece quando ele voltar."}</p>
      )}
      {s.situacao === "qr" && (
        <>
          <p>No seu celular, abra o WhatsApp, toque em <b>Aparelhos conectados</b> e depois em <b>Conectar um aparelho</b>. Aponte a câmera para o código:</p>
          {imagemQr && <img src={imagemQr} alt="QR code para conectar o seu WhatsApp" width={260} height={260} className="wa-qr" />}
          <small>O código troca sozinho a cada poucos segundos. Se sumir, clique em Conectar de novo.</small>
        </>
      )}
      {s.situacao === "conectado" && (
        <p className="wa-estado ok">✓ Conectado{s.numero ? `: ${telefoneLegivel(s.numero)}` : ""}.
          {paraTodos ? " A IA responde os seus leads e quem chamar você por este número." : " A IA fala com os seus leads por este número."}</p>
      )}
      {s.situacao === "fora" && (
        <>
          <p className="wa-estado aviso">⚠ O seu WhatsApp está ligado ao CRM, mas sem conexão agora{s.numero ? ` (${telefoneLegivel(s.numero)})` : ""}.
            {!s.conectorNoAr ? " O conector do escritório está desligado." : " Confira se o celular tem internet, ou conecte de novo."}</p>
          <div><button className="btn secondary" disabled={ocupado} onClick={() => pedir("conectar")}>Conectar de novo</button></div>
        </>
      )}
      {LEADS_PELO_WHATSAPP && s.iaPara && s.situacao !== "desligado" && (
        <fieldset className="wa-ia-para" disabled={ocupado}>
          <legend>Com quem a IA fala neste número</legend>
          <label className={`wa-opcao ${!paraTodos ? "on" : ""}`}>
            <input type="radio" name="ia-para" checked={!paraTodos} onChange={() => escolher("leads")} />
            <span><b>IA só para os meus leads do OnionCRM</b>
              <small>As outras conversas do seu celular não entram no CRM.</small></span>
          </label>
          <label className={`wa-opcao ${paraTodos ? "on" : ""}`}>
            <input type="radio" name="ia-para" checked={paraTodos} onChange={() => escolher("todos")} />
            <span><b>IA para todos os contatos</b>
              <small>Quem chamar você e ainda não for lead vira seu lead no Kanban e recebe a resposta da IA. Quem você chamar pelo celular continua com você.</small></span>
          </label>
        </fieldset>
      )}
      {s.aviso && <small className="wa-erro">{s.aviso}</small>}
      {erro && <small className="wa-erro">{erro}</small>}
      {s.situacao && s.situacao !== "desligado" && (
        <div><button className="btn secondary" disabled={ocupado} onClick={() => pedir("desligar")}>Desligar meu WhatsApp do CRM</button></div>
      )}
    </section>
  );
}
