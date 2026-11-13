"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Menu inferior do celular (só aparece em tela estreita). Os itens vêm do layout, montados pelo perfil:
// consultor vê Leads, WhatsApp e Perfil; líder ganha o Painel; o resto do admin fica em "Mais".

export type ItemMenu = { href: string; rotulo: string; icone: Icone; aviso?: number };
type Icone = "painel" | "leads" | "whatsapp" | "equipes" | "perfil" | "mais";

const DESENHO: Record<Icone, React.ReactNode> = {
  painel: <><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></>,
  leads: <><path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></>,
  whatsapp: <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-5.1A8.5 8.5 0 1 1 21 11.5Z" />,
  equipes: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4" /><path d="M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /></>,
  perfil: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  mais: <><circle cx="5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="19" cy="12" r="1.4" /></>,
};
const Desenho = ({ nome }: { nome: Icone }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {DESENHO[nome]}
  </svg>
);

export default function MenuCelular({ itens, mais }: { itens: ItemMenu[]; mais: ItemMenu[] }) {
  const caminho = usePathname();
  const [aberto, setAberto] = useState(false);
  const ativo = (href: string) => (href === "/" ? caminho === "/" : caminho.startsWith(href));
  const noMais = mais.some((m) => ativo(m.href));

  useEffect(() => setAberto(false), [caminho]);

  return (
    <>
      {aberto && (
        <div className="menu-mais-bg" onClick={() => setAberto(false)}>
          <div className="menu-mais" role="dialog" aria-label="Mais telas" onClick={(e) => e.stopPropagation()}>
            {mais.map((m) => (
              <Link key={m.href} href={m.href} className={ativo(m.href) ? "on" : ""}>{m.rotulo}</Link>
            ))}
            <small>Estas telas foram feitas para o computador; no celular podem ficar apertadas.</small>
          </div>
        </div>
      )}
      <nav className="menu-cel" aria-label="Menu do app">
        {itens.map((i) => (
          <Link key={i.href} href={i.href} className={ativo(i.href) ? "on" : ""} aria-current={ativo(i.href) ? "page" : undefined}>
            <span className="menu-cel-ico">
              <Desenho nome={i.icone} />
              {!!i.aviso && <b>{i.aviso}</b>}
            </span>
            {i.rotulo}
          </Link>
        ))}
        {mais.length > 0 && (
          <button type="button" className={aberto || noMais ? "on" : ""} aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
            <span className="menu-cel-ico"><Desenho nome="mais" /></span>
            Mais
          </button>
        )}
      </nav>
    </>
  );
}
