# Robô do AvaPro

Extensão do Chrome que fica no PC do escritório, um robô para cada acesso do AvaPro. De tempos em tempos ele:

1. recarrega a aba fixada do AvaPro e lê as notificações;
2. quando aparece **"Lead Fulano, recebido em…"**, avisa a equipe no WhatsApp (pelo chip do CRM);
3. abre a notificação e clica em **Qualificar** (o botão some depois de 4 horas);
4. procura o card do lead no **Pipeline**, lê telefone e e-mail e entrega o lead ao OnionCRM;
5. no CRM o lead cai no Kanban, com o consultor daquele acesso, e a IA manda a primeira mensagem.

O que ele **não** faz, de propósito: não digita matrícula nem senha e não mexe na verificação de segurança do site. Se o login cair ou a verificação aparecer, ele para, avisa no WhatsApp e espera uma pessoa.

## Uma vez só (CRM)

1. No Supabase, rode `supabase/020_avapro.sql`.
2. Crie o segredo do robô e publique o CRM de novo:
   ```bash
   node scripts/novo-avapro-secret.js
   ```
   O valor fica no `.env.local`, na linha `AVAPRO_ROBO_SECRET=`. Na Vercel ela é criada como **Sensível**: aparece na lista, mas ninguém consegue ler o valor por lá.
   Para criar à mão: Vercel → projeto → Settings → Environment Variables → nome `AVAPRO_ROBO_SECRET`, um texto longo e aleatório, só Production, com **Sensitive** marcado.
3. No CRM, abra **AvaPro** e cadastre o WhatsApp de quem recebe os avisos. A primeira mensagem da IA para os leads do AvaPro também é ligada ali.

## Em cada acesso (três vezes)

1. Crie um **perfil do Chrome** só para esse acesso (ícone do perfil, no canto do Chrome, → Adicionar).
2. Nesse perfil, abra `chrome://extensions`, ligue o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e escolha esta pasta (`avapro-robo`).
3. A configuração abre sozinha. Preencha o apelido do acesso (ex.: `Acesso 1 · Maria`), confira o endereço do CRM, cole o segredo e clique em **Salvar e testar**. Tem que aparecer "Ligado ao CRM".
4. O robô abre uma **aba fixada** do AvaPro. Uma pessoa entra ali com a matrícula e a senha desse acesso.
5. No CRM, tela **AvaPro**, o robô aparece como "Vigiando". Escolha ali o consultor que recebe os leads desse acesso.

## No dia a dia

- O PC precisa ficar ligado, sem suspender, com o Chrome dos três perfis aberto. É o mesmo PC do conector do WhatsApp: com ele desligado não sai nem aviso.
- A aba fixada é do robô, ele recarrega essa aba sozinho. Para trabalhar no AvaPro, abra outra aba.
- Quando chegar o aviso "Robô do AvaPro parado", abra o Chrome daquele perfil e entre de novo no AvaPro.
- Para o Chrome abrir sozinho quando o PC liga: `Win + R` → `shell:startup` → crie um atalho para cada perfil com
  `"C:\Program Files\Google\Chrome\Application\chrome.exe" --profile-directory="Profile 1"`.
  O nome da pasta do perfil aparece em `chrome://version`, no fim de "Caminho do perfil".
- O ícone da extensão mostra como o robô está e tem o botão **Olhar agora**.

## O primeiro lead de verdade

O botão **Qualificar** só existe enquanto o lead está no prazo, e não havia nenhum quando o robô foi feito (09/11/2026). Por isso ele procura o botão pelo texto e guarda como a tela estava antes e depois do clique, sem nome, números nem e-mail. Depois do primeiro lead:

- confira no AvaPro se ele foi mesmo qualificado (o aviso do WhatsApp diz o que o robô conseguiu);
- no CRM, tela **AvaPro** → "Como a tela do AvaPro estava" → **Copiar** cada captura e mande para quem cuida do sistema. É com elas que o clique e os passos seguintes são ajustados.

Se preferir ver primeiro e clicar depois, desligue "Clicar em Qualificar sozinho" na tela AvaPro: o robô só avisa, e entrega o lead ao CRM assim que alguém qualificar.

## Para quem mexe no código

- `regras.js`: como reconhecer a notificação e ler as telas do site. Se o AvaPro mudar, o ajuste é aqui.
- `pagina.js`: o que o robô faz na aba dele. `fundo.js`: relógio, fila e conversa com o CRM (`/api/avapro/robo`).
- Testes das regras: `node --test avapro-robo/regras.test.js`.
- Depois de mudar um arquivo, clique em recarregar na extensão em `chrome://extensions`, em cada perfil.
