import type { MetadataRoute } from "next";

// Faz o site instalar como app no celular (tela inicial, sem a barra do navegador).
// O consultor que abre em "/" é mandado para os leads dele; o líder cai no Dashboard.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OnionCRM",
    short_name: "OnionCRM",
    description: "CRM de consórcio: leads, follow-up e vendas.",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icones/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icones/icone-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
