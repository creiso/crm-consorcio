// Configuração do robô neste perfil do Chrome: apelido, endereço do CRM e segredo.
const campo = (id) => document.getElementById(id);

function desenhar(r) {
  if (!r) return;
  mostrar("crm", situacaoDoCrm(r));
  mostrar("robo", situacaoDoRobo(r));
  if (r.temSegredo) {
    campo("segredo").placeholder = "já salvo (deixe em branco para manter)";
    campo("notaSegredo").textContent = "Só preencha para trocar pelo valor novo de AVAPRO_ROBO_SECRET.";
  }
}

pedir({ tipo: "situacao" }).then((r) => {
  if (!r) return;
  campo("nome").value = r.nome;
  campo("crmUrl").value = r.crmUrl;
  desenhar(r);
}, () => null);

campo("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const botao = campo("salvar");
  botao.disabled = true;
  botao.textContent = "Testando…";
  const r = await pedir({ tipo: "salvar", nome: campo("nome").value, crmUrl: campo("crmUrl").value, segredo: campo("segredo").value }).catch(() => null);
  campo("segredo").value = "";
  if (r?.crmUrl) campo("crmUrl").value = r.crmUrl; // mostra o endereço como ficou (sem /kanban e afins)
  desenhar(r);
  botao.disabled = false;
  botao.textContent = "Salvar e testar";
});

setInterval(() => pedir({ tipo: "situacao" }).then(desenhar, () => null), 5000);
