"use client";
import { useState } from "react";
import type { LinhaOrigem } from "@/lib/painel";

// Pizza "De onde vêm os leads": cada origem tem sempre a mesma cor (não muda com a posição no ranking),
// e a lista ao lado repete nome, quantidade e percentual, para ninguém depender só da cor.
const COR: Record<string, string> = {
  ig: "#e87ba4", fb: "#2a78d6", wa: "#008300", avapro: "#eda100", manual: "#475569", outros: "#b6bcc6",
};
const R = 80, FURO = 50, C = 90; // raio de fora, raio do furo e centro do desenho (180 x 180)

const ponto = (raio: number, fracao: number) => {
  const a = fracao * 2 * Math.PI - Math.PI / 2; // começa no topo e gira no sentido do relógio
  return `${(C + raio * Math.cos(a)).toFixed(2)} ${(C + raio * Math.sin(a)).toFixed(2)}`;
};
function fatia(de: number, ate: number) {
  if (ate - de >= 0.9999) ate = de + 0.9999; // fatia de 100%: um arco não fecha em cima de si mesmo
  const grande = ate - de > 0.5 ? 1 : 0;
  return `M ${ponto(R, de)} A ${R} ${R} 0 ${grande} 1 ${ponto(R, ate)} L ${ponto(FURO, ate)} A ${FURO} ${FURO} 0 ${grande} 0 ${ponto(FURO, de)} Z`;
}
const pct = (qtd: number, total: number) => (total ? (qtd / total) * 100 : 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export default function OrigemLeads({ linhas }: { linhas: LinhaOrigem[] }) {
  const [foco, setFoco] = useState<string | null>(null);
  const total = linhas.reduce((s, l) => s + l.qtd, 0);
  const comLeads = linhas.filter((l) => l.qtd > 0);
  if (!total) return <div className="vazio">Nenhum lead recebido no período.</div>;

  let acumulado = 0;
  const fatias = comLeads.map((l) => {
    const de = acumulado / total;
    acumulado += l.qtd;
    return { ...l, d: fatia(de, acumulado / total) };
  });
  const emFoco = comLeads.find((l) => l.id === foco) ?? null;

  return (
    <figure className="pizza" onPointerLeave={() => setFoco(null)}>
      <svg viewBox="0 0 180 180" role="img" aria-label={`Origem dos leads: ${comLeads.map((l) => `${l.label} ${pct(l.qtd, total)}%`).join(", ")}`}>
        {fatias.map((f) => (
          <path key={f.id} d={f.d} fill={COR[f.id] ?? COR.outros} stroke="var(--surface)" strokeWidth="2" strokeLinejoin="round"
            opacity={foco && foco !== f.id ? 0.35 : 1} onPointerEnter={() => setFoco(f.id)} onPointerDown={() => setFoco(f.id)}>
            <title>{`${f.label}: ${f.qtd} (${pct(f.qtd, total)}%)`}</title>
          </path>
        ))}
        <text x={C} y={C - 2} textAnchor="middle" className="pizza-num">{emFoco ? `${pct(emFoco.qtd, total)}%` : total}</text>
        <text x={C} y={C + 15} textAnchor="middle" className="pizza-rot">{emFoco ? emFoco.label : total === 1 ? "lead" : "leads"}</text>
      </svg>
      <ul className="pizza-lista">
        {comLeads.map((l) => (
          <li key={l.id} className={foco && foco !== l.id ? "apagado" : ""} onPointerEnter={() => setFoco(l.id)} onPointerDown={() => setFoco(l.id)}>
            <i style={{ background: COR[l.id] ?? COR.outros }} />
            <span>{l.label}</span>
            <b>{l.qtd}<small>{pct(l.qtd, total)}%</small></b>
          </li>
        ))}
      </ul>
    </figure>
  );
}
