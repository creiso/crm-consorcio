// Janelinha do ícone: como o robô deste perfil do Chrome está.
function desenhar(r) {
  if (!r) return;
  document.getElementById("quem").textContent = [r.nome || "Robô sem apelido", r.conta ? `logado como ${r.conta}` : null, `versão ${r.versao}`].filter(Boolean).join(" · ");
  mostrar("robo", situacaoDoRobo(r));
  mostrar("crm", situacaoDoCrm(r));
  document.getElementById("modo").textContent = `${r.config.clicar ? "Clica em Qualificar sozinho" : "Só avisa, não clica em Qualificar"} · olha a cada ${r.config.intervalo_min} min (muda na tela AvaPro do CRM)`;

  const lista = document.getElementById("leads");
  lista.replaceChildren(...r.leads.map((l) => {
    const item = document.createElement("li");
    const detalhe = document.createElement("small");
    item.textContent = l.nome || "Lead";
    detalhe.textContent = `${ESTADO_DO_LEAD[l.estado] ?? l.estado}${l.detalhe ? ` · ${l.detalhe}` : ""}`;
    item.append(detalhe);
    return item;
  }));
}

const botaoAgora = document.getElementById("agora");
botaoAgora.addEventListener("click", async () => {
  botaoAgora.disabled = true;
  botaoAgora.textContent = "Olhando…";
  desenhar(await pedir({ tipo: "olhar_agora" }).catch(() => null));
  botaoAgora.disabled = false;
  botaoAgora.textContent = "Olhar agora";
});
document.getElementById("configurar").addEventListener("click", () => chrome.runtime.openOptionsPage());

const atualizar = () => pedir({ tipo: "situacao" }).then(desenhar, () => null);
atualizar();
setInterval(atualizar, 3000);
