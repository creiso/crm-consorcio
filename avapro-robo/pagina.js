// Roda dentro das páginas do AvaPro, mas só trabalha na aba que o próprio robô abriu (a fixada).
// A cada volta o fundo.js recarrega essa aba em /notification e este arquivo: confere se está logado, lê as
// notificações, abre a de lead novo, clica em "Qualificar" e busca o telefone do lead no Pipeline.
// Nunca digita senha nem mexe na verificação de segurança: nesses casos só avisa.
(async () => {
  const R = globalThis.AvaproRegras;
  // Passos do robô no console da aba (F12), para quem for investigar um problema. Sem dado de lead.
  const registrar = (...partes) => console.debug("[robô AvaPro]", new Date().toLocaleTimeString("pt-BR"), ...partes);
  const falar = (mensagem) => {
    if (mensagem.tipo !== "espera") registrar("→", mensagem.tipo, mensagem.estado ?? mensagem.momento ?? "");
    return chrome.runtime.sendMessage(mensagem).catch((erro) => (registrar("sem resposta do fundo:", String(erro?.message ?? erro)), null));
  };
  // Em aba escondida o Chrome atrasa os relógios da página em até um minuto: quem conta o tempo é o fundo.js.
  const espera = (ms) => chrome.runtime.sendMessage({ tipo: "espera", ms }).catch(() => new Promise((r) => setTimeout(r, ms)));
  async function ate(teste, prazoMs = 15_000, passoMs = 400) {
    const fim = Date.now() + prazoMs;
    for (;;) {
      try {
        const valor = teste();
        if (valor) return valor;
      } catch {
        // a tela ainda está montando
      }
      if (Date.now() > fim) return null;
      await espera(passoMs);
    }
  }

  const ola = await falar({ tipo: "ola" });
  if (!ola?.robo) return; // aba de uma pessoa: o robô não mexe
  registrar("aba do robô em", location.pathname);
  const vistos = ola.vistos ?? {};
  const config = ola.config ?? { clicar: true };

  // Onde a tela está, sem o que identifica alguém.
  const ondeEstou = () => R.caminhoSeguro(location.href, location.origin);
  // A área ao lado do menu, mais janelas e avisos que o site abre por cima dela.
  function telaInteira() {
    const menu = document.querySelector("aside");
    const area = (menu && [...menu.parentElement.children].filter((el) => el !== menu).pop()) || document.body;
    const porCima = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [data-sonner-toast]')].filter((el) => !area.contains(el));
    return [area, ...porCima];
  }
  // Guarda a estrutura da tela (sem nome, números nem e-mail) para ajustar o robô depois.
  const capturar = (momento, partes, lead, resumo) => falar({
    tipo: "captura", momento, chave: lead.chave,
    resumo: R.mascarar(R.limpar(resumo).slice(0, 400), [lead.nome]),
    html: [partes].flat().filter(Boolean).map((el) => R.capturar(el, [lead.nome], 20_000)).join("\n<!-- por cima da tela -->\n"),
  });

  try {
    // um clique em "Qualificar" pode ter trocado de página: guarda como a tela ficou antes de seguir
    if (ola.tarefa) {
      await espera(3000);
      await capturar("depois_do_clique", telaInteira(), ola.tarefa, `A tela foi para ${ondeEstou()}`);
      await falar({ tipo: "tarefa_feita" });
    }
    await ciclo();
  } catch (erro) {
    await falar({ tipo: "erro", detalhe: String(erro?.message ?? erro).slice(0, 200) });
  }
  await falar({ tipo: "fim" });

  async function ciclo() {
    const situacao = (await ate(() => {
      const s = R.situacaoDaPagina(document, location);
      return s === "carregando" ? null : s;
    }, 30_000)) ?? "carregando";
    registrar("situação:", situacao);

    if (situacao === "verificacao") {
      // costuma passar sozinha em segundos; quando passa, a página recarrega e este arquivo começa de novo
      // (esperas curtas, uma atrás da outra: o Chrome pode suspender o fundo.js no meio de uma espera longa)
      await ate(() => false, 20_000, 1000);
      return falar({ tipo: "estado", estado: "verificacao", detalhe: "O site mostrou a verificação de segurança." });
    }
    const deslogado = () => falar({ tipo: "estado", estado: "deslogado", detalhe: "O AvaPro pediu matrícula e senha." });
    if (situacao === "login") return deslogado();
    if (situacao !== "app") return falar({ tipo: "estado", estado: "sem_resposta", detalhe: "A página do AvaPro não terminou de carregar." });

    if (!(await irParaNotificacoes())) {
      // sessão vencida: o site monta a tela e só depois manda para o login
      if (R.situacaoDaPagina(document, location) === "login") return deslogado();
      return falar({ tipo: "estado", estado: "sem_resposta", detalhe: "A lista de notificações não apareceu." });
    }
    const achados = await lerNotificacoes();
    await falar({ tipo: "olhou", conta: R.contaLogada(document), leads: achados.length });

    const agora = Date.now();
    const pendentes = achados.filter((a) => R.noPrazo(a.quando, agora) && R.proximoPasso(vistos[a.chave]) !== "nada")
      .sort((a, b) => a.quando - b.quando);
    for (const lead of pendentes) {
      if (R.proximoPasso(vistos[lead.chave]) === "abrir") await qualificar(lead);
      if (R.proximoPasso(vistos[lead.chave]) === "buscar_dados") await buscarDados(lead);
    }
  }

  async function irParaNotificacoes() {
    if (location.pathname !== "/notification") {
      R.sino(document)?.click();
      await ate(() => location.pathname === "/notification", 8000);
    }
    return !!(await ate(() => R.linhasDeProdutos(document).length, 20_000));
  }

  // Clica em cada produto e junta as notificações de lead novo que aparecerem.
  async function lerNotificacoes() {
    const achados = new Map();
    const total = R.linhasDeProdutos(document).length;
    for (let i = 0; i < total; i++) {
      const produto = R.linhasDeProdutos(document)[i];
      if (!produto) break;
      await abrirProduto(produto);
      for (const m of R.linhasDeMensagens(document)) {
        const lead = R.lerNotificacao(m.texto);
        if (lead && !achados.has(lead.chave)) achados.set(lead.chave, { ...lead, texto: m.texto, produto: produto.rotulo });
      }
    }
    return [...achados.values()];
  }

  // A lista da direita só vale depois que o servidor responde: até lá o site mostra blocos cinza piscando.
  async function abrirProduto(produto) {
    produto.el.click();
    await espera(500);
    await ate(() => !R.carregandoMensagens(document), 15_000, 300);
    await espera(300);
  }

  async function abrirNotificacao(lead) {
    if (!(await irParaNotificacoes())) return false;
    const achar = () => R.linhasDeMensagens(document).find((m) => m.texto === lead.texto);
    // começa pelo produto em que a notificação foi vista
    const rotulos = R.linhasDeProdutos(document).map((p) => p.rotulo).sort((a, b) => (b === lead.produto) - (a === lead.produto));
    for (const rotulo of rotulos) {
      const produto = R.linhasDeProdutos(document).find((p) => p.rotulo === rotulo);
      if (!achar() && produto) await abrirProduto(produto);
      const linha = achar();
      if (!linha) continue;
      linha.el.click();
      return !!(await ate(() => location.pathname.includes("/notification/detail/") && R.raizDoDetalhe(document), 12_000));
    }
    return false;
  }

  async function resultado(lead, estado, detalhe = "", extra = {}) {
    vistos[lead.chave] = { ...vistos[lead.chave], ...extra, estado, tentativas: (vistos[lead.chave]?.tentativas ?? 0) + 1 };
    await falar({ tipo: "resultado", chave: lead.chave, estado, detalhe, extra });
  }

  async function qualificar(lead) {
    if (!vistos[lead.chave]) {
      vistos[lead.chave] = { estado: "recebido", tentativas: 0 };
      await falar({ tipo: "lead", lead: { chave: lead.chave, nome: lead.nome, produto: lead.produto, recebido_em: lead.quando.toISOString() } });
    }
    const jaViuBotao = !!vistos[lead.chave].viuBotao;
    if (!(await abrirNotificacao(lead))) return resultado(lead, "falhou", "Não consegui abrir a notificação do lead.");
    await espera(2500); // a descrição e os botões chegam depois do título

    const raiz = R.raizDoDetalhe(document);
    const botoes = R.botoesQualificar(document, raiz);
    const quadros = raiz?.querySelectorAll("iframe").length ?? 0;
    await capturar("notificacao", raiz, lead, `${botoes.length} botão(ões) Qualificar, ${quadros} quadro(s) externo(s)`);

    if (!botoes.length) {
      // o botão existia e sumiu antes do prazo: alguém qualificou (o robô numa volta anterior ou uma pessoa)
      if (jaViuBotao) return resultado(lead, "qualificado", "O botão Qualificar sumiu da notificação.");
      return resultado(lead, "sem_botao", quadros ? "A notificação tem um quadro externo: o botão pode estar dentro dele." : "");
    }
    if (!config.clicar) return resultado(lead, "aguardando", "", { viuBotao: true });

    // fica anotado antes do clique: se a página trocar, a próxima carga sabe o que estava acontecendo
    vistos[lead.chave].viuBotao = true;
    await falar({ tipo: "vai_clicar", chave: lead.chave, nome: lead.nome });
    const botao = botoes[0];
    if (botao.tagName === "A" && botao.target && botao.target !== "_self") botao.target = "_self"; // nada de abrir outra aba
    botao.scrollIntoView({ block: "center" });
    botao.click();
    await espera(4500);

    await capturar("depois_do_clique", telaInteira(), lead, `Tela em ${ondeEstou()}`);
    await falar({ tipo: "tarefa_feita" });
    const mesmaTela = location.pathname.includes("/notification/detail/");
    if (mesmaTela && !R.botoesQualificar(document, R.raizDoDetalhe(document)).length) return resultado(lead, "qualificado");
    return resultado(lead, "clicado", mesmaTela ? "O botão continua na tela depois do clique." : `A tela foi para ${ondeEstou()}.`);
  }

  // Depois de qualificado, o lead vira card no Pipeline: é lá que estão o telefone e o e-mail.
  async function buscarDados(lead) {
    const falhou = (motivo) => {
      vistos[lead.chave] = { ...vistos[lead.chave], buscas: (vistos[lead.chave]?.buscas ?? 0) + 1 };
      return falar({ tipo: "sem_dados", chave: lead.chave, motivo });
    };
    const pipeline = document.querySelector('aside a[href="/board"]');
    if (!pipeline) return falhou("Não achei o Pipeline no menu.");
    pipeline.click();
    if (!(await ate(() => location.pathname === "/board" && document.querySelector("h3.font-bold"), 20_000))) return falhou("O Pipeline não abriu.");
    await ate(() => R.cardsDoPipeline(document).length, 15_000);
    await espera(1500);

    const cards = R.cardsDoPipeline(document);
    const card = R.escolherCard(cards, lead.nome);
    if (!card) return falhou(`O lead ainda não apareceu entre os ${cards.length} cards do Pipeline.`);
    card.el.click();
    const dados = await ate(() => {
      const d = R.dadosDoCard(document);
      return d && R.mesmoNome(d.nome, lead.nome) ? d : null;
    }, 15_000);
    if (!dados) return falhou("O card do lead não abriu.");
    await espera(1500);
    await capturar("card", dados.raiz, lead, `Coluna ${card.coluna}`);
    if (!dados.telefone) return falhou("O card do lead está sem telefone.");

    vistos[lead.chave] = { ...vistos[lead.chave], entregue: true };
    await falar({
      tipo: "dados", chave: lead.chave,
      dados: { telefone: dados.telefone, email: dados.email, valor: dados.valor ?? card.valor, produto: card.produto ?? lead.produto },
    });
  }
})();
