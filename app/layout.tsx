import "./globals.css";
import Link from "next/link";
import { Inter } from "next/font/google";
import { getPerfil } from "@/lib/auth";
import { db } from "@/lib/supabase";
import Avatar from "./Avatar";
import MenuCelular, { type ItemMenu } from "./MenuCelular";
import { RegistrarApp } from "./Pwa";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata = {
  title: "OnionCRM",
  applicationName: "OnionCRM",
  appleWebApp: { capable: true, title: "OnionCRM", statusBarStyle: "default" as const },
};
// viewportFit "cover": o menu inferior do celular respeita a barra de gestos do aparelho
export const viewport = { themeColor: "#ffffff", viewportFit: "cover" as const };

// na tela o papel "vendedor" do banco aparece como Consultor
const NIVEL = { admin: "Administrador", coordenador: "Coordenador", vendedor: "Consultor" } as const;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const perfil = await getPerfil();
  const admin = perfil?.papel === "admin";
  const lider = admin || perfil?.papel === "coordenador";
  // pedidos de "esqueci minha senha" esperando o admin (aviso no link Equipes)
  const pedidosSenha = admin
    ? await db().from("pedidos_senha").select("id", { count: "exact", head: true }).is("resolvido_em", null).then((r) => r.count ?? 0)
    : 0;
  // Celular: menu inferior montado pelo perfil. O que é de computador (planilhas, usuários, IA, AvaPro) vai em "Mais".
  const menu: ItemMenu[] = [
    ...(lider ? [{ href: "/", rotulo: "Painel", icone: "painel" as const }] : []),
    { href: "/kanban", rotulo: "Leads", icone: "leads" },
    ...(admin
      ? [{ href: "/equipes", rotulo: "Equipes", icone: "equipes" as const, aviso: pedidosSenha }]
      : [{ href: "/meu-whatsapp", rotulo: "WhatsApp", icone: "whatsapp" as const }]),
    { href: "/perfil", rotulo: "Perfil", icone: "perfil" },
  ];
  const mais: ItemMenu[] = [
    ...(lider ? [{ href: "/placar", rotulo: "Placar", icone: "mais" as const }] : []),
    ...(admin
      ? [
          { href: "/whatsapp", rotulo: "WhatsApp e IA", icone: "mais" as const },
          { href: "/avapro", rotulo: "AvaPro", icone: "mais" as const },
          { href: "/usuarios", rotulo: "Usuários", icone: "mais" as const },
          { href: "/importar", rotulo: "Planilhas", icone: "mais" as const },
        ]
      : []),
  ];
  return (
    <html lang="pt-BR" className={inter.variable}>
      <head>
        {/* Google Tag Manager (código oficial do contêiner) */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-PLLT8CV5');`,
          }}
        />
      </head>
      <body className={perfil ? "logado" : undefined}>
        <noscript>
          <iframe
            src="https://www.googletagmanager.com/ns.html?id=GTM-PLLT8CV5"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        {perfil && (
          <nav className="nav">
            <span className="marca"><img src="/onioncrm.png" alt="OnionCRM" /></span>
            <div className="nav-links">
              {lider && <Link href="/">Dashboard</Link>}
              <Link href="/kanban">Kanban</Link>
              {/* o admin liga o dele em Meu perfil; a aba WhatsApp dele é a do chip */}
              {!admin && <Link href="/meu-whatsapp">Meu WhatsApp</Link>}
              {lider && <Link href="/placar">Placar</Link>}
              {admin && <Link href="/importar">Planilhas</Link>}
              {admin && (
                <Link href="/equipes">
                  Equipes{pedidosSenha > 0 && <span className="nav-aviso" title="Pedidos de nova senha">🔑 {pedidosSenha}</span>}
                </Link>
              )}
              {admin && <Link href="/usuarios">Usuários</Link>}
              {admin && <Link href="/whatsapp">WhatsApp</Link>}
              {admin && <Link href="/avapro">AvaPro</Link>}
            </div>
            <Link href="/perfil" className="eu" title="Meu perfil">
              <span className="eu-nome">
                {perfil.nome}
                <small>{NIVEL[perfil.papel]}</small>
              </span>
              <Avatar nome={perfil.nome} foto={perfil.foto_url} tamanho={34} />
            </Link>
            <form action="/api/logout" method="post">
              <button className="btn secondary">Sair</button>
            </form>
          </nav>
        )}
        <main>{children}</main>
        {perfil && <MenuCelular itens={menu} mais={mais} />}
        <RegistrarApp />
      </body>
    </html>
  );
}
