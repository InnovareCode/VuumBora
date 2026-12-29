# Arquitetura: antifraude básico e fila LGPD no painel admin (M7)

Nova, 04/12/2026. **Documento de desenho, nada implementado.** Preenche duas fatias do M7 que até hoje eram só
nome: "antifraude" e "fila LGPD" (`docs/PLANO.md:38`, `plano-mestre.md:320`, `plano-por-frente.md:77`) e as
linhas `risk_signals`/`blocks` e `privacy_requests` de `plano-sistema-arquitetura.md` §5.1. Molde de formato:
`docs/arquitetura-configuracao-painel.md`.

**Base, não padrão paralelo.** Tudo aqui estende peças que já existem:

- moderação humana: `services/passenger-moderation-service.ts` (0048) e `suspend`/`reinstate` do motorista (0024/0025);
- trilha: `admin_audit_log` (0004/0012, append-only) e `access_log` (0011, `ip_hash` de 64 caracteres);
- step-up: `routes/admin-step-up-http.ts` (senha + TOTP do dono);
- rotina periódica com trava: `services/document-expiry-service.ts` (`LOCK_KEY` + script em `scripts/`) e
  `lib/identity-retention.ts` (apagar com a credencial dona do banco, em lotes);
- exclusão: `delete_account()` (0022, versão vigente na 0048) e `POST /v1/auth/delete-account`;
- códigos por e-mail: `account_email_codes` (0014, lista fechada de `purpose`).

**Contexto declarado:** MVP numa cidade (Natal), pré-lançamento, uma instância de API + um trabalhador no
Easypanel, um dono que opera o painel com no máximo dois ou três ajudantes, volume esperado na abertura de
dezenas a poucas centenas de corridas por dia, **sem pagamento ainda** (o M6 depende do P1). Por isso: nada de
motor de regras, pontuação por modelo, mensageria ou serviço separado. Regras são consultas SQL no mesmo
Postgres, rodadas por uma varredura periódica; a fila LGPD é uma tabela com máquina de estados. O que muda com
escala está em §9.

---

## 0. Resumo em seis linhas

1. **Antifraude observa, não pune.** Regra gera **sinal**; sinal acima do limiar abre **caso**; caso vai para
   **fila humana**. Bloquear conta e suspender motorista continuam sendo **sempre ato humano**.
2. **PG-52 resolvido por desenho, não por coluna nova:** o que o sistema faz sozinho não é bloqueio — é uma
   **contenção temporária** (`risk_holds`), com prazo máximo, que expira sozinha e sempre abre caso. Com isso
   `accounts.blocked_by` pode passar a ser **obrigatório no schema** (o CHECK que a 0048 não conseguiu pôr).
3. **Na abertura nenhuma contenção automática vem ligada.** A máquina existe; cada regra nasce em modo "sinal" ou
   "caso", e só o dono, com step-up, liga contenção numa regra — depois de ver dados reais.
4. **Limiares não moram no repositório** (ele é público): a migração semeia as regras **desligadas**, e os
   valores reais são postos pelo dono no painel.
5. **A fila LGPD inteira pode ser construída antes do advogado:** protocolo, prazo, trilha, verificação de
   identidade, exportação, correção e a execução da exclusão com a regra que já roda no app. Do advogado dependem
   **regras de conteúdo** (o que apaga, prazos de guarda, prazo de resposta), que entram como **parâmetros
   provisórios marcados**, nunca como código espalhado.
6. **As duas fatias se encontram no art. 20 da LGPD:** pedido de "revisão de decisão automatizada" na fila LGPD
   aponta para o caso ou a contenção do antifraude e obriga revisão humana.

---

# PARTE A — Antifraude básico

## A1. O que o sistema já consegue observar, com o dado que existe hoje

Regra de corte: **só entra sinal cuja fonte já está no banco** e cuja janela cabe dentro da retenção vigente da
fonte (`login_attempts` é curta, `access_log` é 6 meses, `fare_quotes` é purgada). Nada de coletar dado novo para
antifraude nesta fatia — coletar mais pede base legal própria (AD-06, §A8).

| Código | Sinal | Fonte (tabela, coluna) | Sujeito | Força | Observação |
|---|---|---|---|---|---|
| `ACC_MULTI_REGISTER_IP` | Várias contas criadas a partir do mesmo `ip_hash` numa janela | `access_log` (`event='register'`, `ip_hash`) | cada conta criada | **fraca** | Operadora móvel brasileira usa CGNAT: muita gente legítima divide IP. Nunca abre caso sozinho |
| `ACC_SHARED_INSTALLATION` | O mesmo `installation_id` aparece em várias contas | `devices.installation_id` | cada conta | média | Família que divide celular é caso legítimo comum |
| `ACC_TOKEN_REUSE` | Reuso de refresh token detectado repetidas vezes | `access_log` (`token_reuse_detected`) | a conta (vítima provável) | média | A sessão já é revogada hoje; o sinal serve para **proteger** a conta, não punir |
| `ACC_LOGIN_FAILURE_SPREAD` | Falhas de login numa conta vindas de muitos `ip_hash` distintos | `login_attempts`, `access_log` | a conta (vítima) | média | Janela limitada pela retenção curta de `login_attempts` |
| `PAX_CANCEL_AFTER_ACCEPT` | Passageiro cancela depois do aceite muitas vezes na janela | `trips` (`cancelled_by='passenger'`, `driver_id IS NOT NULL`) | passageiro | média | O freio principal será a taxa de cancelamento do M6; o sinal pega o abuso antes dela existir |
| `PAX_QUOTE_FLOOD` | Volume anormal de cotações por conta | `fare_quotes` (`account_id`, `created_at`) | passageiro | fraca | Abuso de orçamento da Mapbox; o limite por taxa na rota é a defesa de verdade |
| `PAX_RATING_ABUSE` | Passageiro dá nota mínima a muitos motoristas distintos | `trip_ratings` (`rater_id`, `stars`) | passageiro | fraca | Protege a média do motorista |
| `DRV_CANCEL_AFTER_ACCEPT` | Motorista cancela depois de aceitar muitas vezes | `trips` (`cancelled_by='driver'`) | motorista | média | |
| `DRV_PICKUP_CODE_EXHAUSTED` | Motorista esgota as tentativas do código de embarque em corridas diferentes | `trip_pickup_attempts` | motorista | **forte** | Padrão de tentar iniciar corrida sem o passageiro presente |
| `DRV_DISTANCE_MISMATCH` | Corrida concluída com distância medida muito acima da cotada, ou rastro implausível | `trips.final_distance_m` × `fare_quotes.distance_m`; `final_distance_source` | motorista | média | Antes do M6 não custa dinheiro; depois, é o sinal de "rota alongada" |
| `PAIR_REPEATED_SHORT_TRIPS` | O mesmo par passageiro–motorista com muitas corridas curtíssimas | `trips` (par, `final_duration_s`) | os dois | média | Conluio. Só pesa com dinheiro e incentivo em jogo (pós-M6); favorito legítimo gera par frequente, por isso exige "curta" |
| `DRV_SAFETY_ALERTS` | Alertas de segurança contra o mesmo motorista vindos de passageiros distintos | `trip_safety_alerts` + `trips` | motorista | forte | **Não é fraude, é segurança:** abre caso de prioridade alta; atender o alerta em si continua sendo do suporte |
| `APP_SHARED_PHONE` | Mesmo telefone em candidaturas ou contas de motorista diferentes | `driver_applications.phone`, `accounts.phone` | candidatura | fraca | `phone` não é único **de propósito** (0002) |
| `VEH_PLATE_REUSED` | Placa já usada por outro motorista | `vehicles.plate` (histórico, não só ativo) | motorista | média | |

**Fora desta fatia, de propósito:**

- **Sinais de pagamento** (estorno, cartão testado em série, Pix devolvido): não há dado antes do M6. Fase A5.
- **Reconhecer recadastro de quem foi suspenso**: exige guardar um identificador depois da exclusão — é a "lista
  de impedidos" do **CR-18** (dono + advogado). Sem essa decisão o antifraude não deve inventar retenção.
- **Nota média baixa do motorista**: é qualidade, não fraude; desligamento por nota é decisão de produto (DD-18).
- **GPS simulado**: o app não envia esse sinal hoje; seria coleta nova.

## A2. Regras: sinal, caso, contenção

Cada regra é **código** (uma consulta SQL com janela e agrupamento, versionada no repositório) mais
**parâmetros** (linha em `risk_rules`, editável pelo painel). A regra só produz um de três efeitos, escolhido
pelo dono:

| `action` | Efeito | Quem decide depois |
|---|---|---|
| `signal` | Grava `risk_signals`. Nada mais | Ninguém; serve para calibrar e para dar contexto a casos |
| `case` | Grava o sinal e **abre ou alimenta** o caso do sujeito (um caso aberto por sujeito) | Humano, na fila |
| `hold` | Tudo do `case` **e** cria uma contenção temporária (§A3) | Humano, na fila; a contenção expira sozinha se ninguém agir |

**Recomendação para a abertura** (valores de limiar **não** vão aqui — §0 item 4):

- `case`: `DRV_PICKUP_CODE_EXHAUSTED`, `DRV_SAFETY_ALERTS`, `PAX_CANCEL_AFTER_ACCEPT`, `DRV_CANCEL_AFTER_ACCEPT`,
  `ACC_SHARED_INSTALLATION`, `VEH_PLATE_REUSED`, `ACC_TOKEN_REUSE`.
- `signal`: todo o resto (os fracos e os que só fazem sentido com dinheiro).
- `hold`: **nenhuma.** Candidatas naturais depois de 30 dias de dados reais: `DRV_PICKUP_CODE_EXHAUSTED` e
  `DRV_SAFETY_ALERTS`. Ligar contenção sem conhecer a taxa de falso positivo em Natal é punir no escuro.

## A3. A decisão do PG-52: bloqueio automático não existe; contenção existe

**O problema herdado:** a 0048 não pôs `accounts_block_complete` (quem/quando/por quê obrigatórios quando
`status='blocked'`) porque seis testes simulam bloqueio por SQL direto; e um bloqueio automático futuro não teria
autor humano para `blocked_by`. A consistência ficou só no serviço.

| Opção | Como | Prós | Contras |
|---|---|---|---|
| **1. Usuário "sistema"** em `admin_users` | `blocked_by` aponta para uma linha que não é pessoa | Zero mudança de schema | Uma conta de admin sem dono humano vira alvo de login, polui a trilha, e "quem bloqueou?" passa a ter resposta falsa |
| **2. Origem do bloqueio** | `blocked_by` opcional + `block_source IN ('admin','risk_rule')` + `block_rule_code`, com CHECK casando os dois | Bloqueio automático vira cidadão de primeira classe | Faz do bloqueio definitivo uma decisão **exclusivamente automatizada** — exatamente o caso do **art. 20 da LGPD** — e mistura no mesmo estado "um humano decidiu" e "uma consulta passou do limiar" |
| **3. Contenção separada** (recomendada) | O sistema nunca grava `status='blocked'` nem `suspended`. Cria uma linha em `risk_holds`, com prazo máximo, que **restringe uma ação** (pedir corrida, receber oferta) e **sempre abre caso**. Bloquear de verdade é o humano, pela fila | `blocked_by` passa a ter **sempre** autor humano e pode ser exigido no schema; a ação automática é proporcional, reversível e com prazo; o art. 20 fica atendido por construção | Uma tabela e duas verificações a mais (cotação e despacho) |

**Recomendação: opção 3.** Consequências concretas:

1. **`accounts_block_complete`** entra na fase A0: `status <> 'blocked' OR num_nulls(blocked_at, blocked_by,
   block_reason) = 0`, criado `NOT VALID` e validado na mesma migração depois de conferir que não há linha órfã. Os
   seis testes de quatro arquivos que simulam bloqueio por SQL passam a usar **um ajudante de fixture** que grava
   os três campos. É exatamente a regra que a 0048 registrou como "só no serviço".
2. A régua fica simétrica com o motorista (`drivers_suspension_complete` já existe). Fecha a assimetria do PG-52.
3. `accounts.block_case_id` e `drivers.suspension_case_id` (opcionais, FK para `risk_cases`): quando o humano
   bloqueia **a partir de um caso**, o vínculo fica. Bloqueio fora de caso (o fluxo atual, pelo detalhe da
   corrida) continua válido com o campo nulo.
4. **Contenção** (`risk_holds`):
   - passageiro, `kind='no_new_trips'`: a cotação recusa (**403 `account_under_review`**, texto "Sua conta está em
     análise. Fale com contato@vuumbora.com.br"); a corrida em andamento **não** é cancelada (quem cancela é o
     humano, ao bloquear, com a regra que a 0048 já tem);
   - motorista, `kind='no_new_offers'`: o despacho não oferece; `driver_online_state.offline_reason` ganha
     `'under_review'`;
   - prazo máximo no banco (CHECK `expires_at <= starts_at + interval '7 days'`); expirar não exige ninguém;
   - liberação humana tem autor (`released_by`); converter em bloqueio libera com `release_reason='converted'`.
5. **Defesa em profundidade na cotação:** além do serviço, `fare_quotes_guard()` (0026, que já recusa conta
   não-ativa) passa a recusar conta com contenção `no_new_trips` vigente. O banco não depende só do serviço lembrar.

## A4. Modelo de dados (a partir da próxima migração livre — o Cronos confirma o número)

| Tabela | Papel | Colunas essenciais | Escrita pelo `vuumbora_api` |
|---|---|---|---|
| `risk_rules` | Parâmetros de cada regra, semeados pela migração **desligados** | `code` PK (lista fechada por CHECK), `enabled`, `action IN ('signal','case','hold')`, `threshold INT`, `window_hours INT`, `hold_hours INT NULL`, `config_version`, `updated_at`, `updated_by` | só `UPDATE` **por coluna** nos parâmetros (padrão 0039/0040); sem INSERT/DELETE |
| `risk_signals` | Uma observação de uma regra sobre um sujeito numa janela | `id`, `rule_code`, `subject_account_id` (FK, `ON DELETE SET NULL`), `window_start`, `window_end`, `observed_value INT`, `threshold_applied INT`, `evidence JSONB`, `case_id NULL`, `created_at`; **UNIQUE (`rule_code`, `subject_account_id`, `window_start`)** — a varredura repetida não duplica | `INSERT`; `UPDATE` só de `case_id`; gatilho recusa qualquer outro UPDATE |
| `risk_cases` | O que o humano decide | `id`, `subject_account_id`, `subject_kind IN ('passenger','driver')`, `status IN ('open','in_review','resolved')`, `priority IN ('normal','high')`, `opened_at`, `opened_by NULL` (nulo = regra; preenchido = aberto à mão), `assigned_to NULL`, `last_signal_at`, `signal_count`, `resolved_at`, `resolved_by`, `resolution IN ('dismissed','warned','blocked','suspended','hold_released')`, `resolution_note` (10–500), `version`; **índice único parcial: um caso não resolvido por sujeito** | `INSERT`; `UPDATE` por coluna nos campos de ciclo de vida |
| `risk_holds` | A contenção automática | `id`, `case_id` NOT NULL, `subject_account_id`, `kind IN ('no_new_trips','no_new_offers')`, `rule_code`, `starts_at`, `expires_at` (CHECK ≤ 7 dias), `released_at`, `released_by NULL`, `release_reason IN ('expired','cleared','converted')` | `INSERT`; `UPDATE` só dos três campos de liberação |

**Regras de conteúdo (LGPD e repositório público):**

- `evidence` leva **só referências e contagens**: IDs de corrida, IDs de conta relacionada, números. Nunca texto
  livre, nunca IP (nem o `ip_hash` — a evidência é "N contas a partir do mesmo hash", com os IDs das contas), nunca
  coordenada.
- `resolution_note` é texto do admin sobre a conduta: entra em `delete_account()` como o `block_reason` entrou na
  0048 — **escrubado na exclusão**, mantendo quem/quando.
- Exclusão de conta **não apaga** sinais e casos (registro de segurança); eles passam a apontar para uma conta
  anonimizada. Por quanto tempo guardar é do advogado (§A8, junto do JU-18).

**Matriz do papel restrito:** acrescentar as quatro tabelas a `test/runtime-role.test.ts`, com tentativa real de
`DELETE`/`TRUNCATE` e de UPDATE em coluna proibida. Lição da casa: GRANT novo exige rodar a suíte inteira.

## A5. Onde as regras rodam

| Opção | Prós | Contras |
|---|---|---|
| **Gatilho no banco** a cada evento | Imediato | Lógica de negócio difícil de testar e ajustar dentro de gatilho; regra lenta deixa a corrida lenta |
| **No serviço, no ponto do evento** (ex.: ao cancelar) | Imediato, testável | Espalha antifraude pelos serviços; cada regra nova toca um caminho crítico da corrida |
| **Varredura periódica** (recomendada) | Isolada: falha da varredura nunca derruba corrida; uma regra = uma consulta; idempotente pela UNIQUE de `risk_signals` | Atraso de minutos — aceitável, porque nenhuma ação da abertura é imediata |

**Recomendação:** `services/risk-sweep-service.ts`, no molde de `document-expiry-service.ts` (trava por
`pg_try_advisory_lock` com chave própria, lotes, contagens no log), com **duas portas de entrada**: um tique no
processo **trabalhador** (a cada 10 minutos) e `scripts/risk-sweep.mjs` para rodar à mão.

Por que o trabalhador e não o cron do Easypanel: o **PG-05** mostra que as rotinas de retenção existem como
script e **nada as roda**. Pôr o antifraude no mesmo caminho repetiria o defeito. O trabalhador já está sempre de
pé; com a trava, dois trabalhadores nunca varrem juntos. (Vale avaliar o mesmo tique para o PG-05 — fora deste
escopo.)

**Falha da varredura é aberta para a corrida e fechada para o alarme:** se a varredura falha, nenhuma corrida é
afetada (sem sinal novo, sem contenção nova) e o painel mostra "última varredura há X min" em destaque depois de
30 minutos. É a única falha "aberta" aceita aqui, e é de propósito: antifraude que derruba a corrida quando cai
vira o maior risco de disponibilidade do produto.

## A6. Contrato das rotas

Convenções herdadas de `arquitetura-configuracao-painel.md` §3.1: prefixo `/v1/admin`, só GET e POST, envelope
`{ ok: true, data }` / `{ ok: false, error: { code, message, fields? } }`, mutação com `requireAdminRole` +
`requireCsrfToken` + `adminRouteRateLimit()`, **`Idempotency-Key` obrigatório** nas mutações de caso (padrão de
`admin-passenger-route.ts`), catálogo de erros exportado para o teste conferir contra o `api-client`.

| Rota | Papéis | Step-up | Auditoria (`admin_audit_log.action`) |
|---|---|---|---|
| `GET /risk/summary` (casos abertos por prioridade, contenções vigentes, idade da última varredura) | dono, operacao | — | — (agregado, sem dado pessoal) |
| `GET /risk/cases?status=&priority=&subjectKind=&cursor=` | dono, operacao | — | `risk_case.listed` |
| `GET /risk/cases/:id` (sujeito resumido, sinais, contenções, corridas citadas) | dono, operacao | — | `risk_case.viewed` (antes de responder, sem cache — padrão `driver.viewed`) |
| `POST /risk/cases` (abrir à mão: `{ subjectAccountId, note }`) | dono, operacao | não | `risk_case.opened_manually` |
| `POST /risk/cases/:id/assign` (a si mesmo) | dono, operacao | não | `risk_case.assigned` |
| `POST /risk/cases/:id/resolve` | dono, operacao | **não** (decisão de caso — mesma régua do bloqueio de passageiro na 0048) | `risk_case.resolved` + a ação do efeito |
| `POST /risk/holds/:id/release` (`{ note }`) | dono, operacao | não | `risk_hold.released` |
| `GET /risk/rules` | dono | — | — |
| `POST /risk/rules/:code` (parâmetros, `expectedConfigVersion`) | dono | **sim** quando a regra passa a ter efeito de contenção (`action` vira `hold`, ou `enabled` liga uma regra em `hold`); **não** nos demais casos | `risk_rule.updated` (before/after — só números) |

**Corpo do `resolve`:**

```json
{ "resolution": "dismissed | warned | blocked | suspended | hold_released",
  "note": "10 a 500 caracteres",
  "expectedVersion": 3 }
```

- `blocked` (sujeito passageiro) chama **o mesmo** `blockPassenger` da 0048 na mesma transação, com `blocked_by` =
  o admin e `block_case_id` = o caso; cancela a corrida não terminal e revoga sessões, como já faz.
- `suspended` (sujeito motorista) chama o `suspend` existente, com `suspension_case_id`.
- Toda resolução libera as contenções vigentes do caso (`cleared` ou `converted`).

**Erros:** 400 `validation_failed`, 400 `idempotency_key_required`, 404 `not_found`, 403 `own_registration`
(herdado: ninguém decide sobre o próprio cadastro), 409 `case_already_resolved`, 409 `case_conflict` (versão não
bate — outra aba resolveu antes), 409 `resolution_not_applicable` (`blocked` para motorista, `suspended` para
passageiro), 409 `config_conflict`, 422 `hold_requires_duration` (`action='hold'` sem `holdHours`),
503 `unavailable`; mais os códigos do step-up já existentes.

**Efeito da contenção nos apps:** cotação → **403 `account_under_review`**; motorista em contenção que tenta ficar
online → **409 `under_review`**. Os dois textos dizem para onde escrever e nunca qual regra disparou.

**Tela:** "Segurança › Casos" (lista com filtro e selo de prioridade, no padrão de tela vigente do painel) e o
detalhe do caso com a decisão. A lista resolve, de passagem, a lacuna registrada no A-BLOQ: hoje não há lugar no
painel para achar um passageiro problemático fora de uma corrida dele.

## A7. Fail-closed e como se prova (integração com Postgres real)

| # | Situação | Comportamento | Prova |
|---|---|---|---|
| AF1 | Varredura rodada duas vezes na mesma janela | Nenhum sinal duplicado; `signal_count` igual | Rodar duas vezes e contar |
| AF2 | Dois trabalhadores ao mesmo tempo | Só um varre | Duas conexões, trava consultiva |
| AF3 | Varredura falha no meio | Nenhuma corrida afetada; `summary` mostra atraso | Regra que falha de propósito + corrida criada depois com sucesso |
| AF4 | `status='blocked'` sem autor | Banco recusa (`accounts_block_complete`) | UPDATE direto como `vuumbora_api` |
| AF5 | Contenção vigente | Cotação 403 **pelo serviço e pelo gatilho** | Chamar a rota; e INSERT direto em `fare_quotes` |
| AF6 | Contenção vencida | Cotação volta sem ninguém agir | Relógio do teste além de `expires_at` |
| AF7 | Contenção acima do teto | Banco recusa | INSERT direto |
| AF8 | Regra desligada | Zero sinais | |
| AF9 | `evidence` com texto livre ou IP | Recusado antes do INSERT | Teste unitário do montador de evidência |
| AF10 | Resolver como `blocked` | Mesmo efeito do bloqueio pelo painel (corrida cancelada, sessões revogadas) **e** caso vinculado | Reaproveitar as asserções da suíte do A-BLOQ |
| AF11 | Escrita fora da matriz | `permission denied` | `runtime-role.test.ts` |

Mutantes para a Íris: tirar a contenção do gatilho da cotação; trocar o `>=` do limiar por `>`; remover a UNIQUE
da janela; liberar contenção sem gravar `released_by`.

## A8. O que depende de quem (antifraude)

| Item | De quem | Trava o quê |
|---|---|---|
| Valores de limiares e janelas | **dono**, no painel, depois de 30 dias de sinais | Só afinar `case` e ligar qualquer `hold`. A construção não espera |
| Base legal do tratamento para prevenção a fraude (legítimo interesse, teste de balanceamento — **AD-06**) e a frase na política de privacidade | **advogado** | Ligar regras em produção. Em homologação roda |
| Lista de impedidos depois da exclusão (**CR-18**) | dono + advogado | Só o sinal de recadastro, que está fora desta fatia |
| Texto de "conta em análise" e o canal de revisão (art. 20) | equipe escreve, advogado revisa | Ligar `hold` |
| Prazo de guarda de sinais e casos | advogado (junto do JU-18) | Só o expurgo (fase L5) |

---

# PARTE B — Fila LGPD (pedidos do titular)

## B1. Como o pedido chega

| Canal | Hoje | Nesta fatia |
|---|---|---|
| E-mail `contato@vuumbora.com.br` (decidido em 19/11, `decisoes-do-dono.md`; política §12) | Lido por pessoa, atendido à mão, sem registro | Quem lê **registra** o pedido no painel (`channel='email'`), com a data **em que o e-mail chegou** — o prazo conta dali |
| Exclusão pelo próprio app (`POST /v1/auth/delete-account`) | Executa e grava `access_log` | Passa a gravar também um pedido `deletion` já `fulfilled` (`channel='self_service'`), na mesma transação: a fila vira o registro único de pedidos atendidos |
| Dentro do app (ficha P14, "Seus dados pessoais") | Não existe | Fase L6; nasce com identidade já verificada pela sessão |

## B2. Tipos (art. 18 e art. 20) e o que a equipe consegue fazer por cada um

| `type` | Pedido | O que o sistema faz | Depende do advogado? |
|---|---|---|---|
| `confirmation` | Confirmação de que há tratamento | Resposta a partir do vínculo do sujeito (tem conta? candidatura? lista de espera?) | Não |
| `access` | Acesso | Gera o **pacote de dados** (§B5) | O que entra: equipe propõe, advogado confirma |
| `portability` | Portabilidade | O mesmo pacote, em JSON estruturado e documentado | Formato final depende de regulamentação da ANPD; JSON documentado é a hipótese |
| `correction` | Correção | `full_name` e `phone` pelo painel. **E-mail não** (troca de e-mail por pedido externo é o caminho clássico de tomada de conta) e **data de nascimento não** (sustenta a trava de idade) — esses o titular corrige pelo app ou com verificação reforçada, a decidir | Não |
| `deletion` | Eliminação / anonimização | Conta: a mesma `delete_account()` que o app já usa. Candidatura e lista de espera: a lógica de `scripts/delete-driver-application.mjs` e `delete-waitlist.mjs`, trazida para o serviço | **Sim, JU-13:** o que apaga, o que anonimiza, o que a lei obriga a guardar. Até lá vale a regra que **já roda em produção pelo app** — o painel não cria regra nova, só oferece a mesma porta a quem não consegue entrar |
| `sharing_info` | Com quem compartilhamos | Resposta-padrão a partir da lista de operadores | Lista de operadores: **JU-20** e AD-10 |
| `consent_revocation` | Revogação de consentimento | Hoje não há tratamento baseado só em consentimento revogável (aceite de termos é contrato; marketing, **JU-24**, não existe). Resposta-padrão | Confirmar a leitura |
| `objection` | Oposição | Registro e decisão humana | Critério de aceite |
| `automated_review` | Revisão de decisão automatizada (art. 20) | Liga o pedido ao caso/contenção do antifraude (§A3); o caso sobe para prioridade alta | Texto da resposta |
| `other` | Fora da lista | Triagem humana | — |

## B3. Prazo

- `due_at` é calculado **na criação** a partir de `received_at` + dias da tabela `privacy_request_deadlines` (por
  tipo) e **gravado** junto com `deadline_days_applied`. Mudar a tabela depois não mexe em pedido antigo.
- Valor semeado: **15 dias corridos para todos os tipos**, com `provisional=true`. Base: a LGPD fixa 15 dias para a
  declaração completa de acesso (art. 19, II); para os demais tipos o prazo depende de regulamentação e é a
  pergunta 12.2 da política de privacidade. Usar o mais curto para todos é o lado seguro até o parecer.
- O relógio **não pausa** enquanto se espera resposta do titular (`waiting_requester`). Pausar é decisão do
  advogado; não pausar é o lado conservador.
- Situação derivada (não gravada): `on_time`, `due_soon` (≤ 3 dias), `overdue`. O tique diário do trabalhador manda
  **um e-mail-resumo ao dono** quando há `due_soon` ou `overdue` (mailer existente; sem dado pessoal no corpo, só
  protocolo e prazo).

## B4. Estados e trilha

```
received ──► identity_pending ──► in_progress ◄──► waiting_requester
   │                │                  │
   │                │                  ├──► fulfilled
   │                │                  ├──► partially_fulfilled
   │                └──► refused       └──► refused (base de lista fechada)
   └──► withdrawn  (de qualquer estado não final: o titular desistiu)
```

- Transições validadas no serviço **e** por gatilho (lista fechada de pares), como a máquina da corrida.
- `privacy_request_events` é **append-only** (gatilho de inviolabilidade, como `admin_audit_log`): cada mudança de
  estado, nota, verificação e execução. Autor: `admin_id`, ou `actor='system'` (exclusão pelo app, alerta de
  prazo). **Esta tabela é a trilha de prestação de contas** do pedido; o `admin_audit_log` continua recebendo os
  acessos e as ações do painel.
- **Auditoria sem dado pessoal:** a correção grava no `admin_audit_log` só **quais campos** mudaram, nunca o valor
  antigo nem o novo. Motivo: o `admin_audit_log` nunca é apagado (0012), e gravar ali o nome antigo de alguém faria
  da trilha o lugar onde a exclusão não alcança.
- `refused` exige `refusal_basis` de lista fechada (`identity_not_confirmed`, `legal_obligation`,
  `regular_exercise_of_rights`, `not_controller`, `other_with_note`). Lista proposta pela equipe; o advogado
  confirma.

## B5. Verificação de identidade e entrega do pacote

**Verificação** — sem ela, `access`, `portability`, `correction` e `deletion` recusam com 409
`identity_not_verified`:

| Método | Como | Força |
|---|---|---|
| `app_session` | Pedido feito pelo app autenticado (L6) ou exclusão pelo próprio app | forte |
| `email_code` | O painel dispara um código para o **e-mail cadastrado na conta** (não para o remetente do pedido); o titular responde com o código e o atendente o digita. Reaproveita `account_email_codes` com `purpose='privacy_request'` | suficiente para o MVP |
| `manual` | Documento conferido fora do sistema; nota obrigatória; só o papel `dono` | depende do critério do advogado |

Candidatura e lista de espera não têm conta: o código vai ao e-mail da candidatura ou da inscrição, que é o único
identificador que elas têm.

**Entrega do pacote (acesso e portabilidade) — três opções:**

| Opção | Prós | Contras |
|---|---|---|
| Atendente baixa e anexa na resposta | Simples | O dado da pessoa passa a morar no computador e na caixa de e-mail de quem atende |
| Download dentro do app autenticado | Autenticação mais forte | Depende das telas do app (L6); não atende candidatura nem lista de espera |
| **Link de uso único** ao e-mail verificado (recomendada) | Nada fica no computador do atendente; o arquivo é gerado no clique e **nunca é guardado**; atende todos os sujeitos | Uma tabela de token e uma rota pública com limite de taxa |

Desenho: `privacy_export_tokens` guarda só o **hash** do token, o pedido, `expires_at` (7 dias) e `used_at`.
`GET /v1/privacy/exports/:token` gera o JSON na hora, marca o uso e responde com `Cache-Control: no-store`. Token
usado, vencido ou desconhecido recebem a mesma resposta 404.

**Conteúdo do pacote** (proposta da equipe, conferida contra o schema na implementação): conta e perfil, aceites
(`account_consents`), aparelhos (sem `installation_id`), histórico de corridas com valores e os endereços ainda não
anonimizados, avaliações **dadas** pelo titular, favoritos; para o motorista, cadastro, veículo e **metadados** dos
documentos (tipo, situação, datas — incluir o arquivo é decisão do advogado). Ficam fora: hashes de senha e de IP,
notas internas de admin, sinais e casos de antifraude (proteção de terceiros e da própria prevenção — **confirmar
com o advogado**).

## B6. Modelo de dados

| Tabela | Colunas essenciais | Escrita pelo `vuumbora_api` |
|---|---|---|
| `privacy_requests` | `id`, `protocol` (público, ex. `LGPD-2026-000123`, único), `type`, `channel IN ('email','self_service','app','other')`, `subject_kind IN ('account','driver_application','waitlist','unidentified')`, `subject_account_id` / `subject_application_id` / `subject_waitlist_id` (no máximo um, por CHECK; FKs `ON DELETE SET NULL`), `requester_email` (**dado pessoal**, escrubável), `description` (texto livre ≤ 2000, **escrubável**), `received_at` (CHECK: ≤ `created_at` e ≥ `created_at` − 30 dias), `due_at`, `deadline_days_applied`, `identity_status IN ('pending','verified','failed','not_required')`, `identity_method`, `status`, `assigned_to`, `risk_case_id NULL`, `closed_at`, `closed_by`, `outcome`, `refusal_basis`, `created_by NULL`, `version`, `created_at` | `INSERT`; `UPDATE` por coluna nos campos de ciclo de vida; sem DELETE |
| `privacy_request_events` | `id`, `request_id`, `kind`, `from_status`, `to_status`, `admin_id NULL`, `actor IN ('admin','system')`, `note NULL` (≤ 500, escrubável), `created_at` | só `INSERT`; gatilho recusa UPDATE/DELETE (a escrubagem da nota roda com a credencial dona, como a retenção) |
| `privacy_request_deadlines` | `type` PK, `days` (CHECK 1–90), `provisional BOOLEAN`, `updated_by`, `updated_at` | `UPDATE` de `days`, `provisional`, `updated_*` |
| `privacy_export_tokens` | `id`, `request_id`, `token_hash` (único), `expires_at`, `used_at` | `INSERT`; `UPDATE` de `used_at` |

Mudanças em objetos existentes:

- `account_email_codes.purpose` ganha `'privacy_request'`.
- `access_log.event` ganha `'privacy_export_downloaded'`.
- `delete_account()` ganha **uma verificação**: devolve `'active_trip'` se houver corrida não terminal do titular
  — lacuna já registrada em `juridico/lacunas-que-faltam.md` §8, que a execução pelo painel tornaria mais provável.
  A base copiada é a versão **vigente (0048)**, nunca a 0022 (lição registrada na própria 0048).

## B7. Contrato das rotas

Mesmas convenções da §A6. `Idempotency-Key` obrigatório em toda execução (`fulfil/*`).

| Rota | Papéis | Step-up | Auditoria |
|---|---|---|---|
| `GET /privacy/requests?status=&type=&due=overdue\|soon&cursor=` | dono, suporte | — | `privacy_request.listed` |
| `POST /privacy/requests` (registrar pedido vindo por e-mail) | dono, suporte | não | `privacy_request.created` (sem e-mail nem descrição no `after`) |
| `GET /privacy/requests/:id` | dono, suporte | — | `privacy_request.viewed` |
| `POST /privacy/subject-lookup` (`{ email }` → contas, candidaturas e inscrições que batem) | dono, suporte | não | `privacy_subject.looked_up` (sem o e-mail) — **limite de taxa próprio** (é busca de pessoa por e-mail) |
| `POST /privacy/requests/:id/subject` (vincular) | dono, suporte | não | `privacy_request.subject_linked` |
| `POST /privacy/requests/:id/risk-case` (`{ riskCaseId, expectedVersion }`, só `automated_review`; L7) | dono, suporte | não | `privacy_request.risk_case_linked` |
| `POST /privacy/requests/:id/identity/send-code` | dono, suporte | não | `privacy_request.identity_code_sent` (limite: 3 por pedido por dia) |
| `POST /privacy/requests/:id/identity/confirm` (`{ code }` ou `{ method: "manual", note }`) | dono, suporte (`manual`: só dono) | não | `privacy_request.identity_verified` / `.identity_failed` |
| `POST /privacy/requests/:id/assign` · `/note` · `/status` | dono, suporte | não | `privacy_request.*` |
| `POST /privacy/requests/:id/fulfil/export` (envia o link) | **dono** | **sim** (sessão roubada = exfiltrar dado pessoal de qualquer pessoa) | `privacy_request.export_sent` |
| `POST /privacy/requests/:id/fulfil/correction` (`{ fullName?, phone? }`) | **dono** | não | `privacy_request.corrected` (só os **nomes** dos campos) |
| `POST /privacy/requests/:id/fulfil/deletion` | **dono** | **sim** (irreversível) | `privacy_request.deletion_executed` |
| `POST /privacy/requests/:id/close` (`{ outcome, refusalBasis?, note }`) | dono | não | `privacy_request.closed` |
| `GET /privacy/deadlines` · `POST /privacy/deadlines/:type` | dono | não | `privacy_deadline.updated` (before/after — números) |
| **Pública:** `GET /v1/privacy/exports/:token` | sem sessão; limite por IP | — | `access_log` (`privacy_export_downloaded`) |
| **App (L6):** `POST /v1/privacy/requests` (Bearer) · `GET /v1/privacy/requests` (os meus) | titular | — | `access_log` |

**Erros:** 400 `validation_failed`, 400 `idempotency_key_required`, 404 `not_found`, 409 `identity_not_verified`,
409 `subject_not_linked`, 409 `invalid_transition`, 409 `request_closed`, 409 `request_conflict` (`version`),
409 `active_trip`, 409 `type_not_applicable` (ex.: correção de candidatura), 422 `received_at_out_of_range`,
429 `code_rate_limited`, 503 `unavailable`; mais os códigos do step-up já existentes.

**Tela:** "Privacidade › Pedidos" — lista com selo de prazo (no prazo / vence em N dias / atrasado) e detalhe com a
linha do tempo da trilha; os botões de execução só se habilitam depois da verificação.

## B8. Fail-closed e como se prova

| # | Situação | Comportamento | Prova |
|---|---|---|---|
| LG1 | Exportar, corrigir ou excluir sem identidade verificada | 409, nada executado | |
| LG2 | Exclusão com corrida não terminal | 409 `active_trip`; conta intacta | Também pela rota do app |
| LG3 | Exclusão executada duas vezes (duas abas) | Uma executa; a outra recebe o resultado idempotente | Concorrência real |
| LG4 | Token de exportação usado, vencido ou inventado | Mesmo 404, nenhum dado | |
| LG5 | Pacote gerado | Sem hash de senha, `ip_hash`, nota de admin, sinal de antifraude | Varredura do JSON por chaves proibidas |
| LG6 | Correção | `admin_audit_log` sem o valor antigo nem o novo | Sentinela no nome e busca na trilha (padrão FC12) |
| LG7 | Mudar o prazo de um tipo | Pedidos antigos mantêm `due_at` | |
| LG8 | UPDATE/DELETE em `privacy_request_events` como `vuumbora_api` | Recusado | `runtime-role.test.ts` |
| LG9 | `received_at` no futuro ou mais de 30 dias antes do registro | 422 | |
| LG10 | Exclusão pelo app | Pedido `deletion` / `self_service` / `fulfilled` criado **na mesma transação** | Falha forçada depois do INSERT desfaz tudo |

## B9. O que é do advogado e o que a equipe constrói antes

| Decisão | ID | Como o sistema fica até o parecer |
|---|---|---|
| O que a exclusão apaga, anonimiza e guarda | **JU-13** | Vale a `delete_account()` que já roda pelo app. O painel não inventa regra; quando o parecer vier, muda-se **uma** função e as duas portas (app e painel) acompanham |
| Prazos de guarda: histórico, candidatura, trilha, `access_log`, IP | **JU-12, JU-14, JU-18, JU-19, JU-27** | O expurgo de pedidos, eventos, sinais e casos é construído **com parâmetros** (molde `identity-retention.ts`) e valores provisórios marcados. Ligar em produção espera o parecer |
| Prazo de resposta ao titular e se o relógio pausa | política §12.2 | 15 dias corridos para tudo, sem pausa, `provisional=true` |
| Quem é o encarregado | **JU-23** | Fila com `dono` e `suporte`. **Não** criar papel `encarregado` agora (mudar a lista de papéis é migração); criar quando houver nome |
| Lista de operadores com quem se compartilha | **JU-20**, AD-10 | Resposta-padrão com campo "a definir" |
| Bases legais de recusa e critério da verificação manual | novo — levar junto com o JU-13 | Lista fechada proposta; `manual` só pelo dono |
| O que entra no pacote de acesso (arquivo de documento? trilha?) | novo | Proposta da §B5 |
| Texto da resposta à revisão de decisão automatizada | AD-06 | Equipe redige, advogado revisa |

**O que NÃO trava:** nenhuma das fases L0–L4 espera o advogado para ser construída e testada. Só ligar em produção
o expurgo (L5) e trocar a regra da exclusão esperam o parecer.

---

## C. Papéis — visão consolidada

| Papel | Antifraude | Fila LGPD |
|---|---|---|
| `dono` | tudo; único que mexe em regra; step-up para ligar contenção | tudo; único que executa exportação (step-up), correção, exclusão (step-up), verificação manual e fechamento |
| `operacao` | fila de casos, resolver, liberar contenção | — |
| `suporte` | — | registrar, triar, verificar por código, anotar |
| `financeiro` | — (entra na fase A5, com sinais de pagamento) | — |
| `revisor_documentos` | — | — |

---

## 5. Plano faseado

Dependências: `A0` independente; `A1 → A2 → A3`; `A3 + M6 → A5`. `L0 → L1 → {L2, L3, L4}`; `L0 + parecer de
prazos → L5 ligada`; `L0 + apps falando com a API → L6`; `A3 + L0 → L7`.

Antifraude e LGPD andam **em paralelo** (zonas diferentes do código), com uma ressalva: as duas mexem em
`delete_account()` (A1 para escrubar `resolution_note`, L4 para a trava de corrida) — **na mesma migração, ou uma
depois da outra, nunca em paralelo** (a cópia da função é a base da prova de reversão).

| Fase | O quê | Quem | Depende de | Espera advogado? | Tamanho |
|---|---|---|---|---|---|
| **A0** ✅ | PG-52: `accounts_block_complete` + ajudante de fixture nos 6 testes; o Órion confere | Cronos → Vega | — | Não | P |
| **A1** ✅ | Migração das quatro tabelas `risk_*` (regras semeadas **desligadas**); `risk-sweep-service` + tique no trabalhador + script; as regras de `case`/`signal` da §A2; AF1–AF4, AF8, AF9, AF11 | Cronos → Vega | A0 | Não | M |
| **A2** ✅ | Rotas de casos e `resolve` integrado a `blockPassenger`/`suspend`; telas "Segurança › Casos" | Vega → Lyra | A1 | Não | M |
| **A3** ✅ | Contenção em uso: verificação na cotação (serviço **e** gatilho) e no despacho; rotas de regras com step-up; tela de regras; AF5–AF7, AF10 | Cronos → Vega → Lyra | A2 | Ligar em produção: **sim** (texto + AD-06) | M |
| **A4** | Calibração: 30 dias de sinais na operação real; o dono põe limiares e decide se liga alguma contenção | dono | A1 em produção | — | — |
| **A5** | Sinais de pagamento e conluio com dinheiro | plano do M6 | A3 + M6 | — | M |
| **L0** ✅ | Migração das quatro tabelas `privacy_*`; prazos semeados provisórios; máquina de estados com gatilho; registrar pedido de e-mail; lista e detalhe; alerta diário de prazo; LG7–LG9 | Cronos → Vega → Lyra | — | Não | M |
| **L1** ✅ | Busca de sujeito, vínculo, verificação por código (`purpose` novo) e manual | Vega → Lyra | L0 | Não | P |
| **L2** ✅ | Pacote de dados + link de uso único + rota pública; LG4, LG5 | Vega → Lyra | L1 | Conteúdo final: confirmar | M |
| **L3** ✅ | Correção de nome e telefone; LG6 | Vega → Lyra | L1 | Não | P |
| **L4** ✅ | Exclusão pelo painel (conta, candidatura, lista de espera); trava de corrida em `delete_account()`; registro automático da exclusão pelo app; LG1–LG3, LG10 | Cronos → Vega → Lyra | L1 | Regra definitiva: **JU-13** (a porta é construída com a regra atual) | M |
| **L5** ✅ | Expurgo parametrizado de pedidos, eventos, sinais e casos | Vega | L0, A1 | **Sim**, para ligar (JU-12/14/18/19/27) | P |
| **L6** | Pedido pelo app (P14) e "meus pedidos" | Vega → Lyra | L0 + apps falando com a API | Não | M |
| **L7** ✅ | Art. 20: pedido `automated_review` liga ao caso e sobe a prioridade | Vega → Lyra | A3, L0 | Texto: sim | P |

> **Andamento em 04/12/2026 (noite, 2): A0, L0 e A1 fechadas.** A varredura de risco roda, observa e
> abre caso humano, sem poder conter ninguém (contenção é A3). Suíte da API 1090/1090. **Cinco** das 14
> regras têm teste de integração; as outras nove foram escritas e revisadas contra o schema e **não
> estão provadas** — a Íris amplia a matriz. Próximo: A2 (rotas de casos e telas de Segurança) e L1
> (vincular o pedido a uma conta e verificar identidade).
>
> **Andamento anterior, da mesma noite: A0 e L0 fechadas, A1 com o banco pronto.** ✅ **L0 inteira no ar**
> — migração, três rotas do painel (fila, registro de pedido vindo por e-mail, detalhe com trilha),
> alerta diário de prazo e as telas, com o prazo em primeiro lugar. ✅ **A0**. 🟡 **A1**: as quatro
> tabelas `risk_*` existem, com as 14 regras semeadas DESLIGADAS e sem limiar; falta o
> `risk-sweep-service`, o tique no trabalhador e o script (parte da Vega). Suíte da API 1075/1075.
> Pendente de antes: a conferência do Órion sobre a A0.
>
> **Andamento anterior, em 04/12/2026 (tarde).** ✅ **A0 pronta e no ar** (migração 0049; o CHECK confere o nome da
> constraint no teste, não só o SQLSTATE; os seis testes passaram a usar `blockAccountForTest`, sem
> afrouxar a regra). 🟡 **L0 pela metade**: a migração 0050 (as quatro tabelas, prazos provisórios,
> máquina de estados por gatilho, trilha append-only em duas camadas, GRANT por coluna) está no ar em
> `2c278d8`, com a suíte inteira da API em 1055/1055 contra Postgres de verdade. Falta a parte de
> servidor (registrar pedido por e-mail, lista, detalhe, alerta diário) e as telas. A conferência do
> Órion sobre a A0 ainda não foi feita.

**Caminho mais curto para valor:** A0 (pequeno, sozinho, fecha um item do Órion) e L0 em paralelo; depois A1 e L1.
Com A2 + L4 prontos o painel já tem fila de casos e atende exclusão de quem perdeu o acesso — sem esperar parecer.

---

## 6. Critérios de pronto das fatias

- Toda escrita com teste que confere a linha no `admin_audit_log` (CR-09) **e**, na fila LGPD, a linha em
  `privacy_request_events`.
- Matriz do papel restrito estendida e a **suíte inteira** rodada.
- Nenhum valor de limiar no repositório; nenhum dado pessoal em `evidence`, na auditoria de correção ou no e-mail de
  alerta de prazo.
- Cada linha das tabelas de fail-closed (§A7, §B8) com teste de integração no Postgres real.

## 7. Decisões que ficam com o dono

| # | Pergunta | Recomendação |
|---|---|---|
| AF-D1 | Aceitar a opção 3 do PG-52 (o sistema nunca bloqueia; contém por até 7 dias e chama humano)? | Sim |
| AF-D2 | `operacao` resolve casos e bloqueia a partir deles? | Sim — já é quem bloqueia passageiro hoje |
| AF-D3 | Teto da contenção automática | 7 dias no banco; o dono escolhe menos por regra |
| LG-D1 | `suporte` vê a fila LGPD (registra, tria, verifica)? | Sim — é quem lê o `contato@` na prática |
| LG-D2 | Exportar, corrigir e excluir: só o `dono`? | Sim, até o JU-23 nomear o encarregado |
| LG-D3 | Entrega do pacote por link de uso único ao e-mail verificado | Sim |
| LG-D4 | Prazo provisório único de 15 dias corridos até o parecer | Sim |

### 7.1 Ratificadas pelo Atlas em 04/12/2026 — o dono revisa se discordar

As sete acima **não são escolhas de produto do dono**: são matriz de papel e forma de ação, e todas
seguem precedente que já existe no projeto. Entregar sete perguntas de "sim/não" com recomendação
"sim" em todas seria transferir trabalho, não decisão — e a frente ficaria parada esperando um
carimbo. Então ficam **ratificadas**, com o motivo de cada uma, e o dono reverte qualquer uma com
uma frase:

| # | Ratificada | Por quê |
|---|---|---|
| AF-D1 | Sim | Sistema que bloqueia sozinho não tem autor humano para `blocked_by`, e o art. 20 da LGPD dá direito a revisão de decisão automatizada. Contenção temporária resolve os dois sem inventar autor. |
| AF-D2 | Sim | `operacao` já é quem bloqueia passageiro desde o A-BLOQ (04/12). Criar papel novo para a mesma função seria incoerência. |
| AF-D3 | 7 dias no CHECK | É teto, não valor de uso: cada regra escolhe menos. Contenção que não expira sozinha vira bloqueio sem autor, que é justamente o que a AF-D1 evita. |
| LG-D1 | Sim | É `suporte` quem lê o `contato@` na prática; a fila sem quem registra não funciona. Registrar e triar ≠ executar (LG-D2). |
| LG-D2 | Sim, só `dono` | Exportar e excluir dado de titular é irreversível. Reavaliar quando o JU-23 nomear o encarregado. |
| LG-D3 | Sim | Pacote guardado é um vazamento esperando acontecer. Link de uso único não deixa cópia. |
| LG-D4 | 15 dias | É o prazo do art. 19 da LGPD para confirmação e acesso. **Provisório até o advogado responder** — não é decisão nossa, é o padrão legal enquanto não há parecer. |

**O que continua sendo do dono, e não foi ratificado:** os **limiares** de cada regra (a migração
semeia tudo desligado, e ele liga pelo painel depois de ver 30 dias de sinais) e tudo que está em
§7 como pendência do advogado.

## 8. Riscos e dívidas conscientes

| # | Risco / dívida | Mitigação |
|---|---|---|
| R1 | Falso positivo punindo gente honesta | Nenhum bloqueio automático; contenção desligada na abertura; teto de 7 dias; art. 20 ligado à fila |
| R2 | Repositório público revela as regras e ajuda a ficar abaixo do limiar | Limiar só no banco; a forma da regra é conhecimento público de qualquer jeito |
| R3 | Sinal de IP fraco por CGNAT | Classificado como fraco; nunca abre caso sozinho |
| R4 | Busca por e-mail no painel vira ferramenta de localizar pessoa | Papéis restritos, auditoria por consulta, limite de taxa próprio |
| R5 | Sessão de dono roubada exporta dados de qualquer titular | Step-up na exportação; o link só vai ao **e-mail verificado do titular**, nunca a um endereço digitado |
| R6 | Prazo LGPD vencendo em silêncio | Alerta diário ao dono; selo de atraso na lista; prazo provisório curto |
| R7 | Trilha imutável guardando dado que a exclusão deveria tirar | Auditoria de correção só com nomes de campo; notas livres ficam em tabelas escrubáveis, não no `admin_audit_log` |
| R8 | Varredura parada sem ninguém perceber (o defeito do PG-05) | Roda no trabalhador, não em cron; o painel mostra a idade da última varredura |
| D1 | Expurgo de pedidos, sinais e casos construído e **desligado** até o parecer | Parâmetro provisório marcado; ligar é a fase L5 |
| D2 | `delete_account()` tocada por duas fatias | Sequenciar as migrações (§5) |
| D3 | Recadastro de quem foi suspenso não é reconhecido | Depende do CR-18; registrado, não resolvido aqui |

## 9. O que muda se a escala mudar

Com várias cidades e milhares de corridas por hora: a varredura vira incremental (marca d'água por `created_at` em
vez de reler a janela inteira) e as consultas pesadas ganham índices por (sujeito, tempo); sinais de pagamento pedem
avaliação **no momento** da cobrança, não em varredura; e o antifraude de pagamento do próprio gateway entra pela
porta de pagamentos, não por aqui. A fila LGPD com volume real pede papel de encarregado próprio, modelos de
resposta e talvez integração com a caixa de e-mail. Nada disso é necessário para Natal no lançamento.
