"use client";
import { useEffect, useState } from "react";

// App de celular (PWA): registra o service worker e oferece "Instalar" em Meu perfil.

type PedidoDeInstalacao = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
declare global { interface Window { __instalarOnion?: PedidoDeInstalacao | null } }
const AVISO = "onion-instalar";

// Fica no layout: o navegador avisa uma vez só que o app pode ser instalado, então guarda o aviso
// para o botão de Meu perfil usar depois.
export function RegistrarApp() {
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const guardar = (e: Event) => {
      e.preventDefault();
      window.__instalarOnion = e as PedidoDeInstalacao;
      window.dispatchEvent(new Event(AVISO));
    };
    const instalou = () => { window.__instalarOnion = null; window.dispatchEvent(new Event(AVISO)); };
    window.addEventListener("beforeinstallprompt", guardar);
    window.addEventListener("appinstalled", instalou);
    return () => { window.removeEventListener("beforeinstallprompt", guardar); window.removeEventListener("appinstalled", instalou); };
  }, []);
  return null;
}

// Cartão "Instalar no celular": botão no Android/Chrome; passo a passo no iPhone (lá não existe botão).
export function InstalarApp() {
  const [pode, setPode] = useState(false);
  const [iphone, setIphone] = useState(false);
  const [instalado, setInstalado] = useState(true); // até saber, não mostra nada

  useEffect(() => {
    const noApp = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    setInstalado(noApp);
    setIphone(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const ver = () => setPode(!!window.__instalarOnion);
    ver();
    window.addEventListener(AVISO, ver);
    return () => window.removeEventListener(AVISO, ver);
  }, []);

  if (instalado || (!pode && !iphone)) return null;

  async function instalar() {
    const pedido = window.__instalarOnion;
    if (!pedido) return;
    await pedido.prompt();
    const { outcome } = await pedido.userChoice;
    if (outcome === "accepted") { window.__instalarOnion = null; setPode(false); setInstalado(true); }
  }

  return (
    <section className="instalar-app">
      <div className="det-label">App no celular</div>
      {pode ? (
        <>
          <p>Instale o OnionCRM na tela inicial para abrir como um app, sem a barra do navegador.</p>
          <button type="button" className="btn" onClick={instalar}>📲 Instalar o app</button>
        </>
      ) : (
        <>
          <p>Para instalar no iPhone, abra este endereço no <b>Safari</b> e:</p>
          <ol className="wa-passos">
            <li>Toque em <b>Compartilhar</b> (o quadrado com a seta para cima).</li>
            <li>Escolha <b>Adicionar à Tela de Início</b>.</li>
            <li>Toque em <b>Adicionar</b>.</li>
          </ol>
        </>
      )}
    </section>
  );
}
