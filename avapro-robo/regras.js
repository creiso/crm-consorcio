// Regras do robô do AvaPro que não dependem do Chrome: como reconhecer a notificação de lead, o que fazer
// com ela e como ler as telas do site. Só leem a página; quem clica é o pagina.js.
// Mapeado em 09/11/2026. Se o site mudar, os ajustes ficam aqui.
(() => {
  const PRAZO_H = 4;                    // depois disso o botão "Qualificar" some da notificação
  // A hora da notificação pode estar no relógio de Brasília ou no do servidor (3 h à frente): na dúvida,
  // o robô abre a notificação e quem decide é o botão estar lá ou não.
  const ANTES_MS = 3.5 * 3_600_000;
  const DEPOIS_MS = (PRAZO_H + 0.25) * 3_600_000;
  const MAX_SEM_BOTAO = 2;              // a notificação pode demorar a carregar: olha de novo antes de desistir
  const MAX_TENTATIVAS = 4;
  const MAX_BUSCAS = 4;                 // vezes que procura o card do lead no Pipeline

  const limpar = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const normal = (s) => semAcento(limpar(s)).toLowerCase();
  const mesmoNome = (a, b) => !!normal(a) && normal(a) === normal(b);

  const DATA_HORA = String.raw`(\d{2})\/(\d{2})\/(\d{4})\s+[aà]s\s+(\d{2}):(\d{2})`;
  const FORMATOS = [
    new RegExp(String.raw`^Lead\s+(.+?),\s*recebido em\s+${DATA_HORA}$`, "i"),
    new RegExp(String.raw`^Aten[cç][aã]o lead recebido:\s*(.+?)\s+para sua matr[ií]cula\s+\d+\s+em\s+${DATA_HORA}$`, "i"),
  ];

  // "Lead Fulano de Tal, recebido em 01/11/2026 as 08:52" → quem é e quando chegou (hora como o site mostra).
  // Outras notificações (lead expirado, nova oportunidade de quem já está em atendimento, venda) devolvem null.
  function lerNotificacao(texto) {
    const t = limpar(texto);
    for (const formato of FORMATOS) {
      const m = t.match(formato);
      if (!m) continue;
      const [, nome, dia, mes, ano, hora, minuto] = m;
      const quando = new Date(+ano, +mes - 1, +dia, +hora, +minuto);
      if (isNaN(quando.getTime())) return null;
      return { nome: limpar(nome), quando, chave: `${normal(nome)}|${ano}-${mes}-${dia}T${hora}:${minuto}` };
    }
    return null;
  }

  const noPrazo = (quando, agora = Date.now()) => {
    const idade = agora - new Date(quando).getTime();
    return idade >= -ANTES_MS && idade <= DEPOIS_MS;
  };

  // O que fazer com um lead da lista, pelo que o robô já sabe dele (o "visto" guardado pela extensão).
  function proximoPasso(visto) {
    if (!visto) return "abrir";
    if (visto.estado === "qualificado") return !visto.entregue && (visto.buscas || 0) < MAX_BUSCAS ? "buscar_dados" : "nada";
    if (visto.estado === "sem_botao") return (visto.tentativas || 0) < MAX_SEM_BOTAO ? "abrir" : "nada";
    if (visto.estado === "falhou" || visto.estado === "clicado") return (visto.tentativas || 0) < MAX_TENTATIVAS ? "abrir" : "nada";
    return "abrir"; // recebido ou aguardando (clique desligado): confere de novo a cada volta
  }

  // Botão ou link "Qualificar" (nunca "Desqualificar").
  const ehQualificar = (texto) => /^qualificar\b/.test(normal(texto)) && normal(texto).length <= 40;

  function lerTelefone(texto) {
    const d = String(texto ?? "").replace(/\D/g, "");
    return d.length >= 10 && d.length <= 13 ? d : null;
  }

  // ---------- o que identifica alguém não sai do computador ----------

  const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
  const LIGACOES = new Set(["de", "da", "do", "dos", "das", "e"]);

  function mascarar(texto, nomes = []) {
    let s = String(texto ?? "").replace(EMAIL, "EMAIL");
    const partes = new Set();
    for (const nome of nomes) {
      for (const p of limpar(nome).split(" ")) {
        const parte = p.replace(/[^\p{L}]/gu, "");
        if (parte.length >= 3 && !LIGACOES.has(parte.toLowerCase())) partes.add(parte).add(semAcento(parte));
      }
    }
    if (partes.size) {
      const opcoes = [...partes].sort((a, b) => b.length - a.length).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
      s = s.replace(new RegExp(`(?<!\\p{L})(?:${opcoes})(?!\\p{L})`, "giu"), "NOME");
    }
    return s.replace(/\d/g, "0");
  }

  // Endereço de um link sem o que identifica: site, caminho com os códigos trocados e só o nome dos parâmetros.
  function caminhoSeguro(url, base) {
    try {
      const u = new URL(url, base);
      const onde = /^https?:$/.test(u.protocol) ? (u.origin === new URL(base).origin ? "" : u.host) : u.protocol;
      const caminho = u.pathname.replace(/[0-9a-f]{16,}/gi, "{id}").replace(/\d{3,}/g, "{n}");
      const parametros = [...new Set(u.searchParams.keys())];
      return onde + caminho + (parametros.length ? `?${parametros.join("&")}` : "");
    } catch {
      return "invalido";
    }
  }

  const ESTRUTURA = new Set(["class", "role", "type", "target", "disabled", "name", "id", "for"]); // dizem como a tela é montada
  const ESCRITOS = new Set(["aria-label", "placeholder", "title"]);                                // podem trazer nome ou número
  const ENDERECOS = new Set(["href", "src", "action"]);

  // Estrutura de um pedaço da tela, sem nome, números nem e-mail: é o que vai para a tela AvaPro do CRM.
  function capturar(raiz, nomes = [], max = 30_000) {
    const copia = raiz.cloneNode(true);
    copia.querySelectorAll("script, style, noscript, img, video, canvas, source").forEach((e) => e.remove());
    copia.querySelectorAll("svg").forEach((e) => { e.innerHTML = ""; });
    for (const el of [copia, ...copia.querySelectorAll("*")]) {
      for (const a of [...el.attributes]) {
        if (ENDERECOS.has(a.name)) el.setAttribute(a.name, caminhoSeguro(a.value, raiz.ownerDocument.location.href));
        else if (ESTRUTURA.has(a.name)) el.setAttribute(a.name, a.value.slice(0, 160).replace(/\d{6,}/g, "{n}"));
        else if (ESCRITOS.has(a.name)) el.setAttribute(a.name, mascarar(a.value.slice(0, 160), nomes));
        else el.removeAttribute(a.name);
      }
    }
    const textos = raiz.ownerDocument.createTreeWalker(copia, 4 /* só texto */);
    for (let no = textos.nextNode(); no; no = textos.nextNode()) no.nodeValue = mascarar(no.nodeValue, nomes);
    return copia.outerHTML.replace(/\s+/g, " ").slice(0, max);
  }

  // ---------- leitura das telas ----------

  const visivel = (el) => el.getClientRects().length > 0 && !el.disabled && el.getAttribute("aria-disabled") !== "true";

  // verificacao (tela anti-robô) | login | app | carregando
  function situacaoDaPagina(doc, loc) {
    if (!doc.getElementById("root")) {
      const titulo = normal(doc.title);
      return /um momento|just a moment|attention required/.test(titulo) || doc.querySelector("#challenge-form, #cf-wrapper, .cf-turnstile, #challenge-stage")
        ? "verificacao" : "carregando";
    }
    if (loc.pathname.startsWith("/login") || doc.querySelector('input[placeholder="Matrícula"], input[type="password"]')) return "login";
    return doc.querySelector("aside") ? "app" : "carregando";
  }

  const contaLogada = (doc) => limpar(doc.querySelector("aside button span.block")?.textContent) || null;
  const sino = (doc) => doc.querySelector("div.relative.inline-flex.shrink-0 > div.cursor-pointer");

  // /notification: à esquerda os produtos (Imóvel, Serviços, Outros), à direita as mensagens do produto clicado.
  function listaDeProdutos(doc) {
    const titulo = [...doc.querySelectorAll("h1")].find((h) => limpar(h.textContent) === "Produtos");
    return titulo?.parentElement?.querySelector("main") ?? null;
  }

  // Enquanto o servidor não responde, o site mostra blocos cinza piscando no lugar da lista.
  const carregandoMensagens = (doc) => !!(listaDeProdutos(doc)?.closest("div.grid") ?? doc).querySelector(".animate-pulse");

  const colunasDaLinha = (el) => [...(el.firstElementChild?.children ?? [])];

  function linhasDeProdutos(doc) {
    const lista = listaDeProdutos(doc);
    return lista ? [...lista.children].map((el) => {
      const [quantidade, rotulo] = colunasDaLinha(el);
      return { el, rotulo: limpar(rotulo?.textContent), naoLidas: Number(limpar(quantidade?.textContent)) || 0 };
    }) : [];
  }

  function linhasDeMensagens(doc) {
    const produtos = listaDeProdutos(doc);
    const lista = [...doc.querySelectorAll("main")].filter((m) => m !== produtos).pop();
    return lista ? [...lista.children].map((el) => {
      const [icone, texto] = colunasDaLinha(el);
      return { el, texto: limpar(texto?.textContent), lida: !!icone?.querySelector(".fa-envelope-open") };
    }).filter((m) => m.texto) : [];
  }

  // /notification/detail/…: os blocos da notificação (Voltar, mensagem, descrição, botões) são irmãos.
  function raizDoDetalhe(doc) {
    const voltar = [...doc.querySelectorAll("button")].find((b) => limpar(b.textContent) === "Voltar");
    return voltar?.closest("div.p-6")?.parentElement ?? null;
  }

  // Tudo que parece o botão "Qualificar": primeiro dentro da notificação, depois no resto da tela (fora do menu).
  function botoesQualificar(doc, raiz) {
    const procurar = (onde) => {
      const clicaveis = [...onde.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"]')]
        .filter((el) => ehQualificar(el.tagName === "INPUT" ? el.value : el.textContent));
      // texto solto com clique no próprio elemento (div ou span)
      const soltos = [...onde.querySelectorAll("div, span, p, b, strong")]
        .filter((el) => !el.children.length && ehQualificar(el.textContent) && !clicaveis.some((c) => c.contains(el)));
      return [...clicaveis, ...soltos].filter((el) => visivel(el) && !el.closest("aside"));
    };
    const dentro = raiz ? procurar(raiz) : [];
    return dentro.length ? dentro : procurar(doc.body);
  }

  // /board (Pipeline): um card por lead, em colunas.
  function cardsDoPipeline(doc) {
    return [...doc.querySelectorAll("[data-rbd-draggable-id]")].map((el) => {
      const textos = [...el.querySelectorAll("p")].map((p) => limpar(p.textContent));
      const data = textos.find((t) => /^\d{2}\/\d{2}\/\d{4}$/.test(t)) ?? null;
      return {
        el,
        coluna: limpar(el.closest("div.border-b")?.querySelector("h3")?.textContent),
        nome: limpar(el.querySelector("h1")?.textContent),
        valor: textos.find((t) => /^R\$/.test(t)) ?? null,
        produto: limpar(el.querySelector("div.inline-block")?.textContent) || null,
        dia: data ? data.split("/").reverse().join("-") : "",
      };
    });
  }

  // O card do lead: mesmo nome, de preferência em "Novo Lead"; senão o mais novo.
  function escolherCard(cards, nome) {
    const iguais = cards.filter((c) => mesmoNome(c.nome, nome));
    return iguais.find((c) => normal(c.coluna) === "novo lead") ?? iguais.sort((a, b) => b.dia.localeCompare(a.dia))[0] ?? null;
  }

  // Card aberto (/board?crm=…&person=…): caixa com nome, e-mail e telefone ao lado de "Editar informações".
  function dadosDoCard(doc) {
    const editar = [...doc.querySelectorAll("button")].find((b) => /^editar informa/.test(normal(b.textContent)));
    const caixa = editar?.closest("div.border");
    if (!caixa) return null;
    const textos = [...caixa.querySelectorAll("h1")].map((h) => limpar(h.textContent));
    const valor = [...doc.querySelectorAll("h1")].find((h) => normal(h.textContent) === "valor do credito")?.nextElementSibling;
    return {
      nome: limpar(caixa.querySelector("h1.font-extrabold")?.textContent) || textos[0] || "",
      email: textos.find((t) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) ?? null,
      telefone: textos.map(lerTelefone).find(Boolean) ?? null,
      valor: limpar(valor?.textContent) || null,
      raiz: caixaDoCard(caixa),
    };
  }

  // O card aberto cobre a tela: sobe até o maior bloco que não inclui os cards do Pipeline.
  function caixaDoCard(el) {
    let p = el;
    while (p.parentElement && p.parentElement !== p.ownerDocument.body && !p.parentElement.querySelector("[data-rbd-draggable-id]")) p = p.parentElement;
    return p;
  }

  const regras = {
    PRAZO_H, limpar, normal, mesmoNome, lerNotificacao, noPrazo, proximoPasso, ehQualificar, lerTelefone, mascarar, caminhoSeguro, capturar,
    situacaoDaPagina, contaLogada, sino, linhasDeProdutos, carregandoMensagens, linhasDeMensagens, raizDoDetalhe, botoesQualificar,
    cardsDoPipeline, escolherCard, dadosDoCard,
  };
  globalThis.AvaproRegras = regras;
  if (typeof module !== "undefined") module.exports = regras;
})();
