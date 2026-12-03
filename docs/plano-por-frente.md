# Plano por frente — o que vamos fazer em cada parte

Atlas, 03/12/2026, a pedido do dono. **O mesmo trabalho do [`PLANO.md`](PLANO.md), cortado de outro
jeito:** lá por marco (a visão de quem executa), aqui **por frente** — painel admin, app do
passageiro, app do motorista e site, cada um separado e em fases.

As duas visões descrevem o mesmo plano e **não podem divergir**: cada fase aqui diz a que bloco do
`PLANO.md` §2 ela pertence. O inventário de telas abaixo foi lido **do código** em 03/12, não das
fichas de tela — onde as duas discordavam, o código venceu.

Legenda: ✅ existe · 🟡 existe parcial · 🔴 não existe · 🧑 trava em você · ⚖️ trava no advogado

---

# 1. Painel admin (`apps/admin`)

**Hoje: 13 páginas, 8 áreas funcionais.** É a frente mais madura do projeto.

| Área | Estado | Onde |
|---|---|---|
| Login, ativar conta, 2FA, sem-acesso | ✅ | `LoginPage`, `ActivateAccountPage`, `SecuritySettingsPage` |
| Candidaturas de motorista (lista, detalhe, aprovar/recusar) | ✅ | `DriverApplicationsListPage`, `DriverApplicationDetailPage` |
| Fila de documentos e revisão por motorista | ✅ (nunca exercitada com documento real) | `DocumentReviewQueuePage`, `DocumentReviewDriverPage` |
| Usuários e papéis, suspender/reativar motorista | ✅ | `UsersPage`, `SuspendDriverDialog` |
| Corridas ao vivo e linha do tempo da corrida | ✅ (entregue em 03/12) | `ActiveTripsPage`, `TripDetailPage` |
| Configuração de e-mail (SMTP cifrado no banco) | ✅ | `EmailSettingsPage` |

### Painel · Fase 1 — Configuração (bloco 2) · **não espera nada**

A fundação: hoje **nenhum parâmetro de operação muda sem deploy**.

- Tela **Despacho**: tempo de oferta, janela de busca, raio, limite de candidatos, validade da cotação, regras de favorito. Hoje são **constantes no código**.
- Tela **Categorias**: nome, descrição, ordem e **ligar/desligar** (decisão CP1a). As três do D-08/D-09 pedem liberação registrada por você.
- Tela **Integrações**: Mapbox e armazenamento de documentos, com botão de teste e segredo que nunca aparece na tela — só `definido`, `ausente` ou `ilegível`.
- Reaproveita o step-up de reautenticação que a tela de e-mail já usa.

### Painel · Fase 2 — Tarifa e comissão (bloco 4) · 🧑 **decisão 7**

- Tela **Tarifa**: versões (rascunho → publicada → imutável) e o simulador ligado ao cálculo real.
- Tela **Comissão e cancelamento**: as faixas de 20–25% e a taxa de cancelamento, versionadas.
- A rota `POST /fare-tables` **não existe no servidor** e entra aqui.

### Painel · Fase 3 — Segurança e operação ao vivo (bloco 3)

- Tela de **alertas de SOS**: a rota `GET /v1/admin/safety-alerts` já existe, a tela não.
- **Conceder categoria** a um motorista: não existe rota no servidor.

### Painel · Fase 4 — Pagamentos (bloco 7)

- Tela **Pagamentos**: provedor ativo, seletor SANDBOX/PRODUCTION, credenciais cifradas, roteamento de Pix e cartão. **Pode ser construída antes de você escolher o gateway**, com adaptador FAKE.
- Depois da escolha (🧑 D-03): **Financeiro** — ledger, conciliação, estorno, repasse.

### Painel · Fase 5 — Suporte e conformidade (bloco 8 e 9)

- **Suporte e denúncia** (🧑 prazos e quem atende), **bloquear usuário**, **antifraude**, **fila LGPD**, e **auditoria por papel** com teste que confere a linha no `audit_log`.

---

# 2. App do passageiro (`apps/passenger`)

**Hoje: 24 telas reais.** Toda a jornada existe em tela — e é aí que está a pegadinha: **ela existe sem mapa**.

| Jornada | Estado | Tela |
|---|---|---|
| Boas-vindas, entrar, criar conta, código, esqueci e redefinir senha, termos, privacidade | ✅ | `(auth)/*` |
| Início, origem e destino, categoria, confirmação | 🟡 **sem mapa real** | `index`, `destino`, `categoria`, `confirmacao` |
| Corrida (buscando, a caminho, em andamento) | 🟡 **sem mapa real** | `corrida` |
| Viagem concluída e avaliação | ✅ | `concluida` |
| Histórico e detalhe/comprovante | 🟡 (o detalhe lê cache da lista) | `historico`, `historico-detalhe` |
| Perfil, meus dados, configurações, privacidade e termos, sobre, excluir conta | ✅ | `perfil`, `perfil/dados`, `configuracoes`, `excluir-conta` |
| Ajuda e segurança (SOS, compartilhar corrida) | ✅ | `ajuda` |
| **Pagamento / carteira (P12)** | 🔴 **não existe** — nem ficha de tela tem | — |

### Passageiro · Fase 1 — Mapa real (bloco 3) · **em execução agora**

**A lacuna A6, e a mais séria do projeto.** O `@rnmapbox/maps` só existe em `(dev)/mapbox-check.tsx`:
nenhuma tela de produto mostra mapa. Escolher destino sem mapa e acompanhar o motorista sem mapa não
é um app de corrida. Escopo desta fase: escolher origem/destino e acompanhar a corrida.
🧑 Condicionada pela licença do Mapbox (M5-9b).

### Passageiro · Fase 2 — Contato durante a corrida (bloco 3)

- **Chat de texto** pelo WebSocket que já existe (lacuna A9; estava no MVP desde o começo e nunca teve fatia).
- Ligação com número mascarado fica para depois: é serviço pago à parte.

### Passageiro · Fase 3 — Pagamento (bloco 7) · 🧑 **D-03**

- Tela de **meios de pagamento** (Pix e cartão, decisão D-03a) e o pagamento da corrida.
- Comprovante com endpoint próprio: hoje o detalhe do histórico lê cache da lista.

### Passageiro · Fase 4 — Prova em aparelho e polimento (bloco 5)

- A primeira execução em Android real do projeto; os estados de GPS; os ajustes de acessibilidade pendentes (anel de foco em contêiner rolável, P09 a 320 px sem rede).

---

# 3. App do motorista (`apps/driver`)

**Hoje: 26 telas reais**, incluindo o cadastro completo em 5 etapas.

| Jornada | Estado | Tela |
|---|---|---|
| Entrar, criar conta, código, esqueci e redefinir senha, termos, privacidade | ✅ | `(auth)/*` |
| Cadastro: dados, veículo, documento, análise | ✅ (🧑 trava na lista da STTU e no bucket) | `(app)/cadastro/*` |
| Painel do motorista (online/offline) | 🟡 **dado falso em conserto agora** | `(app)/index` |
| Oferta de corrida em tela cheia | ✅ (contador preso ao servidor, com desvio de relógio corrigido) | `oferta` |
| Corrida: a caminho, embarque com PIN, em andamento | 🟡 **sem mapa real** | `corrida` |
| Corrida finalizada | ✅ | `finalizada` |
| Histórico e detalhe | 🟡 (sem rota própria no servidor) | `historico`, `historico-detalhe` |
| Perfil, meus dados, suporte, excluir conta | 🟡 (`GET /v1/me` não existe; "Meus dados" em demonstração) | `perfil`, `suporte` |
| **Ganhos (M11)** | 🔴 **não existe** — nem ficha de tela tem | — |

### Motorista · Fase 1 — Honestidade de tela (bloco 0) · **em execução agora**

- **Tirar o dado falso**: `São Paulo - SP`, `R$ 247,90`, `12`, `4,95`, `92%` fixos no código, fora do modo simulado.
- Trocar "Taxa de aceitação" por **"Tempo online"** (decisão D-17), no mesmo painel.
- `GET /v1/me` no servidor para "Meus dados" deixar de ser demonstração.

### Motorista · Fase 2 — Mapa real e navegação (bloco 3)

- Mapa na corrida em andamento (lacuna A6).
- 🧑 **Decisão 10**: abrir Waze/Google Maps por link, ou navegação dentro do app.

### Motorista · Fase 3 — Ganhos e repasse (bloco 7) · 🧑 **D-03 e decisão 6**

- Tela de **Ganhos** (M11), hoje escondida da barra de abas.
- **A taxa explicada**: mostrar por que esta corrida rendeu 78% e não 75%. É o diferencial nº 1 do mapa de paridade — Uber e 99 não explicam.
- 🧑 Saque: frequência, taxa, valor mínimo e prazo (decisão 6).

### Motorista · Fase 4 — Campo (bloco 5) · 🧑 **conta Expo**

- 10 corridas em ruas de Natal, dois Android (um com economia de bateria agressiva). É o que fecha o M5.

---

# 4. Site (`apps/site`)

**Hoje: fase 1 do pré-lançamento fechada e no ar**, com lista de espera funcionando.

### Site · Fase 1 — Dívidas de acabamento (trilha paralela) · **não bloqueia nada**

- `carrossel-repasse-rapido.jpg` com texto cortado na borda — recortar de `Imagens_Site/`.
- Linha do tempo do "ONDE ESTAMOS" é estática abaixo de 900 px.
- 🧑 Cartão de **motorista favorito** na seção de categorias e os ícones dos cartões, pedidos por você e não feitos.
- 🧑 Recuo do `h1` entre breakpoints (~55 px no desktop por causa do selo).

### Site · Fase 2 — O que nunca foi provado

- Site **nunca aberto** em Android ou iOS real, leitor de tela, Safari ou Firefox.
- Imagem Docker **nunca construída localmente** (não há Docker nesta máquina): o build no servidor é o primeiro teste real.
- Dedup de e-mail e normalização de telefone provados só contra Postgres local.

### Site · Fase 3 — Abertura do cadastro (bloco 6) · 🧑 **decisão 7**

- Publicar as **regras de taxa e repasse** — é o compromisso público de 18/11 e o gate para o cadastro abrir.
- Trocar a lista de espera por cadastro real de motorista.

### Site · Fase 4 — Lançamento (bloco 11)

- Páginas das lojas, conteúdo pós-lançamento, 🧑 aviso de cookies se o advogado disser que precisa.

---

# Como as duas visões se ligam

| Se você quer saber… | Olhe |
|---|---|
| "o que falta no app do motorista?" | este arquivo, seção 3 |
| "o que a equipe faz na semana que vem?" | `PLANO.md` §2, os blocos em ordem |
| "por que o M3 não fecha?" | `PLANO.md` §1 |
| "o que eu preciso fazer?" | `PLANO.md` §3 |
| "qual item exatamente, e onde está escrito?" | `itens-abertos.md` |

**O que não aparece em nenhuma frente, porque não é tela:** o portão de rota sem teste, as migrações,
a camada de configuração no servidor, a retenção agendada, os critérios de carga do M5 e a auditoria.
Está tudo no `PLANO.md`. Uma frente sem servidor é uma tela bonita que não faz nada — foi assim que
cinco regras do plano chegaram a ter tabela, tipo e nenhuma rota.
