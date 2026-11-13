import Link from "next/link";
import { brl } from "@/lib/supabase";
import {
  nomeMes, brlCompacto, TZ, type LinhaRanking, type LinhaEquipe, type Equipe, type VendaPainel, type TemposAtendimento,
  type LinhaDescarte, type TempoFechamento, type ResumoAvapro, type LinhaOrigem,
} from "@/lib/painel";
import { nomeDoMotivo } from "@/lib/descarte";
import { textoDias } from "@/lib/cotas";
import PagamentoTag from "./PagamentoTag";
import Avatar from "./Avatar";
import VendasPorDia, { type Dia } from "./VendasPorDia";
import { siglaEquipe } from "@/lib/sigla";
import OrigemLeads from "./OrigemLeads";

export type DashProps = {
  mes: string; mesAnt: string; ehMesAtual: boolean;
  volume: number; volumeAnt: number; concluido: number; concluidoAnt: number;
  cotas: number; cotasAnt: number; ticket: number; ticketAnt: number; conversao: number; conversaoAnt: number;
  hojeTotal: number; hojeQtd: number;
  dias: Dia[]; hoje: number | null;
  placar: LinhaRanking[];
  placarEquipes: LinhaEquipe[];
  leadsMes: number; leadsAnt: number;
  etapasAgora: { id: string; label: string; qtd: number }[];  // o Kanban agora, não só os leads do mês
  descartes: LinhaDescarte[] | null;                           // null = SQL 019 ainda não rodou
  fechamento: TempoFechamento | null; fechamentoAnt: TempoFechamento | null; // null = SQL 021 ainda não rodou
  avapro: ResumoAvapro | null;                                 // null = SQL 020 ou 025 ainda não rodou
  origens: LinhaOrigem[];                                      // leads criados no mês, por origem
  vendas: VendaPainel[];
  tempos: TemposAtendimento | null; // null = SQL 008 ainda não rodou
  // escopo: equipe filtrada (admin) ou a equipe do coordenador; listaEquipes só vem para quem pode filtrar
  equipeAtual: Equipe | null;
  listaEquipes: Equipe[] | null;
};

const ICONE: Record<string, string> = { imovel: "🏠", automovel: "🚗", servicos: "🛠️" };
const MEDALHA = ["🥇", "🥈", "🥉"];
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const cotasTxt = (n: number) => `${n} ${n === 1 ? "cota" : "cotas"}`;

// Horas de expediente: 7 → "7 min", 135 → "2 h 15 min", 1700 → "28 h" (sem dias, que confundiriam com dias corridos)
function duracao(min: number) {
  if (min < 1) return "< 1 min";
  const t = Math.round(min), h = Math.floor(t / 60), m = t % 60;
  if (h === 0) return `${m} min`;
  return h < 10 && m ? `${h} h ${m} min` : `${h} h`;
}

// Valor completo no computador; compacto (R$ 450 mil) no celular, onde o card é estreito.
const Dinheiro = ({ v }: { v: number }) => (
  <span title={brl(v)}><span className="v-longo">{brl(v)}</span><span className="v-curto">{brlCompacto(v)}</span></span>
);

// Variação contra o mês anterior: seta + texto, nunca só cor. menorMelhor: tempo (cair é bom).
function Delta({ atual, anterior, mesAnt, pontos, menorMelhor }: { atual: number; anterior: number; mesAnt: string; pontos?: boolean; menorMelhor?: boolean }) {
  const vs = <em>vs {nomeMes(mesAnt, true).toLowerCase()}</em>;
  const cor = (subiu: boolean) => (subiu !== !!menorMelhor ? "bom" : "ruim");
  if (pontos) {
    const d = atual - anterior;
    if (Math.abs(d) < 0.05) return <span className="delta neutro">= igual {vs}</span>;
    return <span className={`delta ${cor(d > 0)}`}>{d > 0 ? "▲" : "▼"} {pct(Math.abs(d))} p.p. {vs}</span>;
  }
  if (!anterior) return <span className="delta neutro">{atual > 0 ? `sem dados de ${nomeMes(mesAnt, true).toLowerCase()}` : "—"}</span>;
  const p = ((atual - anterior) / anterior) * 100;
  if (Math.abs(p) < 0.05) return <span className="delta neutro">= igual {vs}</span>;
  return <span className={`delta ${cor(p > 0)}`}>{p > 0 ? "▲" : "▼"} {pct(Math.abs(p))}% {vs}</span>;
}

// Barras de contagem (etapas do Kanban, motivos de descarte)
function Barras({ linhas, total }: { linhas: { chave: string; label: string; qtd: number }[]; total: number }) {
  const max = Math.max(1, ...linhas.map((l) => l.qtd));
  return (
    <>
      {linhas.map((l) => (
        <div key={l.chave} className="etapa-linha" title={`${l.label}: ${l.qtd}`}>
          <span>{l.label}</span>
          <div className="rank-trilho">{l.qtd > 0 && <div className="rank-barra" style={{ width: `${(l.qtd / max) * 100}%` }} />}</div>
          <b>{l.qtd}<small>{total ? `${Math.round((l.qtd / total) * 100)}%` : ""}</small></b>
        </div>
      ))}
    </>
  );
}

export default function DashboardView(d: DashProps) {
  const lider = d.placar[0]?.total || 1;
  const totalAgora = d.etapasAgora.reduce((s, e) => s + e.qtd, 0);
  const totalDescartes = (d.descartes ?? []).reduce((s, e) => s + e.qtd, 0);
  const mediaFechamento = d.fechamento?.media ?? null;
  const mesNome = nomeMes(d.mes).split(" de ")[0].toLowerCase(); // "outubro"
  const liderEquipes = d.placarEquipes[0]?.total || 1;
  const comEquipes = d.placarEquipes.length > 0;
  const maxTempo = Math.max(1, ...(d.tempos?.linhas ?? []).map((l) => l.mediana ?? 0));
  const placarHref = d.equipeAtual && d.listaEquipes ? `/placar?equipe=${d.equipeAtual.id}` : "/placar";

  const cardVendas = (
    <div className={`card ${comEquipes ? "span2" : "span3"}`}>
      <div className="card-tit">
        <h3>Vendas do mês</h3>
        <span>{d.vendas.length} registradas</span>
      </div>
      {d.vendas.length === 0 ? <div className="vazio">Nenhuma venda no período.</div> : (
        <div className="vendas-lista">
          {d.vendas.map((v) => (
            <div key={v.id} className="sale">
              <div className="ico">{ICONE[v.tipo] ?? "📄"}</div>
              <div style={{ minWidth: 0 }}>
                <div className="name">{v.leads?.nome ?? "—"}</div>
                <div className="meta">
                  <Avatar nome={v.vendedores?.nome} foto={v.vendedores?.foto_url} tamanho={20} />
                  <span>{v.vendedores?.nome ?? "—"}</span>
                  <span>·</span>
                  {(v.grupo || v.cota) && <span>{v.grupo && `Grupo ${v.grupo}`}{v.cota && ` / Cota ${v.cota}`} ·</span>}
                  <span>{new Date(v.created_at).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
              </div>
              <div className="dir">
                <span className="val">{brl(Number(v.valor))}</span>
                <PagamentoTag id={v.id} value={v.pagamento} editavel={!!d.listaEquipes} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="dash-topo">
        <div>
          <h1>Dashboard</h1>
          <p>
            {nomeMes(d.mes)}{d.ehMesAtual ? " · parcial do mês" : ""}
            {d.equipeAtual && <> · <span className="pill-equipe">{d.equipeAtual.nome}</span></>}
          </p>
        </div>
        <form className="filtros">
          <input type="month" name="mes" defaultValue={d.mes} aria-label="Mês" />
          {d.listaEquipes && d.listaEquipes.length > 0 && (
            <select name="equipe" defaultValue={d.equipeAtual?.id ?? ""} aria-label="Equipe" className="filtro-equipe">
              <option value="">Todas as equipes</option>
              {d.listaEquipes.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          )}
          <button className="btn secondary">Filtrar</button>
          {!d.ehMesAtual && <Link className="btn secondary" href="/">Mês atual</Link>}
          <Link className="btn" href={placarHref} aria-label="Abrir placar">📺<span className="so-desk">Abrir placar</span></Link>
        </form>
      </div>

      <div className="dash-grid">
        <div className="card hero">
          <span className="rotulo">Volume vendido em {mesNome}</span>
          <div className="valor">{brl(d.volume)}</div>
          <Delta atual={d.volume} anterior={d.volumeAnt} mesAnt={d.mesAnt} />
          {d.ehMesAtual && (
            <div className="hoje">Hoje: <b>{brl(d.hojeTotal)}</b> em {cotasTxt(d.hojeQtd)}</div>
          )}
        </div>
        <div className="tiles seis span2">
          <div className="card tile">
            <span className="rotulo">Leads recebidos</span>
            <div className="valor">{d.leadsMes}</div>
            <Delta atual={d.leadsMes} anterior={d.leadsAnt} mesAnt={d.mesAnt} />
          </div>
          <div className="card tile">
            <span className="rotulo">Conversão de leads</span>
            <div className="valor">{pct(d.conversao)}%</div>
            <Delta atual={d.conversao} anterior={d.conversaoAnt} mesAnt={d.mesAnt} pontos />
          </div>
          <div className="card tile">
            <span className="rotulo">Cotas vendidas</span>
            <div className="valor">{d.cotas}</div>
            <Delta atual={d.cotas} anterior={d.cotasAnt} mesAnt={d.mesAnt} />
          </div>
          <div className="card tile">
            <span className="rotulo">Ticket médio</span>
            <div className="valor"><Dinheiro v={d.ticket} /></div>
            <Delta atual={d.ticket} anterior={d.ticketAnt} mesAnt={d.mesAnt} />
          </div>
          <div className="card tile" title="Média de dias entre o lead chegar e fechar, dos que fecharam no mês">
            <span className="rotulo">Tempo até o fechamento</span>
            <div className="valor">{mediaFechamento == null ? "—" : textoDias(mediaFechamento)}</div>
            {d.fechamento == null
              ? <span className="delta neutro">rode o SQL 021</span>
              : mediaFechamento == null
                ? <span className="delta neutro">nenhum fechamento no mês</span>
                : <Delta atual={mediaFechamento} anterior={d.fechamentoAnt?.media ?? 0} mesAnt={d.mesAnt} menorMelhor />}
          </div>
          <div className="card tile">
            <span className="rotulo">Pagamento concluído</span>
            <div className="valor"><Dinheiro v={d.concluido} /></div>
            <Delta atual={d.concluido} anterior={d.concluidoAnt} mesAnt={d.mesAnt} />
          </div>
        </div>
      </div>

      <div className="dash-grid">
        <div className="card span2">
          <div className="card-tit">
            <h3>Volume vendido por dia (R$)</h3>
            <span>{cotasTxt(d.cotas)} · {brl(d.volume)}</span>
          </div>
          <VendasPorDia dias={d.dias} hoje={d.hoje} />
        </div>

        <div className="card">
          <div className="card-tit">
            <h3>Ranking de consultores</h3>
            <Link href={placarHref}>Ver placar →</Link>
          </div>
          {d.placar.length === 0 && <div className="vazio">Cadastre consultores em Usuários.</div>}
          {d.placar.slice(0, 8).map((r, i) => (
            <div key={r.id} className="rank-linha" title={`${r.nome}: ${brl(r.total)} em ${cotasTxt(r.qtd)}`}>
              <span className="rank-pos">{r.total > 0 && i < 3 ? MEDALHA[i] : `${i + 1}º`}</span>
              <Avatar nome={r.nome} foto={r.foto_url} tamanho={36} />
              <div style={{ minWidth: 0 }}>
                <div className="rank-nome">{r.nome}<small>{cotasTxt(r.qtd)}</small></div>
                <div className="rank-trilho">{r.total > 0 && <div className="rank-barra" style={{ width: `${(r.total / lider) * 100}%` }} />}</div>
              </div>
              <span className="rank-valor">{brl(r.total)}</span>
            </div>
          ))}
          {d.placar.length > 8 && <div className="card-tit" style={{ margin: "8px 0 0" }}><span>+{d.placar.length - 8} consultores no placar</span></div>}
        </div>
      </div>

      <div className="dash-grid">
        <div className="card">
          <div className="card-tit">
            <h3>Leads em cada etapa</h3>
            <span>{totalAgora} no Kanban agora</span>
          </div>
          <Barras linhas={d.etapasAgora.map((e) => ({ chave: e.id, label: e.label, qtd: e.qtd }))} total={totalAgora} />
          <small className="nota">Todos os leads que estão em cada coluna do Kanban agora{d.equipeAtual ? `, da equipe ${d.equipeAtual.nome}` : ""}, não só os do mês.</small>
        </div>

        <div className="card">
          <div className="card-tit">
            <h3>Motivos de descarte</h3>
            <span>{totalDescartes} {totalDescartes === 1 ? "descartado" : "descartados"} em {mesNome}</span>
          </div>
          {d.descartes == null ? <div className="vazio">Rode o SQL 019_editar_lead_e_descarte.sql no Supabase para contar os motivos.</div>
            : d.descartes.length === 0 ? <div className="vazio">Nenhum lead descartado em {mesNome}.</div>
            : <Barras linhas={d.descartes.map((m) => ({ chave: m.id ?? "sem", label: nomeDoMotivo(m.id) ?? "Sem motivo informado", qtd: m.qtd }))} total={totalDescartes} />}
        </div>

        <div className="card">
          <div className="card-tit">
            <h3>Tempo até o 1º atendimento</h3>
            <span>{d.tempos?.medianaGeral != null ? `mediana geral ${duracao(d.tempos.medianaGeral)}` : "de Lead para atendimento"}</span>
          </div>
          {!d.tempos ? <div className="vazio">Rode o SQL 008_tempo_atendimento.sql no Supabase para começar a medir.</div>
            : d.tempos.linhas.length === 0 ? <div className="vazio">Nenhum consultor {d.equipeAtual ? "nesta equipe" : "cadastrado"} ainda.</div>
            : d.tempos.linhas.slice(0, 8).map((l, i) => (
              <div key={l.id} className="rank-linha"
                title={`${l.nome}: ${l.mediana != null ? duracao(l.mediana) : "sem atendimentos"} (mediana de ${l.qtd} leads)`}>
                <span className="rank-pos">{l.mediana != null ? `${i + 1}º` : "—"}</span>
                <Avatar nome={l.nome} foto={l.foto_url} tamanho={36} />
                <div style={{ minWidth: 0 }}>
                  <div className="rank-nome">{l.nome}<small>{l.qtd} {l.qtd === 1 ? "atendido" : "atendidos"}</small></div>
                  <div className="rank-trilho">{l.mediana != null && <div className="rank-barra" style={{ width: `${Math.max(2, (l.mediana / maxTempo) * 100)}%` }} />}</div>
                  {d.ehMesAtual && l.fila > 0 && (
                    <div className={`fila ${(l.esperaMaisAntiga ?? 0) > 60 ? "atrasada" : ""}`}>
                      ⏳ {l.fila} na fila{l.esperaMaisAntiga != null ? ` · mais antigo há ${duracao(l.esperaMaisAntiga)}` : ""}
                    </div>
                  )}
                </div>
                <span className="rank-valor">{l.mediana != null ? duracao(l.mediana) : "—"}</span>
              </div>
            ))}
          {d.tempos && (
            <small className="nota">
              Mediana do tempo entre o lead chegar no consultor e sair da coluna Lead, contando só o horário
              comercial: seg a sex 8h30–18h30 e sáb 8h–12h (domingo não conta). Mais rápidos primeiro.
            </small>
          )}
        </div>
      </div>

      <div className="dash-grid dois">
        <div className={`card ${d.avapro ? "" : "span3"}`}>
          <div className="card-tit">
            <h3>De onde vêm os leads</h3>
            <span>{d.leadsMes} {d.leadsMes === 1 ? "recebido" : "recebidos"} em {mesNome}</span>
          </div>
          <OrigemLeads linhas={d.origens} />
        </div>
      {d.avapro && (
        <div className="card avapro-dash">
          <div className="card-tit">
            <h3>AvaPro</h3>
            <span>leads que chegaram em {mesNome}</span>
          </div>
          <div className="tiles avapro-tiles">
            <div className="tile">
              <span className="rotulo">AvaPro</span>
              <div className="valor">{d.avapro.total}</div>
              <span className="delta neutro">{!d.avapro.total ? "nenhum no mês" : d.avapro.semDecisao ? `${d.avapro.semDecisao} sem decisão` : "todos marcados"}</span>
            </div>
            <div className="tile">
              <span className="rotulo">Qualificado</span>
              <div className="valor bom">{d.avapro.qualificado}</div>
              <span className="delta neutro">{d.avapro.total ? `${pct((d.avapro.qualificado / d.avapro.total) * 100)}% dos leads` : "—"}</span>
            </div>
            <div className="tile">
              <span className="rotulo">Perdido</span>
              <div className="valor ruim">{d.avapro.perdido}</div>
              <span className="delta neutro">{d.avapro.total ? `${pct((d.avapro.perdido / d.avapro.total) * 100)}% dos leads` : "—"}</span>
            </div>
          </div>
        </div>
      )}
      </div>

      <div className="dash-grid">
        {comEquipes && (
          <div className="card">
            <div className="card-tit">
              <h3>Placar das equipes</h3>
              <span>volume do mês</span>
            </div>
            {d.placarEquipes.map((e, i) => (
              <div key={e.id} className={`rank-linha ${d.equipeAtual?.id === e.id ? "destaque" : ""}`}
                title={`${e.nome}: ${brl(e.total)} em ${cotasTxt(e.qtd)}`}>
                <span className="rank-pos">{e.total > 0 && i < 3 ? MEDALHA[i] : `${i + 1}º`}</span>
                <span className="equipe-badge">{siglaEquipe(e.nome)}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="rank-nome">{e.nome}<small>{cotasTxt(e.qtd)} · {e.membros} {e.membros === 1 ? "consultor" : "consultores"}</small></div>
                  <div className="rank-trilho">{e.total > 0 && <div className="rank-barra" style={{ width: `${(e.total / liderEquipes) * 100}%` }} />}</div>
                </div>
                <span className="rank-valor">{brl(e.total)}</span>
              </div>
            ))}
          </div>
        )}
        {cardVendas}
      </div>
    </>
  );
}
