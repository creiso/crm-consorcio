// O que a janelinha e a configuração mostram sobre o robô (a mesma leitura da tela AvaPro do CRM).
const LIMITE_SEM_OLHAR_MIN = 15;
const ESTADO_DO_LEAD = {
  recebido: "⏳ chegou, ainda sem qualificar",
  aguardando: "👤 esperando alguém qualificar",
  sem_botao: "⚠ sem botão Qualificar na notificação",
  falhou: "✕ não consegui qualificar",
  clicado: "⚠ cliquei, falta confirmar",
  qualificado: "✓ qualificado",
};
const hora = (quando) => new Date(quando).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const pedir = (mensagem) => chrome.runtime.sendMessage(mensagem);

function situacaoDoRobo(r) {
  if (r.estado === "deslogado") return { tipo: "off", texto: "✕ O AvaPro pediu login. Entre com a matrícula na aba fixada do AvaPro." };
  if (r.estado === "verificacao") return { tipo: "aviso", texto: "⚠ O site está na verificação de segurança. Abra a aba fixada do AvaPro e confirme, se ele pedir." };
  if (r.estado === "sem_resposta") return { tipo: "aviso", texto: "⚠ A página do AvaPro não respondeu. O robô tenta de novo sozinho." };
  if (r.estado !== "vigiando" || !r.olhouEm) return { tipo: "aviso", texto: "⏳ Ligando: ainda não leu as notificações." };
  const minutos = Math.floor((Date.now() - new Date(r.olhouEm).getTime()) / 60_000);
  if (minutos >= LIMITE_SEM_OLHAR_MIN) return { tipo: "aviso", texto: `⚠ Não consegue ler as notificações há ${minutos} min.` };
  return { tipo: "ok", texto: `✓ Vigiando. Leu as notificações às ${hora(r.olhouEm)}.` };
}

function situacaoDoCrm(r) {
  if (!r.temSegredo) return { tipo: "off", texto: "✕ Falta o segredo do CRM. Sem ele o robô clica, mas não avisa ninguém nem entrega o lead." };
  if (r.crm?.ok === false) return { tipo: "off", texto: `✕ Sem contato com o CRM. ${r.crm.erro}` };
  if (r.crm?.ok) return { tipo: "ok", texto: `✓ Ligado ao CRM${r.naFila ? ` · ${r.naFila} aviso(s) na fila` : ""}.` };
  return { tipo: "aviso", texto: "⏳ Ainda não falou com o CRM." };
}

function mostrar(id, situacao) {
  const el = document.getElementById(id);
  el.className = `estado ${situacao.tipo}`;
  el.textContent = situacao.texto;
}
