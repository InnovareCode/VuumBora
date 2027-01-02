# Contrato do M6 — pagamento da corrida (neutro de provedor)

**Autora:** Nova · **Data:** 02/01/2027 · **Situação:** proposta para o Atlas e o dono

Este documento é o contrato que Cronos, Vega e Lyra seguem para construir a cobrança **antes** de o
dono escolher o gateway (D-03). Tudo aqui roda contra o provedor simulado (`FAKE`). Quando o gateway
for escolhido, entra **um adaptador** novo e a tela de conta de recebimento do motorista; o resto não
muda.

O que já foi decidido e este documento **não reabre**:

- **D-03a:** só Pix e cartão. Dinheiro fica de fora (`docs/decisoes-do-dono.md`, seção "Pagamento").
- **Decisão 5:** o provedor tem de ter split nativo. O dinheiro do motorista não passa pela conta da
  VuumBora.
- **D-06:** o preço é fechado na cotação. A cobrança usa o valor da cotação, nunca a medição.
- **Decisão 15:** cancelamento sem taxa no lançamento. A estrutura existe, e o valor é zero.
- **D-03 (desenho):** o split vai ao gateway como **valor fixo em centavos calculado por nós**, nunca
  como percentual do gateway (`docs/decisao-gateway-pagamento.md` §2 e §9).
- **Configuração pelo painel:** fronteira Q1-Q3, gateway sem variável de ambiente, guarda de
  ambiente simétrica (`docs/arquitetura-configuracao-painel.md` §2.3, §3.4 e §6).

Regras que valem em todo o documento:

1. **Nenhum dado de cartão no nosso servidor.** O número do cartão é digitado num componente do
   provedor, dentro do app, e vira um token de uso único. O servidor só recebe esse token e o troca
   por um identificador de cartão guardado no provedor. Guardamos só o que aparece na tela: bandeira,
   quatro últimos dígitos e validade.
2. **Dinheiro é inteiro em centavos**, e o nome do campo diz (`amountCents`).
3. **O webhook nunca decide nada sozinho.** Ele diz "olhe o pagamento X". Quem decide consulta o
   provedor com a nossa credencial e compara com o valor gravado (FC10).
4. **O repositório é público:** nenhum percentual de comissão aparece aqui, em teste ou em exemplo.
   Os exemplos usam `commission_bp` simbólico (`X`) ou valores que não correspondem a nenhuma faixa
   real.

---

## 0. Contexto e hipóteses

| Item | Hipótese (declarada) | Efeito no desenho |
|---|---|---|
| Escala | Até ~1.000 corridas/dia em Natal, um servidor Easypanel (hipótese do `plano-sistema-arquitetura.md`) | Postgres como fila e livro-caixa; nada de serviço separado de pagamento |
| Maturidade | MVP, beta fechado Android | Um provedor por família, conciliação diária, sem saque sob demanda |
| Equipe | Squad pequena, sem prazo fixado (D-02 aberta) | Fatias pequenas, a maioria sem depender do dono |
| Ticket | R$ 15 a R$ 30 | O custo do Pix domina; a escolha do gateway é do dono |

---

## 1. Estado atual do código (conferido em 02/01/2027)

### 1.1 O que já existe

| Peça | Onde | O que faz hoje |
|---|---|---|
| Porta do gateway | `apps/api/src/payments/port.ts:25-30` | Só `testConnection()`. O comentário (linhas 6-7) adia cobrança, estorno e webhook para F5/F6 |
| Vocabulário | `apps/api/src/payments/vocabulary.ts:15` e `:17` | `ProviderId` (`MERCADO_PAGO`, `PAGARME`, `EFI`, `FAKE`) e `PaymentEnvironment`. O corte de escopo está explicado nas linhas 6-11 |
| Registro | `apps/api/src/payments/registry.ts:22-32` | Só o `FAKE` está registrado, declarando Pix e cartão |
| Adaptador simulado | `apps/api/src/payments/adapters/fake.ts:15-27` | Teste de conexão determinístico, com valor sentinela para credencial recusada |
| Escolha do provedor para cobrar | `apps/api/src/payments/gateway-config.ts:106-155` | `providerForCharge` falha fechado em FC1, FC2, FC5, FC7 e FC8, com a guarda de ambiente nos dois sentidos (linhas 141-147). **Ainda não tem consumidor** |
| Configuração no painel | `apps/api/src/routes/admin-payment-settings-route.ts:54-137` + `apps/admin/src/pages/PaymentSettingsPage.tsx` | Cadastrar credencial, testar conexão, rotear Pix e cartão. Leitura por `dono` e `financeiro` (linha 30) |
| Tabelas do gateway | `apps/api/migrations/0041_create_payment_gateway_settings.sql:28-72` | `payment_gateway_configs` (uma linha por provedor, segredo cifrado) e `payment_settings` (Pix e cartão, `NONE` por padrão) |
| Comissão versionada | `apps/api/migrations/0044_create_platform_fee_versions.sql:20-52` | `platform_fee_versions` e `platform_fee_rates` (`commission_bp` e `cancellation_fee_cents` por categoria). Nenhuma versão semeada. A linha 12 já reserva `trips.platform_fee_version_id` para o M6 |
| Rotas da comissão | `apps/api/src/routes/admin-platform-fee-route.ts:57` e `:69` | Listar e publicar versão (só o dono) |
| Corrida sem cobrança | `apps/api/migrations/0027_create_trip_core.sql:145` (`billing_mode`, padrão `unbilled`) e `:164` (`final_price_cents`) | O banco já distingue corrida cobrada de não cobrada |
| Pedido da corrida | `apps/api/src/trips/passenger-service.ts:67-69` e `:102` | Só aceita `paymentMethodId = 'test'` e grava `billingMode: 'unbilled'`. A validação do corpo está em `passenger-route.ts:106` |
| Fim da corrida | `apps/api/src/trips/driver-service.ts:188-189` | Grava `final_price_cents` = preço da cotação (D-06) |
| Ganho do motorista | `apps/api/src/trips/driver-summary-service.ts:6-9` | Mostra `final_price_cents` **sem** descontar comissão, e avisa que o M6 troca a fonte no resumo e no histórico ao mesmo tempo |
| Recibo | `apps/api/src/trips/passenger-route.ts:142` (`GET /v1/trips/:id/receipt`) | Existe, sem bloco de pagamento |
| Fila de trabalhos | `apps/api/migrations/0027_create_trip_core.sql:501` + `apps/api/src/jobs/types.ts:9` | Só `dispatch`, `expire_offer`, `search_timeout` |
| Papel financeiro | `apps/api/src/domain/admin.ts:15` | O papel `financeiro` já existe |
| Status antigo | `packages/domain/src/index.ts:85` | `PaymentStatus = pending \| authorized \| declined \| refunded`. Fica obsoleto com a §4 |
| Formas de pagamento no app | `apps/passenger/src/data/paymentMethods.ts:7-11` + `apps/passenger/app/(app)/confirmacao.tsx:304-313` | Com a API real, só "Pagamento de teste". Pix e cartão aparecem apenas no simulador, marcados como demonstração |
| Menu do painel | `apps/admin/src/nav/adminNav.ts:158` (Pagamentos) e `:177` (Comissão) | Configuração, sem financeiro operacional |

### 1.2 O que falta

- Cobrança de verdade: criar, autorizar, capturar, cancelar e estornar.
- Tabelas de pagamento, estorno, caixa de entrada do webhook, livro-caixa e conciliação.
- Rota pública do webhook (`POST /v1/payments/webhooks/:provider`, já prevista no
  `arquitetura-configuracao-painel.md` §3.3) e o trabalho que consulta o provedor.
- Cartão salvo do passageiro e conta de recebimento do motorista (`driver_payment_accounts`, F5).
- Carimbo da comissão na corrida (`trips.platform_fee_version_id`).
- Regras de falha: Pix não pago, cartão recusado, captura que falha, estorno sem saldo do motorista.
- Telas: forma de pagamento real, Pix para pagar, falha, pendência, recibo, ganho líquido, financeiro
  no painel.

---

## 2. A decisão central: quando a cobrança nasce

O split precisa saber **quem é o motorista** no momento em que a cobrança é criada: nos três
candidatos comparados, a divisão é informada na criação ou na autorização do pagamento, e não depois.
Como o contrato precisa funcionar com qualquer um deles, ele parte do denominador comum: **a cobrança
só nasce quando já existe motorista.**

| Opção | Como funciona | A favor | Contra |
|---|---|---|---|
| **A. No aceite, paga antes do embarque** (recomendada) | O motorista aceita, e o trabalho `payment_create` cria o Pix (ou autoriza o cartão) já com o split. O passageiro paga o Pix enquanto o motorista vem. A corrida **só começa** com o Pix pago ou o cartão autorizado. O cartão é capturado ao terminar | Funciona com qualquer gateway. A corrida nunca começa sem dinheiro garantido. A máquina de estados da corrida não muda | Se o motorista desistir depois de o Pix ser pago, é preciso estornar e gerar outro Pix para o próximo motorista (raro, mas existe) |
| B. Antes da busca | Paga ao pedir, e a busca começa com o pagamento confirmado | Passageiro sem pagamento não ocupa motorista | O motorista ainda não é conhecido, então o split não tem destino. Só daria certo num gateway que aceite definir o recebedor depois, e isso não está confirmado em nenhum candidato |
| C. No fim | Cobra quando a corrida termina | Nenhum estorno por troca de motorista | Pix no fim depende de o passageiro pagar depois de descer. O risco de calote cai todo no motorista |

**Recomendação: opção A.** Ela é a única que não depende de uma capacidade que ainda não confirmamos
em nenhum provedor. Ela também mantém `state_seq` só para estado da corrida (regra do PP-12): o
pagamento tem situação e sequência próprias (§4).

Consequências da opção A:

- `POST /v1/trips` **não** chama o provedor. Ele valida a forma escolhida, confere se não há
  pendência e carimba a comissão. A busca começa na hora, como hoje.
- `POST /v1/driver/trips/:id/start` passa a recusar com `409 payment_not_ready` enquanto o pagamento
  não estiver `confirmed` (Pix) ou `authorized` (cartão).
- O código de embarque continua como está. Ele resolve outra coisa, que é a pessoa certa entrar no
  carro certo.

---

## 3. A porta de pagamento

Evolução de `apps/api/src/payments/port.ts`. As regras de fronteira do
`arquitetura-configuracao-painel.md` §3.4 continuam valendo e viram teste de arquitetura: SDK de
fornecedor só dentro de `payments/adapters/`; nenhum `if (provider === 'X')` fora do registro; o
adaptador não conhece corrida, livro-caixa nem comissão.

```ts
// Tudo em centavos. Nenhum método lança por falha esperada: o desfecho é tipado.
interface PaymentProvider {
  readonly id: ProviderId;
  readonly environment: PaymentEnvironment;

  testConnection(): Promise<ConnectionTestResult>;                       // já existe

  // Pagador e cartão salvo (o número do cartão nunca passa por aqui: só o token de uso único do SDK).
  customers: {
    ensureCustomer(payer: PayerRef): Promise<Outcome<{ customerRef: string }>>;
    saveCard(customerRef: string, oneTimeCardToken: string): Promise<Outcome<SavedCardView>>;
    removeCard(customerRef: string, cardRef: string): Promise<Outcome<void>>;
  };

  // O motorista como recebedor. O formato do cadastro muda por gateway (OAuth, conta bancária, KYC).
  recipients: {
    startOnboarding(driver: RecipientRef): Promise<Outcome<{ actionUrl: string | null }>>;
    getStatus(recipientRef: string): Promise<Outcome<{ status: RecipientStatus }>>;
  };

  pix?: {
    createCharge(intent: ChargeIntent): Promise<CreateOutcome<PixChargeView>>;
    cancelCharge(paymentRef: string): Promise<Outcome<void>>;             // Pix ainda não pago
  };
  card?: {
    authorize(intent: ChargeIntent & { cardRef: string; customerRef: string }): Promise<CreateOutcome<CardAuthView>>;
    capture(paymentRef: string, amountCents: number, idempotencyKey: string): Promise<Outcome<void>>;
    void(paymentRef: string, idempotencyKey: string): Promise<Outcome<void>>;
  };

  getPayment(paymentRef: string): Promise<Outcome<ProviderPaymentView>>;
  findByExternalReference(externalReference: string): Promise<Outcome<ProviderPaymentView | null>>;
  refund(paymentRef: string, amountCents: number, idempotencyKey: string): Promise<RefundOutcome>;

  // Só confere assinatura e extrai a referência. NUNCA devolve "aprovado".
  readNotification(rawBody: Buffer, headers: Readonly<Record<string, string>>): NotificationCheck;

  listSettlements(range: { fromIso: string; toIso: string }): Promise<Outcome<readonly SettlementLine[]>>;
}

interface ChargeIntent {
  amountCents: number;             // = platformFeeCents + driverShareCents (conferido antes de chamar)
  platformFeeCents: number;        // calculado por nós (§5.2); o adaptador traduz para o campo do gateway
  driverShareCents: number;
  recipientRef: string;            // conta do motorista no provedor
  externalReference: string;       // payments.id
  idempotencyKey: string;          // payments.idempotency_key (§6.2)
  description: string;             // "Corrida VuumBora", sem endereço
  payer: PayerRef;                 // conta do passageiro: só identificador e e-mail; sem CPF até o contador responder
  expiresInSeconds?: number;       // Pix
}

type Outcome<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'refused'; reason: GatewayRefusal }   // o provedor disse não; não adianta repetir igual
  | { kind: 'unknown' };                           // rede, tempo esgotado, resposta estranha: pode ter acontecido

// Criar é o único caso em que "unknown" exige procurar antes de repetir.
type CreateOutcome<T> = Outcome<T>;

type ProviderPaymentStatus =          // o que o provedor diz (já previsto no §3.4 da configuração)
  'pending' | 'authorized' | 'confirmed' | 'in_review' | 'refused' | 'cancelled' | 'refunded' | 'unknown';

type GatewayRefusal =
  'card_declined' | 'insufficient_funds' | 'card_expired' | 'fraud_suspected' |
  'recipient_not_ready' | 'invalid_request' | 'other';
```

Regras da porta:

- **`unknown` na criação:** o pagamento fica `created` e o trabalho `payment_sync` chama
  `findByExternalReference`. Só se o provedor responder "não existe" é que se repete a criação, com a
  **mesma** chave de idempotência. Isso impede cobrança em dobro.
- **Ambiente carimbado:** estorno, consulta e webhook usam `provider` e `environment` gravados no
  pagamento (`providerOfPayment`), nunca o roteamento do momento. Desligar a cobrança nova não impede
  estornar (FC11).
- **`FAKE` nunca em instância de produção:** além da guarda de ambiente que já existe, o registro
  recusa `FAKE` quando `NODE_ENV=production`, com teste próprio.

---

## 4. Situação da cobrança

Tabela de transições, no domínio (`packages/domain`), testada sem banco. Transição é `UPDATE`
condicional (`WHERE status = ANY(:de)`), como o aceite da corrida.

```
                  ┌──────────► refused ──(passageiro troca a forma)──► novo pagamento
created ──► pending (Pix) ──────────► confirmed ──► partially_refunded ──► refunded
   │    └─► authorized (cartão) ──► confirmed       └──────────────────────► refunded
   │            │   └──► capture_failed ──(passageiro paga a pendência)──► novo pagamento
   │            └──► voided
   ├──► expired (Pix vencido)         pending ──► cancelled (Pix cancelado antes de pagar)
   └──► in_review ──► authorized | confirmed | refused
```

| Situação | Significado | Corrida pode começar? | Terminal? |
|---|---|---|---|
| `created` | Gravado por nós, ainda sem resposta do provedor | Não | Não |
| `pending` | Pix gerado, esperando pagamento | Não | Não |
| `in_review` | Antifraude do provedor analisando | Não | Não |
| `authorized` | Cartão com valor reservado | **Sim** | Não |
| `confirmed` | Pix pago ou cartão capturado | **Sim** | Não (pode ser estornado) |
| `refused` | Recusado pelo provedor | Não | Sim |
| `expired` | Pix venceu sem pagamento | Não | Sim |
| `cancelled` | Pix cancelado antes do pagamento | Não | Sim |
| `voided` | Reserva do cartão desfeita | Não | Sim |
| `capture_failed` | Corrida terminou e a captura falhou | — | Sim (vira pendência do passageiro, §8) |
| `partially_refunded` | Estorno parcial confirmado | — | Não |
| `refunded` | Estornado por inteiro | — | Sim |

Regras:

- **Só `confirmed` e `authorized` liberam o início** da corrida, e só `confirmed` gera lançamento de
  receita no livro-caixa.
- **`unknown` do provedor nunca muda a situação.** O trabalho tenta de novo com recuo.
- Cada mudança incrementa `payments.status_seq` e emite `pg_notify` no canal que o socket já escuta,
  com o tipo `payment_changed`. O app recebe o aviso e lê `GET /v1/trips/:id/payment`, seguindo o
  "o socket avisa, o REST é a verdade".

---

## 5. Livro-caixa em centavos

### 5.1 Princípios

- **Partidas dobradas, só inclusão.** Cada fato gera um lançamento com duas ou mais linhas cuja soma
  é zero. Sinal positivo é débito e negativo é crédito. O saldo é sempre uma soma, nunca um campo
  editável.
- **Nada se corrige editando.** Erro é corrigido com lançamento novo que o desfaz, com motivo.
- **Idempotência no próprio lançamento:** `ledger_journals.idempotency_key` é único. O mesmo webhook
  chegar 10 vezes gera um lançamento, porque a chave é `payment:<id>:confirmed`, não o evento.

### 5.2 Cálculo do split

Feito **uma vez**, quando a cobrança é criada, e gravado no pagamento:

```
commission_bp      = platform_fee_rates da versão carimbada em trips.platform_fee_version_id, categoria da corrida
platform_fee_cents = floor(amount_cents × commission_bp / 10000)      // arredonda a favor do motorista
driver_share_cents = amount_cents − platform_fee_cents
```

- A versão da comissão é carimbada **no pedido** (`POST /v1/trips`), junto com a cotação. Publicar
  comissão nova durante a corrida não muda o que já foi pedido.
- Sem versão publicada para a cidade e a categoria, o pedido cobrado é recusado com
  `503 payment_unavailable` (falha fechada). Corrida cobrada sem comissão definida não existe.
- Teste de propriedade: para todo `amount_cents` de 0 a 1.000.000 e `commission_bp` de 0 a 5.000,
  `platform_fee_cents + driver_share_cents = amount_cents` e nenhum dos dois é negativo.

### 5.3 Contas

| Conta | Por motorista? | O que representa |
|---|---|---|
| `gateway_clearing` | Não | Dinheiro que está no provedor, por provedor e ambiente (é o que se concilia) |
| `driver_payable` | Sim | O que o motorista tem a receber pelo split |
| `driver_receivable` | Sim | O que o motorista deve à plataforma (estorno sem saldo, §8.4) |
| `platform_revenue` | Não | Comissão da VuumBora |
| `gateway_fee_expense` | Não | Taxa do provedor (de quem é depende da P2; recomendação: da plataforma) |
| `passenger_receivable` | Não (referência ao pagamento) | Pendência do passageiro depois de captura que falhou |
| `platform_cash` | Não | Conta bancária da empresa, fora do provedor (onde cai o repasse da plataforma) |
| `adjustments` | Não | Contrapartida de ajuste manual, sempre com motivo |

### 5.4 Lançamentos

Exemplo com valores didáticos (corrida de 2.000 centavos, comissão `F`, taxa do provedor `T`):

| Fato | Chave de idempotência | Linhas |
|---|---|---|
| Pagamento confirmado | `payment:<id>:confirmed` | `gateway_clearing +2000` · `driver_payable[D] −(2000−F)` · `platform_revenue −F` |
| Taxa do provedor conhecida | `payment:<id>:gateway_fee` | `gateway_fee_expense +T` · `gateway_clearing −T` |
| Repasse ao motorista visto na liquidação | `settlement:<linha>` | `driver_payable[D] +(2000−F)` · `gateway_clearing −(2000−F)` |
| Repasse à plataforma visto na liquidação | `settlement:<linha>` | `platform_revenue` não se mexe; `gateway_clearing −(F−T)` contra `platform_cash` (conta de banco da empresa, fora do provedor) |
| Estorno confirmado (total ou parcial, proporcional) | `refund:<id>:confirmed` | O inverso proporcional do "pagamento confirmado" |
| Estorno que o motorista não cobriu | `refund:<id>:driver_shortfall` | `driver_receivable[D] +x` · `driver_payable[D] −x` (§8.4) |
| Ajuste manual | `adjustment:<uuid>` | Qualquer par de contas, com `reason` e autor obrigatório |

Taxa de cancelamento (quando deixar de ser zero) é um pagamento `kind = 'cancellation_fee'` com o
mesmo formato. Com valor zero, **nenhum** pagamento é criado.

---

## 6. Webhook idempotente

### 6.1 Rota

`POST /v1/payments/webhooks/:provider` — sem cookie, sem CORS, corpo bruto preservado, limite de
tamanho (64 KB) e limite por endereço próprio, separado do limite dos apps.

| Caso | Resposta | O que grava |
|---|---|---|
| Provedor sem adaptador | `404 provider_unknown` | Nada |
| Assinatura inválida | `401 signature_invalid` | Linha em `payment_webhook_events` com `signature_valid = false`, **só** hash e tamanho do corpo (nunca o corpo), e contador para alerta |
| Assinatura válida | `200 { ok: true }` em poucos milissegundos | Corpo cru na caixa de entrada e um trabalho `payment_sync`, **na mesma transação** |
| Mesma notificação de novo | `200 { ok: true }` | Nada novo (`UNIQUE (provider, dedupe_key)`) |

`dedupe_key` é o identificador de evento do provedor. Sem ele, é o SHA-256 do corpo.

### 6.2 Processamento (trabalho `payment_sync`)

1. Acha o pagamento pela referência da notificação. Se não achar, marca o evento
   `outcome = 'unknown_payment'` e para, sem lançamento nenhum (FC9).
2. Chama `getPayment` **com a credencial do ambiente carimbado no pagamento**.
3. Confere valor e recebedor. Se o provedor disser outro valor, o pagamento **não** muda: abre
   alerta `amount_mismatch` para o financeiro.
4. Aplica a transição (§4) com `UPDATE` condicional. Se a transição já aconteceu, não faz nada.
5. Grava o lançamento com a chave de idempotência (§5.4), na mesma transação do passo 4.
6. Avisa a corrida (libera o início, ou começa a contagem de falha, §8).

O mesmo trabalho roda também **sem webhook**: a cada 20 s para Pix `pending` e pagamento `created`,
até 10 tentativas. Isso cobre webhook que não chegou.

**Chave de idempotência enviada ao provedor:** `vb:<payments.id>:<operação>:<tentativa-lógica>`.
Repetir a mesma operação reusa a chave; uma operação nova (outro estorno parcial, por exemplo) usa
outra.

---

## 7. Estorno

- **Quem pede:** o sistema (cancelamento antes do embarque, troca de motorista) ou o painel (papéis
  `financeiro` e `dono`, com confirmação de identidade reforçada e motivo de uma lista fechada).
- **Limite:** a soma dos estornos nunca passa do valor confirmado. O banco garante com
  `CHECK (refunded_cents <= amount_cents)` e a rota responde `409 refund_exceeds_balance`.
- **Parcial:** permitido. A divisão entre comissão e motorista segue a mesma proporção do pagamento,
  com o arredondamento a favor do passageiro na última parcela, para a soma fechar.
- **Desfecho:** `confirmed`, `refused` ou `unknown` (o trabalho consulta de novo). Estorno recusado
  volta ao financeiro com o motivo.
- **Cartão ainda não capturado:** não é estorno, é `void` (desfazer a reserva). Não gera lançamento,
  porque nada foi confirmado.

Motivos (`refund_reason`): `passenger_cancelled_before_start`, `driver_reassigned`,
`trip_cancelled_by_admin`, `service_issue`, `duplicate_charge`, `other` (exige nota).

---

## 8. Falha de pagamento na corrida

### 8.1 Pix não pago ou cartão recusado (antes do embarque)

1. O pagamento fica `refused` ou `expired`. O passageiro vê "Pagamento não concluído" com o botão
   "Escolher outra forma" (`POST /v1/trips/:id/payment/retry`).
2. O motorista vê "Aguardando pagamento do passageiro" e o botão de iniciar fica desativado.
3. Se em `payment_grace_seconds` (configurável no painel, em `dispatch_settings`; sugestão: 300 s)
   não houver pagamento válido, o sistema cancela a corrida com `cancelled_by = 'system'` e motivo
   `payment_not_completed`. **O motorista não é penalizado** e volta a ficar disponível.

### 8.2 Motorista desiste depois do aceite

A corrida volta para a busca (regra do M5). O pagamento do motorista anterior é desfeito: cartão
`voided`, Pix `cancelled` se não foi pago, Pix **estornado** se já foi pago (motivo
`driver_reassigned`). No próximo aceite nasce um pagamento novo. O passageiro vê "Seu motorista mudou;
pague de novo, o valor anterior volta para você". Raro, mas é o custo da opção A.

### 8.3 Passageiro cancela

- Antes do embarque: Pix pago é estornado por inteiro; cartão reservado é desfeito. Taxa de
  cancelamento é zero no lançamento (decisão 15).
- Depois do embarque só o painel cancela (N18). O pagamento vai para a fila "Revisar" do financeiro,
  que decide entre capturar, capturar parte ou estornar. **Nada automático** nesse caso.

### 8.4 Estorno sem saldo do motorista

Com split, a parte do motorista pode já ter saído da conta dele no provedor. Se o provedor devolver
ao passageiro só a parte da plataforma, ou se disser que o motorista não tem saldo, a diferença vira
`driver_receivable` no livro-caixa (§5.4) e fica visível no extrato do motorista e no painel.
**Cobrar essa diferença do motorista é decisão do dono** (§11, D-M6-4). O contrato só registra e
mostra.

### 8.5 Captura do cartão falha ao terminar

A corrida termina normalmente: o motorista fez o trabalho. O pagamento fica `capture_failed`, e o
passageiro passa a ter **pendência**: não pede corrida nova (`409 outstanding_payment`) até pagar por
`POST /v1/payments/:id/retry`, com Pix ou outro cartão. O pagamento novo mantém o **mesmo** motorista
como recebedor. Isso é raro, porque a captura acontece horas depois da reserva e a reserva dura dias.

---

## 9. Tabelas (Cronos)

Migrações a partir da `0070`. Todas com rollback em `docs/sql/rollback/`, GRANT explícito para
`vuumbora_api` e teste no `runtime-role.test.ts`. Nunca `DELETE` nem `TRUNCATE` para o papel da API
em tabela de dinheiro.

| Tabela | Colunas principais | Restrições | Privilégio da API |
|---|---|---|---|
| `passenger_payment_methods` | `id`, `account_id`, `provider`, `environment`, `provider_customer_ref`, `provider_card_ref`, `brand`, `last4`, `exp_month`, `exp_year`, `created_at`, `removed_at` | `last4 ~ '^[0-9]{4}$'`; único `(provider, environment, provider_card_ref)`; **nenhuma coluna para número, CVV ou nome impresso** | SELECT, INSERT, UPDATE (`removed_at`) |
| `driver_payment_accounts` (F5) | `driver_id`, `provider`, `environment`, `recipient_ref`, `status` (`pending`, `active`, `restricted`, `disabled`), `credentials_enc` (só se o gateway exigir token por motorista), `extra` (não segredo), `last_checked_at` | PK `(driver_id, provider, environment)` | SELECT, INSERT, UPDATE |
| `payments` | `id`, `trip_id`, `kind` (`ride`, `cancellation_fee`), `method` (`pix`, `card`), `passenger_payment_method_id`, `driver_id`, `driver_payment_account` (carimbo), `provider`, `environment`, `provider_payment_ref`, `idempotency_key`, `amount_cents`, `platform_fee_cents`, `driver_share_cents`, `platform_fee_version_id`, `status`, `status_seq`, `refused_reason`, `refunded_cents`, `gateway_fee_cents`, `pix_copy_paste`, `pix_expires_at`, `authorized_at`, `confirmed_at`, `needs_review`, `created_at`, `updated_at` | `amount_cents = platform_fee_cents + driver_share_cents`; `refunded_cents BETWEEN 0 AND amount_cents`; único `(provider, environment, provider_payment_ref)`; único `idempotency_key`; **um pagamento vivo de corrida por viagem**: índice único parcial em `trip_id` onde `kind = 'ride'` e `status IN ('created','pending','in_review','authorized','confirmed','partially_refunded')`. Gatilho: valores, carimbos e `trip_id` imutáveis depois de criados; `status_seq` só o gatilho mexe | SELECT, INSERT, UPDATE por coluna |
| `payment_refunds` | `id`, `payment_id`, `amount_cents`, `reason`, `note`, `requested_by_admin`, `requested_by_system`, `idempotency_key`, `provider_refund_ref`, `status`, `created_at`, `confirmed_at` | `amount_cents > 0`; único `idempotency_key`; exatamente um autor | SELECT, INSERT, UPDATE (`status`, `provider_refund_ref`, `confirmed_at`) |
| `payment_webhook_events` | `id`, `provider`, `received_at`, `signature_valid`, `dedupe_key`, `body_sha256`, `body_size`, `raw_body` (só se válida), `payment_id`, `processed_at`, `outcome` | único `(provider, dedupe_key)` quando a assinatura é válida; retenção de 90 dias no corpo cru (a varredura de retenção já existe) | SELECT, INSERT, UPDATE (`payment_id`, `processed_at`, `outcome`) |
| `ledger_journals` | `id`, `kind`, `idempotency_key`, `payment_id`, `refund_id`, `trip_id`, `created_by_admin`, `reason`, `created_at` | único `idempotency_key`; ajuste manual exige `reason` e `created_by_admin` | SELECT, INSERT |
| `ledger_entries` | `journal_id`, `line_no`, `account`, `driver_id`, `provider`, `environment`, `amount_cents` | `amount_cents <> 0`; `account` numa lista fechada; contas por motorista exigem `driver_id`; gatilho **adiado** (`DEFERRABLE INITIALLY DEFERRED`) recusa o fim da transação se a soma do lançamento não for zero; gatilho recusa UPDATE e DELETE | SELECT, INSERT |
| `reconciliation_runs` | `id`, `provider`, `environment`, `business_date`, `status`, `ledger_total_cents`, `provider_total_cents`, `mismatch_count`, `started_at`, `finished_at` | único `(provider, environment, business_date)` | SELECT, INSERT, UPDATE |
| `reconciliation_items` | `run_id`, `provider_payment_ref`, `payment_id`, `kind` (`missing_in_ledger`, `missing_in_provider`, `amount_diff`, `fee_diff`, `status_diff`), `ledger_cents`, `provider_cents`, `resolved_by`, `resolved_at`, `resolution_note` | — | SELECT, INSERT, UPDATE (resolução) |
| `trips` (colunas novas) | `platform_fee_version_id` (carimbo no pedido), `payment_method` (`pix`, `card`, `test`), `passenger_payment_method_id` | `billing_mode = 'billed'` exige `platform_fee_version_id` e `payment_method <> 'test'` | — |
| `jobs` | `jobs_kind_valid` ganha `payment_create`, `payment_sync`, `payment_capture`, `payment_void`, `payment_grace`, `reconcile_daily` | — | — |
| `dispatch_settings` | `payment_grace_seconds` (60 a 900) | Editável pelo painel (mesma regra da 0039) | UPDATE por coluna |

**Exclusão de conta (LGPD):** a lição do M5-5 vale aqui. O cartão salvo é apagado no provedor e marcado
`removed_at`; pagamentos e livro-caixa **ficam** (obrigação fiscal), ligados à conta já anonimizada.
A fila de exclusão (`privacy-deletion-service.ts`) precisa de um passo novo, com teste que confere as
três tabelas.

---

## 10. Rotas

Envelope de sempre: `{ ok: true, data }` ou `{ ok: false, error: { code, message, fields? } }`. Toda
escrita exige `Idempotency-Key`, como `POST /v1/trips`. Erro de provedor nunca repassa o texto do
provedor: só o código da lista.

### 10.1 Passageiro

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /v1/payment-methods` | — | `{ pix: { available }, card: { available, provider, publicKey }, cards: [{ id, brand, last4, expMonth, expYear }] }` | `503 unavailable` |
| `POST /v1/payment-methods/cards` | `{ cardToken }` (token de uso único do SDK) | `{ id, brand, last4, expMonth, expYear }` | `422 validation_failed`, `422 card_refused` (com `reason`), `503 payment_unavailable` |
| `DELETE /v1/payment-methods/cards/:id` | — | `204` | `404 not_found`, `409 card_in_use` (corrida ativa) |
| `POST /v1/trips` (muda) | `paymentMethodId`: `"pix"`, id do cartão ou `"test"` (só fora de produção, como hoje) | igual a hoje | novos: `409 outstanding_payment`, `409 payment_method_unavailable`, `503 payment_unavailable` |
| `GET /v1/trips/:id/payment` | — | `{ status, statusSeq, method, amountCents, card?: { brand, last4 }, pix?: { copyPaste, expiresAt }, refusedReason?, graceEndsAt?, refundedCents }` | `404 not_found` |
| `POST /v1/trips/:id/payment/retry` | `{ paymentMethodId }` | mesmo formato do `GET` | `409 payment_not_retryable`, `409 payment_method_unavailable`, `503 payment_unavailable` |
| `GET /v1/payments/outstanding` | — | `{ items: [{ paymentId, tripId, amountCents, completedAt }] }` | — |
| `POST /v1/payments/:id/retry` | `{ paymentMethodId }` | mesmo formato do pagamento | `404`, `409 payment_not_retryable` |
| `GET /v1/trips/:id/receipt` (muda) | — | ganha `payment: { method, card?: { brand, last4 }, status, amountCents, refundedCents }` | igual a hoje |

O QR do Pix é desenhado **no app** a partir do `copyPaste` (o texto do Pix copia e cola já é o
conteúdo do QR). O servidor não gera imagem.

### 10.2 Motorista

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /v1/driver/payment-account` | — | `{ status: 'missing' \| 'pending' \| 'active' \| 'restricted', provider }` | — |
| `POST /v1/driver/payment-account/onboarding` (F5) | — | `{ actionUrl }` | `503 payment_unavailable` |
| `GET /v1/driver/trips/:id` (muda) | — | ganha `payment: { state: 'waiting' \| 'ready' \| 'failed', method }` — **nunca** bandeira nem final do cartão | igual a hoje |
| `POST /v1/driver/trips/:id/start` (muda) | — | igual a hoje | novo: `409 payment_not_ready` |
| `GET /v1/driver/earnings?from&to` | — | `{ grossCents, platformFeeCents, netCents, toReceiveCents, receivedCents, owedCents, items: [...] }` a partir do livro-caixa | `422 validation_failed` |
| `GET /v1/driver/summary/today` e `GET /v1/driver/trips` (mudam) | — | `earningsCents` passa a ser o **líquido** (`driver_share_cents`) nas corridas cobradas; as não cobradas continuam como hoje | — |

Motorista sem conta de recebimento `active` **não recebe oferta de corrida cobrada** (filtro de
elegibilidade no despacho). Corrida de teste continua para todos, fora de produção.

### 10.3 Webhook

§6.1.

### 10.4 Painel (papéis `financeiro` e `dono`, leitura também para `operacao` no bloco da corrida)

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /v1/admin/payments?status&method&from&to&driverId&tripId&needsReview&cursor` | — | lista paginada por cursor | `422` |
| `GET /v1/admin/payments/:id` | — | pagamento, estornos, eventos do webhook (sem corpo cru), lançamentos | `404` |
| `POST /v1/admin/payments/:id/refunds` | `{ amountCents, reason, note? }` + confirmação reforçada | o estorno criado | `409 refund_exceeds_balance`, `409 payment_not_refundable`, `503 payment_unavailable` |
| `POST /v1/admin/payments/:id/capture` | `{ amountCents }` (só em `needs_review`) | pagamento | `409 payment_not_capturable` |
| `POST /v1/admin/payments/:id/sync` | — | pagamento depois de consultar o provedor | `503` |
| `GET /v1/admin/ledger?driverId&tripId&from&to&cursor` | — | lançamentos e saldos por conta | `422` |
| `POST /v1/admin/ledger/adjustments` (só `dono`) | `{ debitAccount, creditAccount, driverId?, amountCents, reason }` + confirmação reforçada | lançamento | `422` |
| `GET /v1/admin/reconciliation?date` | — | execução e itens | `404` |
| `POST /v1/admin/reconciliation/runs` | `{ date }` | execução | `409 run_in_progress` |
| `POST /v1/admin/reconciliation/items/:id/resolve` | `{ note }` | item | `409 already_resolved` |
| `GET /v1/admin/finance/summary?from&to` | — | bruto, comissão, taxa do provedor, estornos, a receber de motoristas | `422` |

Toda escrita grava no `admin_audit_log` com o antes e o depois, **sem** token nem referência de
cartão.

### 10.5 Só fora de produção (homologação)

| Método e caminho | Para quê |
|---|---|
| `POST /v1/dev/fake-payments/:id/pay` | Simula o passageiro pagando o Pix |
| `POST /v1/dev/fake-payments/:id/fail` | Simula recusa, vencimento ou captura que falha (`{ as }`) |

Registradas só quando a instância não é produção, pelo mesmo mecanismo de bandeira forçada a
desligada em produção que já protege `ALLOW_UNBILLED_TRIPS`.

---

## 11. O provedor simulado (FAKE)

Evolução de `adapters/fake.ts`, com estado numa tabela própria (`payment_fake_gateway_records`), para
sobreviver a reinício durante as 200 corridas de homologação.

- **Cartão:** tokens mágicos decidem o desfecho: `fake_card_ok`, `fake_card_declined`,
  `fake_card_insufficient`, `fake_card_review` (passa por `in_review` e aprova depois de 30 s),
  `fake_card_capture_fails`.
- **Pix:** gera um texto copia e cola falso e claramente marcado. Paga por `/v1/dev/fake-payments/:id/pay`
  ou, se a homologação ligar, sozinho depois de N segundos.
- **Webhook:** o FAKE assina com o `webhookSecret` do ambiente (HMAC) e manda para a **nossa própria
  rota pública**, para que o caminho inteiro seja exercitado.
- **Defeitos de propósito**, ligados por teste: webhook duplicado (10 vezes), fora de ordem,
  atrasado, com assinatura errada, resposta `unknown` na criação (pagamento criado mesmo assim) e
  relatório de liquidação com **um centavo** de diferença (prova que a conciliação acusa).
- **Liquidação:** `listSettlements` devolve o que o FAKE registrou, com taxa simulada fixa por meio de
  pagamento, para exercitar a conta `gateway_fee_expense`.

---

## 12. Conciliação

- Trabalho `reconcile_daily` às 06:00 do fuso de Natal para o dia anterior, por provedor e ambiente,
  e manual pelo painel.
- Casa linha a linha por `provider_payment_ref`: valor, taxa, estornos e situação. Cada diferença vira
  `reconciliation_items`.
- Qualquer diferença, **inclusive de um centavo**, gera alerta por e-mail para o financeiro, pelo
  mesmo serviço de alerta que o backup já usa.
- Critério do M6: 200 corridas em sandbox, com Pix, cartão, cancelamentos e estornos, fecham
  `gateway_clearing` = relatório do provedor ao centavo.

---

## 13. Telas afetadas (sem redesenhar cards existentes)

O visual atual fica (decisão de 01/01/2027: melhorar a partir do que existe). O que muda é conteúdo e
estado, usando os componentes que já existem. Toda entrega de tela vai ao dono com imagem.

### 13.1 App do passageiro

| Tela | Mudança |
|---|---|
| `confirmacao.tsx` | A lista de formas (`PaymentMethodOption`) passa a vir de `GET /v1/payment-methods`: Pix e cartões salvos, mais a linha "Adicionar cartão". Some o "Pagamento de teste" em produção. Se houver pendência, o botão de pedir leva à tela de pendência |
| **Adicionar cartão** (nova) | Campo do cartão é o componente do provedor. **Até o gateway ser escolhido**, só existe a versão de homologação, com os tokens mágicos do FAKE |
| `corrida.tsx` | Estado "Pague o Pix para embarcar": QR, botão de copiar, contagem até `graceEndsAt`. Estado "Pagamento não concluído" com "Escolher outra forma". Aviso de motorista trocado com estorno |
| `concluida.tsx` e `historico-detalhe.tsx` | Linha de pagamento no recibo: forma, final do cartão, situação e estorno, se houver |
| **Pendência** (nova) | Valor devido, corrida de origem e "Pagar agora" (Pix ou cartão) |
| `perfil` | Entrada "Formas de pagamento": listar e remover cartões |

### 13.2 App do motorista

| Tela | Mudança |
|---|---|
| `corrida.tsx` | Indicador "Aguardando pagamento" ou "Pagamento confirmado"; o botão de iniciar fica desativado enquanto espera, com o motivo escrito |
| `finalizada.tsx`, `historico.tsx`, `historico-detalhe.tsx`, `index.tsx` (resumo do dia) | O valor passa a ser o líquido. O detalhe mostra bruto, comissão e líquido, **sem** o percentual escrito |
| **Recebimentos** (nova, a M11 do plano) | A receber, recebido, devido à plataforma (se houver), por período |
| **Conta de recebimento** (nova, F5) | Situação do cadastro no provedor e o botão para continuar. **O formato depende do gateway** |

### 13.3 Painel

| Tela | Mudança |
|---|---|
| `PaymentSettingsPage.tsx` | Sem mudança de desenho. Ganha o endereço do webhook para copiar |
| **Financeiro › Pagamentos** (nova) | Lista com filtros e a fila "Revisar"; detalhe com estornos, eventos e lançamentos; ação de estorno e captura |
| **Financeiro › Conciliação** (nova) | Execuções por dia, diferenças e resolução |
| **Financeiro › Extrato** (nova) | Livro-caixa por motorista ou corrida e resumo do período |
| Detalhe da corrida (existe) | Bloco "Pagamento" somente leitura |
| Detalhe do motorista (existe) | Situação da conta de recebimento e saldo devido |

Padrão de layout do painel: mesmo padding, largura inteira, responsivo (decisão de 04/12).

---

## 14. Fatias, em ordem

Legenda da última coluna: **Livre** = não depende de decisão do dono; **Dono** = depende.
Toda fatia que mexe com dinheiro passa pela Íris e pela Órion antes de entrar na `main` (plano
mestre §4). Rota nova leva as três camadas: servidor, `packages/api-client` e tela.

| # | Fatia | Dono | Depende de | Critério de aceite | Dono do produto? |
|---|---|---|---|---|---|
| **PG0** | Domínio puro do dinheiro: cálculo do split, tabela de transições da cobrança, montagem dos lançamentos; troca o `PaymentStatus` antigo | Vega | — | Teste de propriedade do §5.2; toda transição fora da tabela é recusada; todo lançamento montado soma zero | Livre |
| **PG1** | Migração 0070: `payments`, `payment_refunds`, `payment_webhook_events`, `ledger_journals`, `ledger_entries`, colunas de `trips`, tipos de trabalho | Cronos | PG0 (nomes) | Lançamento que não soma zero é recusado no fim da transação; UPDATE e DELETE em `ledger_entries` dão `42501` pelo papel da API; dois pagamentos vivos na mesma corrida dão `23505`; rollback reversível; suíte inteira verde (regra do GRANT novo) | Livre |
| **PG2** | Porta nova e FAKE completo (cartão, Pix, estorno, webhook assinado, liquidação, defeitos de propósito), com a tabela do FAKE e o teste de arquitetura | Vega | PG1 | Regras 1 a 4 da fronteira viram teste; FAKE recusado em instância de produção; todo desfecho do FAKE coberto | Livre |
| **PG3** | Webhook e `payment_sync` | Vega | PG2 | Mesmo webhook 10 vezes gera 1 lançamento; assinatura inválida gera 0 lançamentos e 1 registro sem corpo; "aprovado" no webhook com consulta respondendo "pendente" não muda nada; valor divergente abre alerta | Livre |
| **PG4** | Corrida cobrada, parte Pix: carimbo no pedido, `payment_create` no aceite, início bloqueado, prazo de pagamento, cancelamento com estorno, troca de motorista | Vega | PG3 | Corrida não começa com Pix pendente; prazo vencido cancela sem penalizar o motorista; passageiro que cancela recebe estorno total; tudo com FAKE, com teste de integração na rota (não só no serviço) | Livre |
| **PG5** | Corrida cobrada, parte cartão: cartão salvo, reserva no aceite, captura no fim, captura que falha vira pendência, `409 outstanding_payment` | Vega + Cronos (`passenger_payment_methods`) | PG4 | Nenhuma coluna aceita número de cartão; captura no fim usa o valor da cotação; pendência bloqueia pedido novo e some ao pagar | Livre |
| **PG6** | `packages/api-client`: tipos, adaptador HTTP e simulador das rotas do §10.1 e §10.2 | Vega | PG4 (formato) | Testes de contrato do simulador iguais aos da API | Livre |
| **PG7** | Telas do passageiro (§13.1), contra o FAKE | Lyra | PG6 | Fluxo Pix ponta a ponta na homologação; falha e nova forma; recibo; pendência. Imagens ao dono | Livre (exceto o campo real do cartão) |
| **PG8** | Telas do motorista (§13.2), menos a conta de recebimento | Lyra + Vega (`earnings` e troca de fonte no resumo e no histórico ao mesmo tempo) | PG6 | Resumo, histórico e finalizada mostram o mesmo líquido; iniciar bloqueado com motivo escrito | Livre (os números dependem da comissão publicada) |
| **PG9** | Painel financeiro: pagamentos, estorno, captura em revisão, extrato, bloco da corrida | Vega + Lyra | PG5 | Teste por papel (suporte não vê nada de financeiro); toda escrita com linha no `admin_audit_log`; estorno acima do saldo recusado | Livre |
| **PG10** | Conciliação com alerta e tela | Vega + Lyra | PG9 | 200 corridas FAKE com defeitos ligados fecham ao centavo; o defeito de 1 centavo gera item e alerta | Livre |
| **PG11** | Adaptador real, `driver_payment_accounts`, cadastro do motorista como recebedor, componente do cartão nos apps | Vega + Cronos + Lyra | PG10 + **gateway escolhido** + conta sandbox criada pelo dono | Teste de conexão real; motorista recebedor ativo; cartão tokenizado sem tocar o servidor (Órion confere o tráfego) | **Dono** |
| **PG12** | Prova do M6 no sandbox real: 200 corridas, Pix, cartão, cancelamentos, estornos | Íris + Órion | PG11 + contador | Critério do M6 do plano mestre, ao centavo | **Dono** |

**PG0 a PG10 não dependem do dono.** Com elas prontas, escolher o gateway vira escrever um adaptador
e uma tela de recebedor, exatamente como o `arquitetura-configuracao-painel.md` §5 previa.

Paralelismo possível (teto de ~4 agentes): PG0 e PG1 em sequência curta; depois PG2 (Vega) em
paralelo com o desenho das telas PG7/PG8 (Lyra, contra o simulador de PG6 assim que o formato fechar).

---

## 15. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R1 | Estorno quando o motorista já sacou a parte dele (C3 do documento do gateway) | `driver_receivable` no livro-caixa e decisão D-M6-4. Perguntar ao gateway se a parte do motorista pode ficar **retida até a corrida terminar** (pergunta nova, C5) |
| R2 | Troca de motorista depois de Pix pago obriga estorno e Pix novo | Raro; medir a frequência no beta. Se incomodar, avaliar retenção (C5) para reaproveitar o pagamento |
| R3 | Cobrança em dobro por `unknown` na criação | Procurar por `externalReference` antes de repetir; mesma chave de idempotência; teste com o defeito do FAKE |
| R4 | Webhook falso ou em enxurrada | Assinatura obrigatória, consulta ao provedor antes de mudar qualquer coisa, limite por endereço, corpo nunca guardado quando a assinatura falha |
| R5 | Dado de cartão chegando ao servidor por engano (log de corpo, campo a mais) | Nenhuma coluna para isso; o token de uso único nunca vai a log (teste com sentinela, como o FC12); Órion confere antes da PG11 |
| R6 | Uma chave de cifra para tudo (dívida D1) passa a proteger também o token de cada motorista | Rotação de chave antes do lançamento público, já registrada |
| R7 | Exclusão de conta esquecer onde o dado de pagamento vive | Passo próprio na fila de exclusão, com teste nas três tabelas (§9) |
| R8 | Arredondamento somando um centavo a mais ou a menos | Regra única do §5.2 e teste de propriedade; estorno parcial fecha a soma na última parcela |
| R9 | O FAKE ligado em produção | Recusado pelo registro em produção, além da guarda de ambiente; teste próprio |

Dívidas conscientes: sem saque sob demanda, sem carteira com saldo, sem gorjeta, sem nota fiscal
automática (depende do contador), conciliação diária e não contínua.

---

## 16. Decisões do dono

Em português simples, com a minha recomendação. Nenhuma trava as fatias PG0 a PG10.

| # | Pergunta | Recomendação |
|---|---|---|
| **D-03** (aberta) | Qual gateway? | Continua a do documento do gateway: Mercado Pago se as respostas C1 a C4 vierem por escrito, comparando antes com a proposta da Pagar.me Flex. **Acrescentar uma pergunta aos dois (C5):** "a parte do motorista pode ficar retida até a corrida terminar?" Se sim, estorno e troca de motorista ficam muito mais simples |
| **D-M6-1** | Quando o passageiro paga? | **Quando o motorista aceita, antes de embarcar.** O Pix é pago enquanto o motorista vem; o cartão fica reservado e é cobrado ao terminar. A corrida não começa sem pagamento |
| **D-M6-2** | Quanto tempo o passageiro tem para pagar o Pix ou trocar um cartão recusado? | **5 minutos**, ajustável no painel. Passou disso, a corrida é cancelada e o motorista fica livre, sem penalidade |
| **D-M6-3** (era P2) | Quem paga a taxa do gateway? | **A plataforma.** Assim a regra para o motorista fica simples de explicar |
| **D-M6-4** | Se um estorno sair do bolso do motorista e ele não tiver saldo, o que fazer? | **Registrar e descontar das próximas corridas dele**, com aviso no app. Sem bloquear o motorista no lançamento |
| **D-M6-5** | Se o cartão falhar no fim da corrida, a plataforma paga o motorista mesmo assim? | **Não no lançamento.** O passageiro fica com pendência e não pede outra corrida até pagar; quando paga, o dinheiro vai ao mesmo motorista. É um caso raro |
| **P4** (aberta) | Contador | Continua: quem fatura a corrida, nota da comissão e ISS em Natal, motorista recebendo como pessoa física, e se o CPF do passageiro precisa ir ao gateway |

Não precisam de resposta agora: taxa de cancelamento (decisão 15 já diz zero no lançamento) e
frequência de repasse (decisão 6: segue o prazo do gateway, sem saque sob demanda).
