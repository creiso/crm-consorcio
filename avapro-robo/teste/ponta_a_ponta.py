"""Teste do robô do AvaPro de ponta a ponta, sem tocar no site de verdade nem no CRM de verdade.

Abre um Chromium só para o teste, com a extensão carregada. Tudo que iria para avapro.ademicon.com.br é
respondido pelo site-de-mentira.html, e o CRM é um servidor local que só anota o que o robô contou.

Uso (precisa de Python com playwright e do Chromium dele):  python avapro-robo/teste/ponta_a_ponta.py
"""
import json
import pathlib
import re
import shutil
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

PASTA = pathlib.Path(__file__).resolve().parent
EXTENSAO = PASTA.parent
SITE = (PASTA / "site-de-mentira.html").read_text(encoding="utf-8")
LOGIN = '<!doctype html><title>AVA PRO</title><div id="root"><input placeholder="Matrícula"><input type="password" placeholder="Senha"><button>Entrar</button></div>'
VERIFICACAO = "<!doctype html><title>Um momento…</title><h1>avapro.ademicon.com.br</h1><p>Executando verificação de segurança</p>"
SEGREDO = "segredo-do-teste"

chamadas = []                       # tudo que o robô contou ao CRM de mentira
erros_do_crm = []                   # registro do servidor de mentira
recusadas = []                      # chamadas sem o segredo certo
tela = {"agora": "site"}            # o que o AvaPro de mentira responde: site | login | verificacao
config = {"clicar": True, "intervalo_min": 2}


class Crm(BaseHTTPRequestHandler):
    def _responder(self, status, corpo=None):
        self.send_response(status)
        self.send_header("access-control-allow-origin", self.headers.get("origin") or "*")
        self.send_header("access-control-allow-headers", "authorization, content-type")
        self.send_header("access-control-allow-methods", "POST, OPTIONS")
        self.send_header("content-type", "application/json")
        self.end_headers()
        if corpo is not None:
            self.wfile.write(json.dumps(corpo).encode())

    def do_OPTIONS(self):
        self._responder(204)

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
        if self.path != "/api/avapro/robo" or self.headers.get("authorization") != f"Bearer {SEGREDO}":
            recusadas.append(self.path)
            return self._responder(401, {"error": "não autorizado"})
        chamadas.append(corpo)
        self._responder(200, {"recebidos": [e["id"] for e in corpo.get("eventos", [])], "config": config})

    def log_message(self, formato, *partes):
        erros_do_crm.append(formato % partes)


def eventos(tipo=None):
    vistos, lista = set(), []
    for chamada in list(chamadas):
        for e in chamada.get("eventos", []):
            if e["id"] not in vistos and (tipo is None or e["tipo"] == tipo):
                vistos.add(e["id"])
                lista.append(e)
    return lista


def robo():
    return chamadas[-1]["robo"] if chamadas else {}


def esperar(condicao, segundos, o_que):
    fim = time.time() + segundos
    while time.time() < fim:
        valor = condicao()
        if valor:
            return valor
        esperar.pausa()
    raise AssertionError(f"não aconteceu em {segundos}s: {o_que}\n  robô: {json.dumps(robo(), ensure_ascii=False)}\n"
                         f"  eventos: {[(e['tipo'], e.get('estado') or e.get('momento') or '') for e in eventos()]}\n  {esperar.diagnostico()}")


esperar.diagnostico = lambda: ""
esperar.pausa = lambda: time.sleep(0.25)


def conferir(certo, o_que):
    print(("  ok    " if certo else "  FALHOU ") + o_que)
    if not certo:
        conferir.falhas += 1


conferir.falhas = 0


def main():
    servidor = ThreadingHTTPServer(("127.0.0.1", 0), Crm)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    crm_url = f"http://127.0.0.1:{servidor.server_port}"
    perfil = tempfile.mkdtemp(prefix="avapro-robo-teste-")
    paginas = {"site": SITE, "login": LOGIN, "verificacao": VERIFICACAO}
    foi_para_fora = []

    with sync_playwright() as p:
        contexto = p.chromium.launch_persistent_context(
            perfil, channel="chromium", headless=True,
            # sem endereço nenhum na internet desde o primeiro instante: a extensão abre a aba do AvaPro assim que é
            # instalada, antes de o site de mentira estar ligado (o que o teste responde não depende de DNS)
            args=[f"--disable-extensions-except={EXTENSAO}", f"--load-extension={EXTENSAO}",
                  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        )
        try:
            # nada sai para a internet: o AvaPro é o de mentira e qualquer outro endereço de fora é barrado
            contexto.route("https://avapro.ademicon.com.br/**", lambda rota: rota.fulfill(
                status=403 if tela["agora"] == "verificacao" else 200, content_type="text/html; charset=utf-8", body=paginas[tela["agora"]]))
            contexto.route(re.compile(r"^https?://(?!avapro\.ademicon\.com\.br|127\.0\.0\.1)"), lambda rota: (foi_para_fora.append(rota.request.url), rota.abort()))

            # as chamadas da extensão passam pelo Playwright, que só trabalha enquanto o teste está dentro dele:
            # por isso toda espera do teste é feita por uma página, nunca com time.sleep
            esperar.pausa = lambda: contexto.pages[0].wait_for_timeout(250)
            passos = []  # o que o robô escreve no console da aba dele
            contexto.on("console", lambda m: "robô AvaPro" in m.text and passos.append(m.text.replace("[robô AvaPro] ", "")))
            fundo = contexto.service_workers[0] if contexto.service_workers else contexto.wait_for_event("serviceworker", timeout=20_000)
            extensao = fundo.url.split("/")[2]
            guardado = "chrome.storage.local.get(null).then((s) => JSON.stringify({ ...s, fila: s.fila?.length, segredo: undefined, vistos: Object.values(s.vistos ?? {}) }))"
            esperar.diagnostico = lambda: (f"agora: {time.strftime('%H:%M:%S')}\n  abas: {[(a.url, a.title()) for a in contexto.pages]}\n"
                                           f"  guardado: {fundo.evaluate(guardado)}\n  passos: {passos[-40:]}\n"
                                           f"  chamadas ao CRM: {[[e['tipo'] for e in c.get('eventos', [])] for c in chamadas]}\n  servidor: {erros_do_crm[-25:]}")

            print("1. Configuração da extensão")
            opcoes = contexto.new_page()
            opcoes.goto(f"chrome-extension://{extensao}/opcoes.html")
            opcoes.fill("#nome", "Acesso de teste")
            opcoes.fill("#crmUrl", crm_url)
            opcoes.fill("#segredo", "segredo-errado")
            opcoes.click("#salvar")
            esperar(lambda: "recusou o segredo" in opcoes.inner_text("#crm"), 30, "a tela avisar do segredo errado")
            conferir(len(recusadas) >= 1 and not chamadas, "com o segredo errado o CRM recusa e a tela avisa")
            opcoes.fill("#segredo", SEGREDO)
            opcoes.click("#salvar")
            esperar(lambda: "Ligado ao CRM" in opcoes.inner_text("#crm"), 30, "a tela mostrar que ligou ao CRM")
            conferir(True, "com o segredo certo aparece 'Ligado ao CRM'")

            print("2. Lead novo: avisa, clica em Qualificar e busca o telefone no Pipeline")
            esperar(lambda: eventos("dados"), 120, "o robô entregar os dados do lead")
            lead = eventos("lead")
            conferir(len(lead) == 1 and lead[0]["nome"] == "Maria Teste de Souza" and lead[0]["produto"] == "Imóvel",
                     "avisou um lead só, o que está no prazo (o de 01/11 e o 'já está atendendo' ficam de fora)")
            atraso = abs(time.time() - 600 - time.mktime(time.strptime(lead[0]["recebido_em"][:16], "%Y-%m-%dT%H:%M")) + time.timezone) if lead else 9e9
            conferir(atraso < 120, "a hora de chegada é a que o site mostra")
            resultados = [e["estado"] for e in eventos("resultado")]
            conferir(resultados == ["qualificado"], f"resultado do clique: {resultados}")
            dados = eventos("dados")[0]
            conferir(dados.get("telefone") == "42999060600" and dados.get("email") == "maria.teste@example.com",
                     "telefone e e-mail são os do card do lead (não os da outra Maria)")
            conferir(dados.get("valor") == "R$ 100.000,00" and dados.get("produto") == "Imóvel", "valor e produto do card")
            capturas = eventos("captura")
            momentos = [c["momento"] for c in capturas]
            conferir(momentos == ["notificacao", "depois_do_clique", "card"], f"capturas da tela: {momentos}")
            juntas = " ".join(c["html"] + c.get("resumo", "") for c in capturas)
            conferir(not re.search(r"maria|souza|99906|0600|example\.com|001234", juntas, re.I), "as capturas não levam nome, telefone, e-mail nem matrícula")
            conferir("Qualificar" in capturas[0]["html"] and "Qualificar" not in capturas[1]["html"], "a captura mostra o botão antes do clique e a tela sem ele depois")
            conferir("Lead qualificado" in capturas[1]["html"], "o aviso que o site abre por cima da tela entra na captura")
            conferir("Mover para atendimento" in capturas[2]["html"], "a captura do card mostra o que o Pipeline pede em 'Novo Lead'")
            ordem = [e["tipo"] for e in eventos() if e["tipo"] != "captura"]
            conferir(ordem == ["lead", "resultado", "dados"], f"ordem do que foi contado ao CRM: {ordem}")
            esperar(lambda: robo().get("estado") == "vigiando" and robo().get("olhou_em"), 30, "o robô se dizer vigiando")
            conferir(robo().get("conta") == "CONSULTORIA DE TESTE LTDA" and robo().get("nome") == "Acesso de teste", "o CRM sabe o apelido e a conta logada")
            aba_do_robo = next(a for a in contexto.pages if a.url.startswith("https://avapro.ademicon.com.br"))
            conferir(aba_do_robo.evaluate("localStorage.qualificado") == "sim", "o site de mentira registrou o clique em Qualificar")

            print("3. Na volta seguinte o mesmo lead não é tratado de novo")
            janelinha = contexto.new_page()
            janelinha.goto(f"chrome-extension://{extensao}/popup.html")
            antes = len(chamadas)
            janelinha.click("#agora")
            esperar(lambda: len(chamadas) > antes + 1, 60, "o robô olhar de novo")
            contexto.pages[0].wait_for_timeout(8000)
            conferir(len(eventos("lead")) == 1 and len(eventos("dados")) == 1 and len(eventos("resultado")) == 1, "nenhum aviso repetido")
            conferir("qualificado" in janelinha.inner_text("#leads") and "Vigiando" in janelinha.inner_text("#robo"), "a janelinha mostra o lead qualificado e o robô vigiando")

            print("4. Login caiu: o robô avisa e não digita nada")
            tela["agora"] = "login"
            janelinha.click("#agora")
            esperar(lambda: robo().get("estado") == "deslogado", 60, "o robô perceber a tela de login")
            conferir(aba_do_robo.evaluate("[...document.querySelectorAll('input')].every((i) => i.value === '')"), "os campos de matrícula e senha continuam vazios")

            print("5. Verificação de segurança: o robô avisa e não mexe")
            tela["agora"] = "verificacao"
            janelinha.click("#agora")
            esperar(lambda: robo().get("estado") == "verificacao", 90, "o robô perceber a verificação de segurança")
            conferir(True, "estado 'verificacao' contado ao CRM")

            print("6. Voltou ao normal")
            tela["agora"] = "site"
            janelinha.click("#agora")
            esperar(lambda: robo().get("estado") == "vigiando", 60, "o robô voltar a vigiar")
            conferir(len(eventos("lead")) == 1, "sem lead repetido depois de voltar")
            conferir(not foi_para_fora, f"nada saiu para a internet durante o teste {foi_para_fora[:3]}")
        finally:
            contexto.close()
            servidor.shutdown()
            shutil.rmtree(perfil, ignore_errors=True)

    print("\nTudo certo." if not conferir.falhas else f"\n{conferir.falhas} conferência(s) falharam.")
    return 1 if conferir.falhas else 0


if __name__ == "__main__":
    sys.exit(main())
