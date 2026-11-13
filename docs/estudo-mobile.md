# Estudo de viabilidade: OnionCRM no celular

Feito em 13/11/2026 a partir do código da branch `feat/etapas-e-whatsapp-consultores`. Nada foi implementado. Os prazos são estimativas.

**Conclusão:** viável. O caminho recomendado é transformar o site atual num app instalável (PWA), em TypeScript, com interface própria para celular e telas diferentes para consultor e ADM. Um único app, com o menu montado pelo perfil do login.

## 1. Ponto de partida

| Item | Situação hoje | Efeito no celular |
|---|---|---|
| Site | Next.js 14 + TypeScript na Vercel, banco no Supabase | Já abre no celular; o Dash já é responsivo |
| Perfis | admin, coordenador e vendedor (consultor), validados no servidor (`lib/auth.ts`) | A separação já existe na regra; falta na interface |
| Kanban | 7 colunas, mover por arrastar com o mouse (HTML5 `draggable`) | Arrastar não funciona no toque; só dá para mover pelo seletor dentro do lead |
| Atualização | Kanban consulta a cada 10 s, aviso do AvaPro a cada 20 s | Gasta bateria e dados, e para quando o app fecha |
| Avisos | Som e notificação só com a página aberta | Com o app fechado, não chega nada |
| Instalação | Sem manifesto e sem service worker | Não instala como app, não recebe push |
| Login | Sessão por cookie (`@supabase/ssr`), com Turnstile | Funciona em PWA; em app nativo precisaria ser refeito |

## 2. Tecnologia

| Opção | Linguagem | Reaproveita | Lojas | Push com app fechado | Esforço estimado |
|---|---|---|---|---|---|
| **A. PWA** (recomendada) | TypeScript | ~90% | Não precisa | Android sim; iPhone só instalado na tela inicial (iOS 16.4+) | 2 a 4 semanas |
| B. PWA + Capacitor | TypeScript + casca nativa | ~85% | Sim | Sim, nos dois | A + 1 a 2 semanas |
| C. React Native (Expo) | TypeScript | Só as rotas do servidor | Sim | Sim | 6 a 10 semanas |
| D. Flutter | Dart | Só as rotas do servidor | Sim | Sim | 8 a 12 semanas |
| E. Nativo (Kotlin + Swift) | Duas linguagens | Só as rotas do servidor | Sim | Sim | Não se justifica |

Subir de A para B se os consultores usam iPhone e o push precisa ser confiável, ou se o app tiver de estar nas lojas (Google US$ 25 uma vez, Apple US$ 99 por ano). O código é o mesmo.

## 3. Um app, duas experiências

### Consultor
- **Meus leads:** lista por etapa (abas ou filtro), não quadro; novos e atrasados no topo.
- **Ficha do lead:** botões grandes de Ligar e WhatsApp, follow-up, valor da proposta, mudar etapa.
- **Reunião:** agendar, marcar "feita" ou "não apareceu".
- **Avisos:** lead novo, lead do AvaPro (Qualificado / Perdido na notificação), reunião chegando.
- **Pagamento efetuado:** formulário das cotas, um passo por vez (o mais trabalhoso de adaptar).
- **Meu desempenho:** posição no ranking e vendas do mês.
- **Perfil:** foto, senha, Meu WhatsApp.

### ADM
- **Dashboard:** números do mês, ranking, etapas, AvaPro, filtro por equipe.
- **Leads de todos:** busca, filtro por equipe e consultor, redistribuir lead.
- **Vendas:** lista do mês e status do pagamento.
- **Saúde do sistema:** conector do WhatsApp online, robôs do AvaPro vigiando, IA ligada.
- **Avisos:** conector caiu, robô parou, pedido de senha, venda fechada.
- **Ações rápidas:** ligar/desligar a IA, aprovar pedido de senha, ativar/desativar usuário.

### Coordenador
A visão do ADM limitada à equipe dele, sem "Saúde do sistema" nem ações de usuário.

## 4. Fica só no computador

- Importar e configurar planilhas.
- Configuração da IA e textos do WhatsApp.
- Tela AvaPro completa (capturas, configuração).
- Cadastro completo de usuários e equipes.
- Placar em tela cheia (TV).
- Robô do AvaPro (extensão do Chrome de computador).
- Conector do WhatsApp (roda no notebook do escritório).
- Uso sem internet (risco de um consultor sobrescrever o outro).

## 5. Dificuldades previstas

| # | Dificuldade | Gravidade | Saída |
|---|---|---|---|
| 1 | Push no iPhone só com o app instalado e permissão aceita | Alta | Tela de instalação guiada, ou opção B |
| 2 | Kanban no toque: arrastar não funciona, 7 colunas não cabem | Alta | Lista por etapa + botão "mover para…" |
| 3 | Avisos com o app fechado | Alta | Push pelo servidor: service worker, chaves de push, tabela nova de aparelhos |
| 4 | Bateria e dados com consulta a cada 10 s | Média | Atualizar ao abrir e ao chegar push; intervalo maior |
| 5 | Meu WhatsApp: QR code na própria tela do celular | Média | Parear por código numérico, ou deixar no computador |
| 6 | Formulário de cotas com muitos campos | Média | Um passo por vez, teclado numérico |
| 7 | Dados de clientes no aparelho (LGPD) | Média | Sessão curta, biometria (só B), derrubar sessão ao desativar usuário |
| 8 | Lojas (só B): Apple recusa "site embrulhado" | Média | Recursos nativos reais e conta de desenvolvedor |
| 9 | Login com Turnstile em casca nativa | Baixa | Funciona em PWA; em B precisa de teste |
| 10 | Dependência do notebook do escritório | Baixa | Tela "Saúde do sistema" e push para o ADM |
| 11 | Teste em aparelho real | Baixa | Usuário de teste e 2 ou 3 aparelhos |

## 6. Ordem sugerida

| Fase | Entrega | Estimativa |
|---|---|---|
| 1 | App instalável + menu inferior por perfil + "Meus leads" em lista + ficha do lead adaptada | 1 a 2 semanas |
| 2 | Push (lead novo, AvaPro com Qualificado/Perdido, reunião) | 1 semana |
| 3 | Telas do ADM (leads de todos, saúde do sistema, ações rápidas) | 1 semana |
| 4 | Só se precisar: lojas com Capacitor e biometria | 1 a 2 semanas |

## 7. Perguntas em aberto

1. Os consultores usam mais Android ou iPhone? (decide entre A e B)
2. Precisa estar nas lojas, ou instalar por link serve?
3. O consultor lança pagamento/cotas pelo celular, ou isso fica no computador?
4. O coordenador redistribui leads pelo celular?
