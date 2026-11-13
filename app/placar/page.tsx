import Link from "next/link";
import { exigirPerfil } from "@/lib/auth";
import { PLACAR_PAUSADO } from "@/lib/pausas";
import Placar from "./Placar";
import "./placar.css";

export default async function Page({ searchParams }: { searchParams: { equipe?: string } }) {
  await exigirPerfil("lider");
  if (PLACAR_PAUSADO)
    return (
      <div className="card" style={{ maxWidth: 460, margin: "60px auto", display: "grid", gap: 10, textAlign: "center" }}>
        <h1 style={{ margin: 0 }}>Placar pausado</h1>
        <p style={{ margin: 0, color: "var(--muted)" }}>
          O placar da TV está desligado por enquanto. As vendas e o ranking continuam no Dashboard.
        </p>
        <Link className="btn secondary" href="/" style={{ textDecoration: "none" }}>Abrir o Dashboard</Link>
      </div>
    );
  return <Placar equipeInicial={searchParams.equipe ?? ""} />;
}
