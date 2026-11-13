// Telas de entrada (login e "esqueci minha senha").
// Cada empresa tem a sua publicação, com a logo dela em NEXT_PUBLIC_EMPRESA_LOGO (ex.: /empresas/ademicon.png).
// Com a logo configurada a tela fica em duas partes: o formulário com a logo da empresa e, ao lado, o painel
// da OnionCRM. Sem ela, a tela continua como sempre foi: o cartão no meio com a logo da OnionCRM.
const NOME = process.env.NEXT_PUBLIC_EMPRESA_NOME ?? "";
const LOGO = process.env.NEXT_PUBLIC_EMPRESA_LOGO ?? "";

export function LogoEntrada() {
  return LOGO
    ? <img src={LOGO} alt={NOME || "Logo da empresa"} className="logo-entrada logo-empresa" />
    : <img src="/onioncrm.png" alt="OnionCRM" className="logo-entrada" />;
}

export default function Entrada({ children }: { children: React.ReactNode }) {
  if (!LOGO) return <>{children}</>;
  return (
    <div className="entrada">
      <div className="entrada-form">
        {children}
        {/* no celular o painel ao lado some: a OnionCRM aparece aqui embaixo */}
        <img src="/onioncrm.png" alt="OnionCRM" className="entrada-rodape" />
      </div>
      <aside className="entrada-onion">
        <img src="/onioncrm.png" alt="OnionCRM" />
      </aside>
    </div>
  );
}
