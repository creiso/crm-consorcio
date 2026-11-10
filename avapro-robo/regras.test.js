// Uso: node --test avapro-robo/regras.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("./regras.js");

test("reconhece a notificação de lead novo nos dois formatos do site", () => {
  const a = R.lerNotificacao("Lead Maria de Souza, recebido em 01/11/2026 as 08:52");
  assert.equal(a.nome, "Maria de Souza");
  assert.deepEqual([a.quando.getFullYear(), a.quando.getMonth(), a.quando.getDate(), a.quando.getHours(), a.quando.getMinutes()], [2026, 10, 1, 8, 52]);
  const b = R.lerNotificacao("Atenção lead recebido: Maria  de Souza para sua matricula 001234 em 01/11/2026 as 08:52");
  assert.equal(b.chave, a.chave); // o mesmo lead, escrito de dois jeitos, não é tratado duas vezes
});

test("as outras notificações não são lead para qualificar", () => {
  for (const texto of [
    "Atenção lead expirado: Maria de Souza para sua matricula 001234 em 01/11/2026 as 12:52",
    "Lead MARIA DE SOUZA que você já está atendendo gerou uma nova oportunidade",
    "Você recebeu uma venda de Lar de um de seus candidatos do prévias",
    "A primeira parcela do(s) contrato(s) de n° 1100000000 acabou de ser paga via pix.",
  ]) assert.equal(R.lerNotificacao(texto), null, texto);
});

test("só abre notificação que ainda pode ter o botão", () => {
  const agora = new Date(2026, 10, 1, 10, 0).getTime();
  const quando = (h, m = 0) => new Date(2026, 10, 1, h, m);
  assert.equal(R.noPrazo(quando(8, 52), agora), true);
  assert.equal(R.noPrazo(quando(5, 30), agora), false);      // passou das 4 horas
  assert.equal(R.noPrazo(quando(12, 50), agora), true);      // hora do site 3 h à frente da do PC
  assert.equal(R.noPrazo(new Date(2026, 9, 31, 10, 0), agora), false);
});

test("o que fazer com o lead conforme o que já aconteceu", () => {
  assert.equal(R.proximoPasso(undefined), "abrir");
  assert.equal(R.proximoPasso({ estado: "aguardando", tentativas: 30 }), "abrir"); // clique desligado: confere a cada volta
  assert.equal(R.proximoPasso({ estado: "sem_botao", tentativas: 1 }), "abrir");
  assert.equal(R.proximoPasso({ estado: "sem_botao", tentativas: 2 }), "nada");
  assert.equal(R.proximoPasso({ estado: "clicado", tentativas: 4 }), "nada");
  assert.equal(R.proximoPasso({ estado: "qualificado" }), "buscar_dados");
  assert.equal(R.proximoPasso({ estado: "qualificado", buscas: 4 }), "nada");
  assert.equal(R.proximoPasso({ estado: "qualificado", entregue: true }), "nada");
});

test("o botão é Qualificar, nunca Desqualificar", () => {
  assert.equal(R.ehQualificar(" Qualificar "), true);
  assert.equal(R.ehQualificar("QUALIFICAR LEAD"), true);
  assert.equal(R.ehQualificar("Desqualificar"), false);
  assert.equal(R.ehQualificar("Leads qualificados"), false);
  assert.equal(R.ehQualificar("Qualificar é o primeiro passo para atender bem o cliente que chegou"), false);
});

test("nome, e-mail e números não saem na captura da tela", () => {
  const limpo = R.mascarar("Lead José da Silva, jose.silva@gmail.com, (42) 99906-0600, CPF 123.456.789-09", ["José da Silva"]);
  assert.equal(limpo, "Lead NOME da NOME, EMAIL, (00) 00000-0000, CPF 000.000.000-00");
  assert.equal(R.mascarar("JOSE confirmou", ["José da Silva"]), "NOME confirmou");
  assert.equal(R.caminhoSeguro("/board?crm=653bae4aa4c2890007a94e51&person=abc", "https://avapro.ademicon.com.br/x"), "/board?crm&person");
  assert.equal(R.caminhoSeguro("https://wa.me/5542999060600", "https://avapro.ademicon.com.br/x"), "wa.me/{n}");
  assert.equal(R.caminhoSeguro("/notification/detail/6ae728080dd4a8f560da1e15", "https://avapro.ademicon.com.br/x"), "/notification/detail/{id}");
});

test("telefone do card", () => {
  assert.equal(R.lerTelefone("(41) 99813-4656"), "41998134656");
  assert.equal(R.lerTelefone("joao@gmail.com"), null);
  assert.equal(R.lerTelefone("R$ 100.000,00"), null);
});
