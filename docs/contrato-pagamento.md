# Contrato do M6: pagamento da corrida e carteira do motorista (neutro de provedor)

**Autora:** Nova · **Data:** 02/01/2027 (revisão 2, refeita sobre D-M6-1, D-M6-3, D-M6-6, D-M6-7 e D-M6-8)
· **Situação:** proposta para o Atlas e o dono

Este é o contrato que Cronos, Vega e Lyra seguem para construir a cobrança e a carteira **antes** de o
dono escolher o gateway (D-03). Tudo aqui roda contra o provedor simulado (`FAKE`). Quando o gateway
for escolhido, entra **um adaptador** novo. O resto não muda.

**A revisão 1 fica inteira substituída.** Ela cobrava no aceite e dividia o valor no provedor (split).
O dono decidiu outra regra, e com ela o split na criação deixou de servir.

## Regras do dono que este contrato cumpre

Fonte: `docs/decisoes-do-dono.md`, seções "Pagamento" e "Momento da cobrança e repasse ao motorista".

| # | Regra |
|---|---|
| D-03a | Só Pix e cartão. Sem dinheiro |
| D-06 | Preço fechado na cotação |
| D-M6-1 | **O passageiro paga ao pedir.** A busca e a oferta só nascem com a corrida **paga** |
| D-M6-3 | **A taxa da empresa de pagamento é da VuumBora** |
| D-M6-6 | O motorista não recebe na hora. O valor é liberado conforme o nível de confiança: novo = toda semana; nível maior = a cada 2 dias; premium = fim do turno/dia |
| D-M6-7 | Tudo o que o motorista produz fica **na carteira dele no VuumBora**. O nível define **quando** o saldo fica disponível. O dinheiro só sai quando **ele pede o saque**, por Pix, para a conta dele |
| D-M6-8 | A carteira recebe só o **líquido**: valor da corrida menos a comissão da plataforma para aquele motorista. Vale para "a liberar", "disponível" e saque. A taxa do provedor **não** é descontada dele |
| 15 | Cancelamento sem taxa no lançamento. A estrutura existe, e o valor é zero |

## Regras técnicas que valem em todo o documento

1. **Nenhum dado de cartão no nosso servidor.** O número é digitado num componente do provedor dentro
   do app e vira um token de uso único. Guardamos só bandeira, quatro últimos dígitos e validade.
2. **Dinheiro é inteiro em centavos**, e o nome do campo diz (`amountCents`).
3. **O webhook nunca decide nada.** Ele diz "olhe o pagamento X". Quem decide consulta o provedor com a
   nossa credencial e compara com o valor gravado.
4. **O saldo nunca é um campo.** É sempre a soma do livro-caixa.
5. **Repositório público:** nenhum percentual de comissão aparece aqui. Os exemplos usam `F` para a
   comissão.

---

## 0. Contexto e hipóteses

| Item | Hipótese (declarada) | Efeito no desenho |
|---|---|---|
| Escala | Até ~1.000 corridas/dia em Natal, um servidor | Postgres como fila e livro-caixa, sem serviço separado |
| Maturidade | MVP, beta fechado Android | Um provedor por família, conciliação diária |
| Equipe | Squad pequena, sem prazo fixado | Fatias pequenas, quase todas sem depender do dono |
| Ticket | R$ 15 a R$ 30 | O custo do Pix de entrada e do Pix de saque pesa. Ver §13 |

---

## 1. Estado atual do código (conferido em 02/01/2027)

### 1.1 O que já existe

| Peça | Onde | O que faz hoje |
|---|---|---|
| Porta do gateway | `apps/api/src/payments/port.ts:25-30` | Só `testConnection()` |
| Vocabulário | `apps/api/src/payments/vocabulary.ts:15`, `:17` | `ProviderId` e `PaymentEnvironment` |
| Registro | `apps/api/src/payments/registry.ts:22-32` | Só o `FAKE` |
| Adaptador simulado | `apps/api/src/payments/adapters/fake.ts:15-27` | Teste de conexão determinístico |
| Escolha do provedor | `apps/api/src/payments/gateway-config.ts:106-155` | `providerForCharge` falha fechado, com guarda de ambiente nos dois sentidos (linhas 141-147). Sem consumidor ainda |
| Configuração no painel | `apps/api/src/routes/admin-payment-settings-route.ts:54-137` + `apps/admin/src/pages/PaymentSettingsPage.tsx` | Credencial, teste de conexão, roteamento de Pix e cartão |
| Tabelas do gateway | `apps/api/migrations/0041_create_payment_gateway_settings.sql:28-72` | `payment_gateway_configs` e `payment_settings` (`pix_provider`, `card_provider`) |
| Comissão versionada | `apps/api/migrations/0044_create_platform_fee_versions.sql:20-52` | `platform_fee_rates (version_id, category_slug, commission_bp, cancellation_fee_cents)`. Sem versão semeada |
| Corrida | `apps/api/migrations/0027_create_trip_core.sql:145` (`billing_mode`), `:164` (`final_price_cents`) | Distingue corrida cobrada de não cobrada |
| Pedido da corrida | `apps/api/src/trips/passenger-service.ts:67-69`, `:102`, `:118-121` | Só aceita `paymentMethodId = 'test'`, grava `unbilled` e passa **direto** para `searching_driver` na mesma transação |
| Oferta ao motorista | `apps/api/src/dispatch/offer-service.ts:65` | `estimatedPayout` = preço cheio da cotação, sem comissão |
| Fim da corrida | `apps/api/src/trips/driver-service.ts:188-189` | `final_price_cents` = preço da cotação |
| Ganho do motorista | `apps/api/src/trips/driver-summary-service.ts:6-9` | Preço cheio, sem comissão; avisa que o M6 troca a fonte no resumo e no histórico juntos |
| Recibo | `apps/api/src/trips/passenger-route.ts:142` | Sem bloco de pagamento |
| Fila de trabalhos | `apps/api/migrations/0027_create_trip_core.sql:501`, `apps/api/src/jobs/types.ts:9` | Só `dispatch`, `expire_offer`, `search_timeout` |
| Reautenticação | `apps/api/src/routes/auth-route.ts:218-230` (`POST /v1/auth/delete-account`) | Senha ou Google no corpo, para ação sensível |
| Contenção antifraude | `apps/api/migrations/0051_create_risk_tables.sql:215-238` | `risk_holds` com `kind IN ('no_new_trips','no_new_offers')` e teto de 7 dias |
| Papel financeiro | `apps/api/src/domain/admin.ts:15` | O papel `financeiro` existe |
| Formas de pagamento no app | `apps/passenger/src/data/paymentMethods.ts:7-11`, `apps/passenger/app/(app)/confirmacao.tsx:304-313` | Com a API real, só "Pagamento de teste" |

### 1.2 PG0 no disco (ainda não commitado): o que aproveitar

| Arquivo | Destino |
|---|---|
| `packages/domain/src/payment-split.ts` (`calculatePaymentSplit`) | **Fica como está.** Passa a ser chamado na fixação da comissão (§4) e no estorno depois da conclusão |
| `packages/domain/src/ledger.ts` (`buildLedgerLine`, `assembleLedgerJournal`) | **Ficam.** A lista `LedgerAccount` e os construtores de fato (`buildPaymentConfirmedJournal`, `RefundFact`, `buildDriverShortfallJournal`) são **refeitos** pela §6 |
| `packages/domain/src/payment-lifecycle.ts` | **Refeito** pela §5.1: somem `authorized`, `voided` e `capture_failed`; `expired` e `cancelled` ganham a saída para `confirmed`; `canTripStartWithPayment` vira `canDispatchWithPayment` |
| Testes dos três | Os de `payment-split` ficam; os outros dois acompanham a mudança |

A PG1 (migração) ainda não existe no disco, então nada de banco precisa ser desfeito.

---

## 2. O fluxo, do pedido ao saque

```
PASSAGEIRO                         SISTEMA                                  MOTORISTA
escolhe origem, destino, categoria
cota (preço fechado, D-06)
pede com Pix ou cartão ──────────► corrida `requested` + pagamento `created`
                                   cartão: cobra na hora → `confirmed` ou `refused`
paga o Pix (QR / copia e cola) ──► Pix: `pending` até pagar → `confirmed`
                                   pagamento `confirmed` ⇒ corrida `searching_driver`
                                   e o despacho começa (nunca antes)
                                   oferta com comissão FIXADA para aquele motorista ──► vê corrida, comissão e líquido
                                                                                       aceita
                                   corrida segue como no M5
                                   conclusão: líquido entra em "a liberar" ──────────► carteira
                                   no horário do nível: "a liberar" → "disponível"
                                                                                       pede saque (senha)
                                   Pix de saída para a chave do próprio motorista ───► "em saque" → "sacado"
```

Três momentos separados, cada um com regra própria:

| Momento | O que move | Move dinheiro de verdade? |
|---|---|---|
| Pagamento confirmado | Valor da corrida entra **retido** na conta da VuumBora (no provedor) | Sim (entrada) |
| Conclusão da corrida | Retido vira comissão + líquido do motorista "a liberar" | Não. Só livro-caixa |
| Liberação pelo nível | "A liberar" vira "disponível" | Não. Só livro-caixa |
| Saque pedido | "Disponível" vira "em saque" e sai por Pix | Sim (saída) |

---

## 3. Pagamento ao pedir: todos os casos

A máquina de estados da corrida **não ganha estado novo**. A corrida espera o pagamento em `requested`,
que já existe e já tem a saída `requested → cancelled`. O que muda é que `POST /v1/trips` deixa de
passar direto para `searching_driver` (`passenger-service.ts:118-121`): essa transição passa a ser
feita pelo pagamento confirmado.

| Caso | O que acontece |
|---|---|
| **Pedido com cartão** | Na mesma transação: corrida `requested`, pagamento `created` e trabalho `payment_create`. Logo depois do `COMMIT`, a rota tenta a cobrança uma vez (até 8 s). O cartão é **cobrado na hora** (autorizado e capturado juntos). `confirmed` ⇒ corrida vai para `searching_driver` e o despacho entra na fila, na mesma transação. `refused` ⇒ corrida continua `requested` e o passageiro pode trocar a forma |
| **Pedido com Pix** | Igual, mas o pagamento vai para `pending` com o texto copia e cola e `pix_expires_at` = agora + `payment_window_seconds` (painel; sugestão 600 s). O app desenha o QR a partir do texto |
| **Espera do Pix** | O passageiro vê o QR e a contagem. O app ouve `payment_changed` pelo socket e, como rede de segurança, consulta `GET /v1/trips/:id/payment`. O trabalho `payment_sync` consulta o provedor a cada 20 s enquanto `pending`, mesmo sem webhook |
| **Preço travado** | O preço é o da cotação usada no pedido (a cotação vira da corrida, `trips_fare_quote_key`). A validade da cotação (`quote_ttl_seconds`) só vale **até o pedido**. Depois do pedido, a janela que manda é a do Pix. O valor cobrado nunca muda |
| **Desistência antes de pagar** | `POST /v1/trips/:id/cancel` em `requested`: corrida `cancelled` (`cancelled_by = 'passenger'`), pagamento `cancelled` e pedido de cancelamento do Pix ao provedor |
| **Pix não pago no prazo** | Trabalho `payment_window` em `pix_expires_at`: pagamento `expired`, corrida `cancelled` com `cancelled_by = 'system'` e motivo `payment_not_completed`, e pedido de cancelamento do Pix ao provedor |
| **Cartão recusado** | O passageiro troca a forma por `POST /v1/trips/:id/payment/retry` enquanto a janela estiver aberta. Passou a janela sem pagamento confirmado, a corrida é cancelada como no caso acima |
| **Pagamento que chega depois do prazo** (ou depois da desistência) | O provedor confirma um Pix que nós já demos como `expired` ou `cancelled`. O pagamento vai para `confirmed` (a verdade é o provedor), com `confirmed_after_close = true`, e nasce na hora um estorno total com motivo `late_payment`. A corrida **continua cancelada**: ninguém é despachado por pagamento tardio |
| **Ninguém aceitou** | `search_timeout` leva a corrida a `failed` (`no_driver_found`) como hoje, e nasce estorno total com motivo `no_driver_found` |
| **Passageiro cancela depois de pago, antes do embarque** | Estorno total, motivo `passenger_cancelled_before_start`. Taxa de cancelamento zero (decisão 15). Quando deixar de ser zero, o estorno é parcial e a taxa vira ganho do motorista (§6.4) |
| **Motorista desiste depois do aceite** | A corrida volta para `searching_driver` como no M5. **O pagamento não muda**: ele é da corrida, não do motorista. A comissão fixada no aceite anterior é apagada (`trips.commission_bp` volta a `NULL`) e será fixada de novo no próximo aceite |
| **Painel cancela corrida em andamento** (N18) | O pagamento vai para a fila "Revisar" do financeiro (`needs_review = true`), que decide entre estornar tudo, estornar parte ou concluir como feita. Nada automático |
| **Corrida concluída** | Lançamento da conclusão (§6.3): a comissão e o líquido nascem nesse momento |

**Por que o cartão é cobrado na hora, e não só reservado:** foi a regra do dono ("cobrado na hora"). A
consequência é que cancelamento e "ninguém aceitou" viram **estorno**, não desfazer reserva. Se o
estorno de cartão tiver custo no gateway escolhido, isso volta como pergunta (§19, D-M6-10).

---

## 4. Comissão: quando é fixada e onde aparece

A comissão depende do motorista (decisão 3: faixa por mérito). O motorista só existe na oferta. Por
isso:

1. **A comissão é fixada na OFERTA.** Quando o despacho cria a oferta para um motorista, grava em
   `trip_offers.commission_bp` e `trip_offers.driver_level_slug` o valor que vale para ele naquele
   momento. A fonte é a versão de comissão carimbada no pedido (`trips.platform_fee_version_id`), a
   categoria da corrida e, se o dono juntar nível e comissão (§7.4), o nível do motorista.
2. **O aceite copia da oferta**, nunca recalcula: `trips.commission_bp` e `trips.driver_level_slug`
   recebem exatamente o que a oferta mostrou. Se o nível do motorista mudar entre a oferta e o aceite,
   vale o que a oferta mostrou.
3. **A conclusão usa o valor do aceite**: `calculatePaymentSplit(preço, trips.commission_bp)`.
4. Motorista que desiste: o valor fixado sai da corrida; a próxima oferta fixa de novo para o próximo
   motorista.

Sem versão de comissão publicada para a cidade e a categoria, o pedido cobrado é recusado com
`503 payment_unavailable` (falha fechada).

**O mesmo líquido em todo lugar.** Um valor, calculado uma vez, lido por todos:

| Lugar | Campo | Fonte |
|---|---|---|
| Oferta (`offer-service.ts:65`) | `estimatedPayout` passa a ser o **líquido**; ganha `fareCents` e `platformFeeCents` | `calculatePaymentSplit(preço, trip_offers.commission_bp)` |
| Corrida em andamento e finalizada (app do motorista) | `fareCents`, `platformFeeCents`, `netCents` | `trips.commission_bp` |
| Carteira, histórico, resumo do dia | `netCents` | `driver_earnings.net_cents`, gravado na conclusão com o mesmo cálculo |

Teste obrigatório: para a mesma corrida, oferta, finalizada, carteira, histórico e resumo devolvem o
**mesmo** `netCents`. A tela mostra valor da corrida, comissão em reais e líquido, **nunca o
percentual** (regra de comunicação da decisão 3).

---

## 5. Situações (nomes fechados)

### 5.1 Pagamento da corrida (`payments.status`)

```
created ──► pending (Pix) ──► confirmed ──► partially_refunded ──► refunded
   │  │        │    └──► expired ──(pagou depois)──► confirmed
   │  │        └──► cancelled ──(pagou depois)──► confirmed
   │  │        └──► refused
   │  └──► confirmed (cartão cobrado na hora)      confirmed ──► refunded
   ├──► in_review ──► confirmed | refused
   ├──► refused
   └──► expired (criação sem resposta até o fim da janela)
```

| Situação | Significado | Despacha? | Terminal? |
|---|---|---|---|
| `created` | Gravado por nós, sem resposta do provedor ainda | Não | Não |
| `pending` | Pix gerado, esperando pagamento | Não | Não |
| `in_review` | Antifraude do provedor analisando | Não | Não |
| `confirmed` | Pago (Pix recebido ou cartão capturado) | **Sim** | Não |
| `refused` | Recusado | Não | **Sim** |
| `expired` | Janela passou sem pagamento | Não | Não (pode receber pagamento tardio) |
| `cancelled` | Cancelado antes do pagamento | Não | Não (pode receber pagamento tardio) |
| `partially_refunded` | Parte estornada | — | Não |
| `refunded` | Estornado por inteiro | — | **Sim** |

Transições (tabela do domínio):

| De | Para |
|---|---|
| `created` | `pending`, `confirmed`, `in_review`, `refused`, `expired` |
| `pending` | `confirmed`, `refused`, `expired`, `cancelled` |
| `in_review` | `confirmed`, `refused` |
| `confirmed` | `partially_refunded`, `refunded` |
| `partially_refunded` | `refunded` (estornos parciais seguintes só somam `refunded_cents`, sem mudar a situação) |
| `expired` | `confirmed` |
| `cancelled` | `confirmed` |
| `refused`, `refunded` | nenhuma |

`canDispatchWithPayment(status)` = `status === 'confirmed'`. `unknown` do provedor nunca muda nada.
Cada mudança incrementa `payments.status_seq` e emite `pg_notify` com tipo `payment_changed`;
`trips.state_seq` **não** muda por pagamento (regra do PP-12).

### 5.2 Estorno (`payment_refunds.status`)

`requested` → `confirmed` | `refused` | `unknown`; `unknown` → `confirmed` | `refused`.

Motivos (`payment_refunds.reason`): `passenger_cancelled_before_start`, `no_driver_found`,
`late_payment`, `trip_cancelled_by_admin`, `service_issue`, `duplicate_charge`, `other` (exige nota).

### 5.3 Ganho do motorista por corrida (`driver_earnings.status`)

`pending_release` → `released`. O estorno não muda a situação: soma em `reversed_cents` (§6.4).

### 5.4 Saque (`driver_withdrawals.status`)

```
requested ──► processing ──► paid
    │              ├──► failed   (valor volta para "disponível")
    │              └──► unknown ──► paid | failed
    └──► failed (recusado antes de sair: chave inválida, provedor fora)
```

| Situação | Significado | Terminal? |
|---|---|---|
| `requested` | Gravado, valor já separado em "em saque" | Não |
| `processing` | Enviado ao provedor | Não |
| `unknown` | O envio não teve resposta clara; o trabalho consulta pelo nosso identificador, **nunca reenvia** com chave nova | Não |
| `paid` | Pix de saída confirmado | **Sim** |
| `failed` | Não saiu; o valor volta para "disponível" | **Sim** |

Motivos de falha (`driver_withdrawals.failure_reason`): `pix_key_invalid`, `pix_key_owner_mismatch`,
`provider_refused`, `provider_unavailable`, `insufficient_platform_balance`, `other`.

---

## 6. Livro-caixa em centavos

### 6.1 Princípios

- Partidas dobradas, só inclusão. Débito positivo, crédito negativo. Cada lançamento soma zero.
- Nada se corrige editando: erro se desfaz com lançamento novo e motivo.
- Idempotência pela **chave do fato**, não do evento do webhook. O mesmo webhook 10 vezes gera um
  lançamento, porque a chave é `payment:<id>:confirmed`.

### 6.2 Contas (lista fechada; substitui a da PG0)

| Conta | Por quê | Exige | Natureza |
|---|---|---|---|
| `gateway_clearing` | Dinheiro que está na conta da VuumBora no provedor (é o que se concilia) | `provider`, `environment` | Ativo (saldo devedor) |
| `trip_escrow` | **Valor da corrida retido** entre o pagamento e a conclusão (ou o estorno) | `payment_id` | Passivo |
| `driver_pending` | Líquido do motorista **a liberar** | `driver_id` | Passivo |
| `driver_available` | Líquido **disponível** para saque (pode ficar negativo: saldo devedor) | `driver_id` | Passivo |
| `driver_withdrawing` | **Em saque**: separado, ainda não confirmado | `driver_id` | Passivo |
| `platform_revenue` | Comissão e, se houver, tarifa de saque cobrada do motorista | — | Receita |
| `gateway_fee_expense` | Taxa do provedor, **sempre da VuumBora** (D-M6-3) | — | Despesa |
| `platform_cash` | Conta bancária da empresa, fora do provedor | — | Ativo |
| `adjustments` | Contrapartida de ajuste manual, com motivo e autor | — | — |

Saiu da PG0: `driver_payable`, `driver_receivable` e `passenger_receivable`. Não há mais captura no fim
(sem pendência do passageiro), e a dívida do motorista é simplesmente `driver_available` negativo.

### 6.3 Lançamentos (tipos fechados em `ledger_journals.kind`)

Exemplo didático: corrida de `A` centavos, comissão `F`, líquido `N = A − F`, taxa do provedor `T`.

| `kind` | Chave de idempotência | Linhas |
|---|---|---|
| `payment_confirmed` | `payment:<id>:confirmed` | `gateway_clearing +A` · `trip_escrow −A` |
| `gateway_fee` | `payment:<id>:gateway_fee` | `gateway_fee_expense +T` · `gateway_clearing −T` |
| `trip_completed` | `trip:<id>:completed` | `trip_escrow +A` · `platform_revenue −F` · `driver_pending[D] −N` |
| `refund_before_completion` | `refund:<id>:confirmed` | `trip_escrow +R` · `gateway_clearing −R` |
| `refund_after_completion` | `refund:<id>:confirmed` | `platform_revenue +Rf` · `driver_pending[D] +x` · `driver_available[D] +y` · `gateway_clearing −R` (ver §6.4) |
| `earning_released` | `earning:<trip_id>:released` | `driver_pending[D] +N'` · `driver_available[D] −N'` (N' = líquido menos o que já foi estornado) |
| `withdrawal_requested` | `withdrawal:<id>:requested` | `driver_available[D] +W` · `driver_withdrawing[D] −W` |
| `withdrawal_paid` | `withdrawal:<id>:paid` | `driver_withdrawing[D] +W` · `gateway_clearing −(W − f)` · `platform_revenue −f` (f = tarifa de saque cobrada do motorista; zero se a VuumBora absorver) |
| `withdrawal_failed` | `withdrawal:<id>:failed` | `driver_withdrawing[D] +W` · `driver_available[D] −W` |
| `payout_fee` | `withdrawal:<id>:payout_fee` | `gateway_fee_expense +C` · `gateway_clearing −C` (custo real do Pix de saída no provedor) |
| `settlement` | `settlement:<provider>:<linha>` | `platform_cash +V` · `gateway_clearing −V` (a VuumBora tirou dinheiro do provedor para o banco) |
| `adjustment` | `adjustment:<uuid>` | Qualquer par de contas; `reason` e `created_by_admin` obrigatórios |

Com pagamento confirmado e corrida ainda não concluída, **não existe motorista no livro-caixa**. O
valor fica inteiro em `trip_escrow`.

### 6.4 Estorno depois da conclusão

`calculatePaymentSplit(R, trips.commission_bp)` divide o estorno `R` em parte da comissão `Rf` e parte do
motorista `Rd`. A parte do motorista sai primeiro do que ainda está "a liberar" **daquela corrida**
(`x`, até o saldo não liberado dela) e o resto sai do "disponível" (`y = Rd − x`), que pode ficar
negativo. `driver_earnings.reversed_cents += Rd`.

Se o motorista já sacou, o "disponível" fica negativo: é **saldo devedor**. Ele não saca enquanto
estiver negativo, e as próximas liberações cobrem a dívida naturalmente, porque o saldo é uma soma.
Cobrar por fora quem sair com dívida é decisão do dono (§19, D-M6-9).

Taxa de cancelamento (quando deixar de ser zero): `refund_before_completion` pelo valor menos a taxa, e
a taxa vai de `trip_escrow` para `driver_pending` (menos comissão, se o dono quiser).

### 6.5 Os quatro números da carteira (todos derivados)

| Na tela | Conta |
|---|---|
| **A liberar** | `−Σ driver_pending[D]` |
| **Disponível** | `−Σ driver_available[D]` (negativo = "saldo devedor") |
| **Em saque** | `−Σ driver_withdrawing[D]` |
| **Sacado** | `Σ driver_withdrawals.net_cents` com `status = 'paid'` |

Um teste de consistência compara, para cada motorista, a soma dos lançamentos com
`driver_earnings` e `driver_withdrawals`. Diferença de um centavo reprova.

---

## 7. Níveis de confiança e liberação

### 7.1 Níveis (definição editável no painel, pelo dono)

Três níveis semeados pela migração, com os nomes do dono. Os números de critério são **proposta**
minha para o dono aprovar ou trocar no painel; nenhum vai ao código.

| `slug` | Nome na tela | Liberação (D-M6-6) | Para entrar (proposta) |
|---|---|---|---|
| `novo` | Novo | **Semanal**: toda segunda-feira às 06:00, libera tudo concluído até domingo 23:59 | Padrão de quem é aprovado |
| `confiavel` | Confiável | **A cada 2 dias**: cada corrida libera 48 h depois de concluída | 30 dias desde a aprovação, 60 corridas concluídas, nota ≥ 4,7, nenhuma contestação de cartão, nenhum estorno por problema no serviço nos últimos 30 dias, sem contenção antifraude ativa |
| `premium` | Premium | **Fim do dia**: libera às 23:59 do dia da corrida (fuso de Natal) | 90 dias, 300 corridas, nota ≥ 4,85, taxa de cancelamento do motorista ≤ 5% nos últimos 30 dias, mais tudo do nível anterior |

**"Fim do turno/dia" virou fim do dia** de propósito: fim do turno seria "quando ele fica offline", e
isso é fácil de manipular (entra e sai para liberar antes). Fica como pergunta curta (§19, D-M6-11).

Forma da regra, para o painel poder mudar sem migração: `release_kind` ∈ `weekly` (dia da semana e
hora), `after_hours` (horas depois da conclusão), `end_of_day` (hora do dia).

### 7.2 Subida e descida (proposta)

- **Subida:** trabalho diário `driver_level_recalc` às 04:00. Sobe **um** nível por vez, quando cumpre
  todos os critérios do nível seguinte.
- **Descida automática imediata** (no evento): contenção antifraude ativa, contestação de cartão
  confirmada ou saldo devedor acima de `debt_demotion_cents` (R$ 100, aprovado pelo dono em
  02/01/2027; editável no painel). Volta para `novo`.
- **Descida no recálculo diário:** nota ou taxa de cancelamento abaixo do critério do nível atual por
  7 dias seguidos. Desce um nível.
- **Painel:** o dono ou o financeiro pode fixar um nível com motivo e prazo (`pinned_until`), auditado.
- **Efeito da mudança:** vale para corridas concluídas **depois** dela. O horário de liberação de cada
  corrida é calculado e gravado na conclusão (`driver_earnings.release_at`). Subir de nível não
  antecipa o que já estava marcado, e descer não atrasa.
- O motorista vê o nível, a regra de liberação e o que falta para subir. Nada de percentual.

### 7.3 Liberação

Trabalho `earnings_release` a cada 5 minutos: pega `driver_earnings` com `status = 'pending_release'` e
`release_at <= now()`, sem trava ativa de liberação (§8.6), e grava `earning_released` por corrida
(uma transação por corrida, chave idempotente). Nenhum dinheiro se move.

### 7.4 Nível e faixa de comissão: juntar ou não?

A decisão 3 já define a faixa de comissão por tempo de plataforma, corridas e nota, que são **os
mesmos critérios** do nível. Ter duas escadas com os mesmos critérios seria confuso para o motorista
("sou premium na comissão e novo no saque?").

**Recomendação: uma escada só**, o nível, com dois efeitos configurados em lugares diferentes:

- o prazo de liberação, em `driver_levels`;
- a comissão, em `platform_fee_rates`, que ganha a coluna `driver_level_slug` (nula = vale para todos os
  níveis). A forma versionada da comissão continua: mudar comissão é publicar versão nova.

A contenção de risco (antifraude, contestação) **não** mexe na comissão: ela segura liberação e saque.
Juntar é decisão do dono (§19, D-M6-12). Enquanto ele não decidir, `driver_level_slug` fica nula em
todas as linhas e a comissão segue por categoria, sem quebrar nada.

---

## 8. Carteira e saque

### 8.1 Chave Pix do próprio motorista

- **No lançamento, só a chave CPF, igual ao CPF do motorista já conferido no cadastro.** Assim a
  titularidade está provada sem depender de consulta ao provedor. O motorista não digita a chave: ele
  confirma "usar meu CPF como chave Pix".
- Outros tipos (e-mail, telefone, aleatória) só entram se o provedor escolhido oferecer consulta que
  devolva o documento do titular (`payouts.lookupPixKey`), e a chave só é aceita se o documento bater
  com o CPF do motorista.
- A chave é guardada cifrada (mesma cifra do gateway, AAD `vb:payout-key:<driver_id>`), com a versão
  mascarada para a tela.

### 8.2 Proteção na troca da chave

- Trocar ou cadastrar a chave exige **reautenticação** (senha ou Google no corpo, como
  `POST /v1/auth/delete-account`) **e** código enviado ao e-mail verificado.
- Depois de trocar, **saque bloqueado por `payout_key_cooldown_hours`** (painel; sugestão 48 h), e
  e-mail de aviso ao motorista.
- O saque sempre carimba a chave usada (`driver_withdrawals.payout_key_id`).

### 8.3 Pedido de saque

`POST /v1/driver/wallet/withdrawals` com `Idempotency-Key`, `{ amountCents }` e a reautenticação no corpo.

Na **mesma transação**:

1. `pg_advisory_xact_lock(hashtextextended('wallet:' || driver_id, 0))`: dois pedidos do mesmo
   motorista entram um de cada vez.
2. Confere: sem trava de saque (§8.6), chave ativa fora do período de espera, nenhum saque aberto
   (índice único parcial garante), valor ≥ `withdrawal_min_cents`, valor ≤ disponível calculado
   **depois** da trava, e limite de `max_withdrawals_per_day`.
3. Grava `driver_withdrawals` (`requested`), o lançamento `withdrawal_requested` e o trabalho
   `withdrawal_send`.

A mesma `Idempotency-Key` devolve o mesmo saque. Um segundo pedido com chave diferente enquanto há um
aberto recebe `409 withdrawal_in_progress`.

O trabalho `withdrawal_send` chama `payouts.sendPix` com a chave de idempotência do saque e leva a
`processing`. O desfecho chega por webhook ou pelo trabalho `withdrawal_sync` (consulta a cada 60 s).
`unknown` nunca reenvia: procura pelo nosso identificador (`findPayoutByExternalReference`).

E-mail ao motorista em todo saque pedido e em todo saque pago ou falho.

### 8.4 Valor mínimo e custo do Pix de saída

- `withdrawal_min_cents` (painel; sugestão R$ 20,00) e `withdrawal_fee_cents` (painel; padrão 0).
- O custo real do Pix de saída é do contrato com o provedor (ver §13: nenhuma das fontes oficiais
  consultadas publica o valor). Ele entra como `payout_fee` em `gateway_fee_expense`.
- Quem paga esse custo é decisão do dono (§19, D-M6-13). Recomendação: a VuumBora absorve, com o
  mínimo e o limite por dia segurando o custo.

### 8.5 Exclusão de conta com saldo

- Saque aberto (`requested`, `processing`, `unknown`): a exclusão é recusada com
  `409 withdrawal_in_progress`, como já acontece com corrida ativa (migração 0055).
- Saldo positivo: o app avisa e oferece sacar o disponível antes. Se o motorista excluir mesmo assim,
  o acesso e o perfil somem, mas carteira, chave Pix e livro-caixa **ficam** (obrigação legal e
  execução do contrato). O que estava a liberar é liberado no horário normal, e o sistema faz um saque
  automático final para a chave CPF dele. Depois disso, a chave é apagada.
- Saldo devedor: a exclusão segue; a dívida fica registrada (D-M6-9).
- A fila de exclusão (`privacy-deletion-service.ts`) ganha esse passo, com teste que confere cartões
  salvos, chave Pix e carteira (lição do M5-5: conferir onde mais o dado vive).

### 8.6 Travas

`driver_payout_holds`, com `scope` ∈ `release`, `withdrawal`, `both`. Nasce pelo painel (motivo da lista
fechada e nota) ou pelo antifraude (sistema). Tem autor, data e quem soltou. **Não** reaproveita
`risk_holds` de propósito: aquela tabela tem teto de 7 dias e nasce só de caso antifraude, e a trava da
carteira pode precisar durar o tempo de uma contestação de cartão.

Motivos (`driver_payout_holds.reason`): `chargeback_open`, `fraud_review`, `document_issue`,
`debt_outstanding`, `owner_request`, `other` (exige nota).

---

## 9. A porta de pagamento (refeita)

O split na criação saiu. A porta agora tem três trabalhos: **cobrar** na conta da VuumBora,
**estornar** e **transferir ao motorista** (saque). As regras de fronteira continuam: SDK de fornecedor
só em `payments/adapters/`; nenhum `if (provider === 'X')` fora do registro; o adaptador não conhece
corrida, comissão nem carteira.

```ts
// Tudo em centavos. Nenhum método lança por falha esperada.
interface PaymentProvider {
  readonly id: ProviderId;
  readonly environment: PaymentEnvironment;
  testConnection(): Promise<ConnectionTestResult>;                        // já existe

  customers: {
    ensureCustomer(payer: PayerRef): Promise<Outcome<{ customerRef: string }>>;
    saveCard(customerRef: string, oneTimeCardToken: string): Promise<Outcome<SavedCardView>>;
    removeCard(customerRef: string, cardRef: string): Promise<Outcome<void>>;
  };

  pix?: {
    createCharge(intent: ChargeIntent): Promise<Outcome<PixChargeView>>;   // copia e cola + vencimento
    cancelCharge(paymentRef: string): Promise<Outcome<void>>;
  };
  card?: {
    charge(intent: ChargeIntent & { customerRef: string; cardRef: string }): Promise<Outcome<CardChargeView>>; // autoriza e captura
  };

  getPayment(paymentRef: string): Promise<Outcome<ProviderPaymentView>>;
  findByExternalReference(externalReference: string): Promise<Outcome<ProviderPaymentView | null>>;
  refund(paymentRef: string, amountCents: number, idempotencyKey: string): Promise<Outcome<RefundView>>;

  payouts?: {
    sendPix(order: PayoutOrder): Promise<Outcome<PayoutView>>;
    getPayout(payoutRef: string): Promise<Outcome<PayoutView>>;
    findPayoutByExternalReference(externalReference: string): Promise<Outcome<PayoutView | null>>;
    lookupPixKey?(key: PixKey): Promise<Outcome<{ ownerDocument: string }>>; // só se o provedor oferecer
  };

  readNotification(rawBody: Buffer, headers: Readonly<Record<string, string>>): NotificationCheck; // assinatura + referência
  listSettlements(range: { fromIso: string; toIso: string }): Promise<Outcome<readonly SettlementLine[]>>;
}

interface ChargeIntent {
  amountCents: number;          // preço da cotação; sem split
  externalReference: string;    // payments.id
  idempotencyKey: string;
  description: string;          // "Corrida VuumBora", sem endereço
  payer: PayerRef;              // identificador e e-mail; CPF só se o contador disser que precisa
  expiresInSeconds?: number;    // Pix
}

interface PayoutOrder {
  amountCents: number;          // net_cents do saque
  pixKey: PixKey;               // { type: 'cpf' | 'email' | 'phone' | 'evp'; value: string }
  ownerDocument: string;        // CPF do motorista, para o provedor conferir quando souber
  externalReference: string;    // driver_withdrawals.id
  idempotencyKey: string;
  description: string;
}

type Outcome<T> = { kind: 'ok'; value: T } | { kind: 'refused'; reason: GatewayRefusal } | { kind: 'unknown' };

type GatewayRefusal =
  'card_declined' | 'insufficient_funds' | 'card_expired' | 'fraud_suspected' |
  'pix_key_invalid' | 'pix_key_owner_mismatch' | 'insufficient_platform_balance' |
  'invalid_request' | 'other';

type ProviderPaymentStatus = 'pending' | 'in_review' | 'confirmed' | 'refused' | 'cancelled' | 'expired' | 'refunded' | 'unknown';
type ProviderPayoutStatus = 'processing' | 'paid' | 'failed' | 'unknown';
```

Regras:

- **`unknown` na criação** (cobrança ou saque): procurar por `externalReference` antes de repetir, e
  repetir só com a **mesma** chave de idempotência. É o que impede cobrança ou saque em dobro.
- **Ambiente carimbado:** estorno, consulta, webhook e saque usam o `provider` e o `environment`
  gravados na linha. Desligar a cobrança nova não impede estornar nem pagar saque já pedido.
- **Roteamento:** `payment_settings` ganha `payout_provider` (padrão `NONE`). Sem provedor de saque, o
  pedido de saque responde `503 payout_unavailable` e o dinheiro continua na carteira.
- **`FAKE` nunca em instância de produção**, com teste próprio.

---

## 10. Webhook

`POST /v1/payments/webhooks/:provider`: sem cookie, sem CORS, corpo bruto preservado, limite de 64 KB,
limite por endereço próprio.

| Caso | Resposta | O que grava |
|---|---|---|
| Provedor sem adaptador | `404 provider_unknown` | Nada |
| Assinatura inválida | `401 signature_invalid` | Linha com `signature_valid = false`, só hash e tamanho, nunca o corpo |
| Assinatura válida | `200 { ok: true }` rápido | Corpo cru na caixa de entrada e trabalho `payment_sync` ou `withdrawal_sync`, na mesma transação |
| Repetida | `200 { ok: true }` | Nada novo (`UNIQUE (provider, dedupe_key)`) |

O trabalho acha a linha pela referência, consulta o provedor no ambiente carimbado, confere valor, faz a
transição por `UPDATE` condicional e grava o lançamento na **mesma** transação. Valor divergente não
muda nada e abre alerta `amount_mismatch`.

---

## 11. Tabelas (Cronos) — nomes fechados

Migrações a partir da `0070`, com rollback, GRANT explícito e teste no `runtime-role.test.ts`. Nunca
`DELETE` nem `TRUNCATE` para o papel da API em tabela de dinheiro. Tabela com dono único de escrita
(livro-caixa) é só `SELECT, INSERT`.

| Tabela | Colunas principais | Restrições | API |
|---|---|---|---|
| `passenger_payment_methods` | `id`, `account_id`, `provider`, `environment`, `provider_customer_ref`, `provider_card_ref`, `brand`, `last4`, `exp_month`, `exp_year`, `created_at`, `removed_at` | `last4 ~ '^[0-9]{4}$'`; único `(provider, environment, provider_card_ref)`; nenhuma coluna para número, CVV ou nome impresso | SELECT, INSERT, UPDATE (`removed_at`) |
| `payments` | `id`, `trip_id`, `kind` (`ride`, `cancellation_fee`), `method` (`pix`, `card`), `passenger_payment_method_id`, `provider`, `environment`, `provider_payment_ref`, `provider_release_at`, `idempotency_key`, `amount_cents`, `status`, `status_seq`, `refused_reason`, `refunded_cents`, `gateway_fee_cents`, `pix_copy_paste`, `pix_expires_at`, `confirmed_at`, `confirmed_after_close`, `needs_review`, `created_at`, `updated_at` | `refunded_cents BETWEEN 0 AND amount_cents`; único `(provider, environment, provider_payment_ref)`; único `idempotency_key`; um pagamento vivo de corrida por viagem (índice único parcial em `trip_id` com `kind = 'ride'` e `status IN ('created','pending','in_review','confirmed','partially_refunded')`); valores, carimbos e `trip_id` imutáveis; `status_seq` só o gatilho muda | SELECT, INSERT, UPDATE por coluna |
| `payment_refunds` | `id`, `payment_id`, `amount_cents`, `reason`, `note`, `requested_by_admin`, `requested_by_system`, `idempotency_key`, `provider_refund_ref`, `status`, `created_at`, `confirmed_at` | `amount_cents > 0`; único `idempotency_key`; exatamente um autor; `reason = 'other'` exige `note` | SELECT, INSERT, UPDATE (`status`, `provider_refund_ref`, `confirmed_at`) |
| `payment_webhook_events` | `id`, `provider`, `received_at`, `signature_valid`, `dedupe_key`, `body_sha256`, `body_size`, `raw_body`, `subject_kind` (`payment`, `withdrawal`), `subject_id`, `processed_at`, `outcome` | único `(provider, dedupe_key)` quando válida; `raw_body` nulo quando inválida; retenção de 90 dias no corpo | SELECT, INSERT, UPDATE (`subject_*`, `processed_at`, `outcome`) |
| `ledger_journals` | `id`, `kind`, `idempotency_key`, `payment_id`, `refund_id`, `trip_id`, `withdrawal_id`, `driver_id`, `created_by_admin`, `reason`, `created_at` | `kind` na lista do §6.3; único `idempotency_key`; `adjustment` exige `reason` e `created_by_admin` | SELECT, INSERT |
| `ledger_entries` | `journal_id`, `line_no`, `account`, `driver_id`, `payment_id`, `provider`, `environment`, `amount_cents` | `amount_cents <> 0`; `account` na lista do §6.2; `driver_*` exigem `driver_id`; `trip_escrow` exige `payment_id`; `gateway_clearing` exige `provider` e `environment`; gatilho **adiado** recusa a transação se o lançamento não somar zero; gatilho recusa UPDATE e DELETE | SELECT, INSERT |
| `driver_earnings` | `trip_id` (PK), `driver_id`, `payment_id`, `fare_cents`, `platform_fee_cents`, `net_cents`, `commission_bp`, `driver_level_slug`, `release_at`, `status`, `released_at`, `reversed_cents`, `created_at` | `fare_cents = platform_fee_cents + net_cents`; `reversed_cents BETWEEN 0 AND net_cents`; `status IN ('pending_release','released')` | SELECT, INSERT, UPDATE (`status`, `released_at`, `reversed_cents`) |
| `driver_levels` | `slug` (PK), `display_name`, `rank`, `release_kind` (`weekly`, `after_hours`, `end_of_day`), `release_weekday`, `release_after_hours`, `release_hour`, `min_days_since_approval`, `min_completed_trips`, `min_rating`, `max_driver_cancel_rate_bp`, `updated_by`, `updated_at`, `config_version` | três linhas semeadas (`novo`, `confiavel`, `premium`); `rank` único; campos de liberação coerentes com `release_kind` | SELECT, UPDATE por coluna (linha semeada, sem INSERT) |
| `driver_level_assignments` | `id`, `driver_id`, `level_slug`, `effective_at`, `source` (`approval`, `auto_up`, `auto_down`, `admin`), `reason`, `admin_id`, `pinned_until` | `admin` exige `admin_id` e `reason`; nível vigente = o mais recente | SELECT, INSERT |
| `driver_payout_keys` | `id`, `driver_id`, `key_type` (`cpf`, `email`, `phone`, `evp`), `key_value_enc`, `key_masked`, `owner_verified_by` (`own_cpf`, `provider_lookup`), `created_at`, `usable_from`, `removed_at` | uma chave ativa por motorista (índice único parcial em `driver_id` onde `removed_at IS NULL`) | SELECT, INSERT, UPDATE (`removed_at`) |
| `driver_withdrawals` | `id`, `driver_id`, `idempotency_key`, `amount_cents`, `fee_cents`, `net_cents`, `payout_key_id`, `provider`, `environment`, `provider_payout_ref`, `provider_transaction_ref`, `status`, `status_seq`, `failure_reason`, `requested_at`, `processing_at`, `paid_at`, `failed_at` | `net_cents = amount_cents − fee_cents`, `net_cents > 0`; único `(driver_id, idempotency_key)`; **um saque aberto por motorista** (índice único parcial em `driver_id` com `status IN ('requested','processing','unknown')`); valores e chave imutáveis | SELECT, INSERT, UPDATE por coluna |
| `driver_payout_holds` | `id`, `driver_id`, `scope`, `reason`, `note`, `created_by_admin`, `created_by_system`, `created_at`, `lifted_at`, `lifted_by` | exatamente um autor; `other` exige `note` | SELECT, INSERT, UPDATE (`lifted_*`) |
| `wallet_settings` | `id = 1`, `payment_window_seconds` (120-1800), `withdrawal_min_cents`, `withdrawal_fee_cents`, `max_withdrawals_per_day`, `payout_key_cooldown_hours`, `debt_demotion_cents`, `updated_by`, `updated_at`, `config_version` | linha semeada; editável pelo painel (papel `dono`) | SELECT, UPDATE por coluna |
| `reconciliation_runs` | `id`, `provider`, `environment`, `business_date`, `status`, `ledger_total_cents`, `provider_total_cents`, `mismatch_count`, `started_at`, `finished_at` | único `(provider, environment, business_date)` | SELECT, INSERT, UPDATE |
| `reconciliation_items` | `run_id`, `subject_kind` (`payment`, `refund`, `withdrawal`), `provider_ref`, `subject_id`, `kind` (`missing_in_ledger`, `missing_in_provider`, `amount_diff`, `fee_diff`, `status_diff`), `ledger_cents`, `provider_cents`, `resolved_by`, `resolved_at`, `resolution_note` | — | SELECT, INSERT, UPDATE (resolução) |
| `payment_fake_gateway_records` | estado do FAKE (cobranças, estornos, saques, liquidações) | só usada pelo adaptador FAKE | SELECT, INSERT, UPDATE |
| `trips` (colunas novas) | `payment_method` (`pix`, `card`, `test`), `passenger_payment_method_id`, `platform_fee_version_id` (no pedido), `commission_bp` e `driver_level_slug` (no aceite, copiados da oferta) | `billing_mode = 'billed'` exige `platform_fee_version_id` e `payment_method <> 'test'`; `commission_bp` não nulo em corrida cobrada `completed` | — |
| `trip_offers` (colunas novas) | `commission_bp`, `driver_level_slug` | não nulos em corrida cobrada | — |
| `payment_settings` (coluna nova) | `payout_provider` (padrão `NONE`) | mesmo formato das outras duas | UPDATE |
| `platform_fee_rates` (coluna nova, **só se D-M6-12 = juntar**) | `driver_level_slug` NULL = todos os níveis | unicidade passa a `(version_id, category_slug, COALESCE(driver_level_slug, ''))` | — |
| `jobs` | `jobs_kind_valid` ganha `payment_create`, `payment_sync`, `payment_window`, `payment_refund`, `earnings_release`, `withdrawal_send`, `withdrawal_sync`, `driver_level_recalc`, `reconcile_daily` | — | — |

---

## 12. Rotas

Envelope de sempre: `{ ok: true, data }` ou `{ ok: false, error: { code, message, fields? } }`. Toda
escrita exige `Idempotency-Key`. Erro de provedor nunca repassa o texto do provedor.

### 12.1 Passageiro

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /v1/payment-methods` | — | `{ pix: { available }, card: { available, provider, publicKey }, cards: [{ id, brand, last4, expMonth, expYear }] }` | `503 unavailable` |
| `POST /v1/payment-methods/cards` | `{ cardToken }` | cartão salvo | `422 validation_failed`, `422 card_refused`, `503 payment_unavailable` |
| `DELETE /v1/payment-methods/cards/:id` | — | `204` | `404 not_found`, `409 card_in_use` |
| `POST /v1/trips` (muda) | `paymentMethodId`: `"pix"`, id do cartão, ou `"test"` (só fora de produção) | `{ tripId, status: "requested", payment }` (`payment` no formato do `GET` abaixo) | novos: `409 payment_method_unavailable`, `503 payment_unavailable` |
| `GET /v1/trips/:id/payment` | — | `{ status, statusSeq, method, amountCents, card?: { brand, last4 }, pix?: { copyPaste, expiresAt }, refusedReason?, refundedCents, refundStatus? }` | `404 not_found` |
| `POST /v1/trips/:id/payment/retry` | `{ paymentMethodId }` | pagamento novo | `409 payment_not_retryable` (corrida fora de `requested` ou pagamento não recusado), `409 payment_window_closed`, `503 payment_unavailable` |
| `POST /v1/trips/:id/cancel` (muda) | igual a hoje | igual, mais `refund?: { amountCents, status }` | igual a hoje |
| `GET /v1/trips/:id/receipt` (muda) | — | ganha `payment: { method, card?, status, amountCents, refundedCents }` | igual a hoje |

### 12.2 Motorista

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| Oferta (socket e `GET` da oferta) (muda) | — | `estimatedPayout` = líquido; ganha `fareCents`, `platformFeeCents` | — |
| `GET /v1/driver/trips/:id` e `/current` (mudam) | — | ganham `earnings: { fareCents, platformFeeCents, netCents }` | — |
| `GET /v1/driver/summary/today` e `GET /v1/driver/trips` (mudam) | — | `earningsCents` = **líquido** nas corridas cobradas; corridas de teste continuam como hoje | — |
| `GET /v1/driver/wallet` | — | `{ pendingCents, availableCents, withdrawingCents, withdrawnCents, earnedByMethod: { pixCents, cardCents }, nextReleaseAt, level: { slug, name, releaseRuleText, nextLevel?: { name, missing: [...] } }, payoutKey: { masked, usableFrom } \| null, holds: { release, withdrawal }, minWithdrawalCents, withdrawalFeeCents }` | — |
| `GET /v1/driver/wallet/entries?cursor` | — | extrato: `earning`, `release`, `refund`, `withdrawal`, `adjustment`, cada um com valor, corrida e `paymentMethod` (`pix` ou `card`; nulo em saque e ajuste) | `422` |
| `PUT /v1/driver/wallet/payout-key` | `{ keyType: "cpf", password \| google, emailCode }` | chave mascarada e `usableFrom` | `403 reauth_required`, `422 email_code_invalid`, `409 cpf_not_verified` |
| `POST /v1/driver/wallet/payout-key/email-code` | — | `204` | limite por conta |
| `POST /v1/driver/wallet/withdrawals` | `{ amountCents, password \| google }` | saque | `403 reauth_required`, `409 withdrawal_in_progress`, `409 insufficient_available`, `422 below_minimum`, `409 payout_key_missing`, `409 payout_key_cooling_down`, `409 daily_limit_reached`, `423 wallet_on_hold`, `503 payout_unavailable` |
| `GET /v1/driver/wallet/withdrawals?cursor` e `/:id` | — | saques com situação | `404` |

Motorista com trava `withdrawal` ou `both` vê o saldo, mas não saca. A trava não esconde valor.

### 12.3 Painel (`financeiro` e `dono`; `operacao` lê o bloco da corrida)

| Método e caminho | Corpo | Resposta | Erros |
|---|---|---|---|
| `GET /v1/admin/payments?status&method&from&to&tripId&needsReview&cursor` | — | lista | `422` |
| `GET /v1/admin/payments/:id` | — | pagamento, estornos, eventos (sem corpo cru), lançamentos | `404` |
| `POST /v1/admin/payments/:id/refunds` | `{ amountCents, reason, note? }` + confirmação reforçada | estorno | `409 refund_exceeds_balance`, `409 payment_not_refundable`, `503` |
| `POST /v1/admin/payments/:id/complete-review` | `{ outcome: "keep" \| "refund_all" \| "refund_partial", amountCents? }` | pagamento | `409 not_in_review` |
| `POST /v1/admin/payments/:id/sync` | — | pagamento reconsultado | `503` |
| `GET /v1/admin/drivers/:id/wallet` | — | os quatro números, nível, travas, chave mascarada, extrato | `404` |
| `POST /v1/admin/drivers/:id/payout-holds` | `{ scope, reason, note? }` + confirmação reforçada | trava | `422` |
| `POST /v1/admin/payout-holds/:id/lift` | `{ note }` | trava | `409 already_lifted` |
| `POST /v1/admin/drivers/:id/level` | `{ levelSlug, reason, pinnedUntil? }` | atribuição | `422` |
| `GET /v1/admin/withdrawals?status&from&to&driverId&cursor` e `/:id` | — | saques | `422`, `404` |
| `POST /v1/admin/withdrawals/:id/sync` | — | saque reconsultado | `503` |
| `GET` e `POST /v1/admin/settings/driver-levels` (só `dono` escreve) | níveis e critérios | — | `422` |
| `GET` e `POST /v1/admin/settings/wallet` (só `dono` escreve) | `wallet_settings` | — | `422` |
| `GET /v1/admin/ledger?driverId&tripId&from&to&cursor` | — | lançamentos | `422` |
| `POST /v1/admin/ledger/adjustments` (só `dono`) | `{ debitAccount, creditAccount, driverId?, amountCents, reason }` + confirmação reforçada | lançamento | `422` |
| `GET /v1/admin/reconciliation?date`, `POST /v1/admin/reconciliation/runs`, `POST /v1/admin/reconciliation/items/:id/resolve` | — | conciliação | `404`, `409` |
| `GET /v1/admin/finance/summary?from&to` | — | recebido, retido, comissão, taxas do provedor, estornos, saldo total das carteiras (a liberar, disponível, em saque), saldo devedor | `422` |

Toda escrita grava no `admin_audit_log` com antes e depois, **sem** token, chave Pix completa nem
referência de cartão.

### 12.4 Só fora de produção

`POST /v1/dev/fake-payments/:id/pay`, `POST /v1/dev/fake-payments/:id/fail` (`{ as }`),
`POST /v1/dev/fake-payouts/:id/settle` (`{ as: "paid" | "failed" }`). Registradas só fora de produção,
pelo mesmo mecanismo que força `ALLOW_UNBILLED_TRIPS` desligada em produção.

---

## 13. Provedores, conta da VuumBora e o que muda

### 13.1 O que as fontes oficiais dizem (consultadas em 02/01/2027)

Só o que está escrito na fonte. Preço de saque **não** aparece em nenhuma delas.

| Provedor | Saída por Pix para terceiro | Carteira por motorista mantida pelo provedor | Fonte |
|---|---|---|---|
| **Mercado Pago** | A API de **Payouts** cria "uma ou várias transferências de dinheiro para contas Mercado Pago ou contas bancárias externas, além de transferências via Pix", a partir da conta Mercado Pago de origem, que precisa ter saldo; o destinatário precisa de chave Pix | Não encontrei na página | `mercadopago.com.br/developers/pt/docs/money-out/landing` |
| **Asaas** | Transferência para outra instituição por Pix ou TED, com chave dos tipos `CPF`, `CNPJ`, `EMAIL`, `PHONE`, `EVP` | **Subcontas**; transferência entre contas Asaas **vinculadas** pelo `walletId` ("na maioria dos casos... concluída imediatamente"); **Conta Escrow** que "permite reter temporariamente valores recebidos por uma subconta até o encerramento da garantia", com liberação automática na data, manual pela API (com a chave da conta principal) ou ao desabilitar. Taxas: "Consulte os valores aplicáveis ao seu contrato" | `docs.asaas.com/docs/transferencia-para-contas-de-outra-instituicao-pix-ted`, `/transferencia-para-conta-asaas`, `/introducao-conta-escrow`, `/desbloqueio-dos-valores`, `/subcontas` |
| **Pagar.me** | Transferência do saldo de um **recebedor** para a conta bancária dele; o objeto tem `fee` ("Taxa cobrada pela transferência, em centavos") e tipo `ted`, `doc` ou `credito_em_conta` (Pix não aparece no objeto) | **Recebedor** com saldo próprio; saque automático configurável (`transfer_enabled`, `transfer_interval` diário, semanal ou mensal) ou saque manual; a conta bancária do recebedor só troca por outra **do mesmo CPF ou CNPJ** | `docs.pagar.me/docs/recebedores-2`, `/reference/objeto-transferência`, `/reference/atualizar-informações-de-transferência-1` |
| Efí | Não reconferido nesta rodada | — | — |

Leitura para o desenho (minha, não da fonte):

- **O valor da corrida só pode ir ao motorista depois**, porque ele não existe no pagamento. Nos três, o
  caminho que cabe é: cobrar na conta da VuumBora e transferir depois.
- No **Pagar.me**, o recebedor só ganha saldo pela divisão na criação do pagamento; não encontrei na
  documentação transferência da conta principal para o saldo de um recebedor depois. **Pergunta ao
  comercial.**
- No **Asaas**, a combinação subconta + transferência entre contas vinculadas permitiria guardar o saldo
  liberado **na subconta do motorista**, no provedor, em vez de na conta da VuumBora. O Pix de entrada
  fixo, que tirou o Asaas da comparação de 22/11, continua valendo e precisa de preço atualizado.
- No **Mercado Pago**, o Payouts cobre o saque por Pix a partir da conta da VuumBora.

### 13.2 Duas formas de guardar a carteira

| | **W1. Carteira no nosso livro-caixa** | **W2. Subconta do motorista no provedor** |
|---|---|---|
| Onde fica o dinheiro | Tudo na conta da VuumBora no provedor; a carteira é o nosso livro-caixa | O retido fica na conta da VuumBora; na **liberação**, o líquido é transferido para a subconta do motorista, e o saque sai de lá |
| Serve para | Mercado Pago (Payouts), Asaas, Pagar.me (a confirmar Pix) | Asaas (pela fonte); os outros, a confirmar |
| A favor | Neutro; uma integração de saída só; o contrato acima funciona sem mudar | O saldo do motorista fica em conta em nome dele numa instituição do ramo, fora do caixa da VuumBora |
| Contra | A VuumBora guarda dinheiro de terceiros (ver §13.3) | Uma subconta por motorista, com cadastro e verificação no provedor e possível taxa por subconta; a liberação passa a mover dinheiro (transferência); mais um ponto de falha |

**O contrato deste documento é o W1**, e o W2 entra sem refazer nada: o lançamento `earning_released`
ganha uma transferência para a subconta (`payouts.moveToDriverAccount`, opcional na porta), e o saque
passa a sair da subconta. A escolha é do dono, **depois** de ouvir o advogado e o contador (§19,
D-M6-14).

### 13.3 O que muda por o dinheiro passar pela conta da VuumBora

Não afirmo o que a lei diz: não li a norma nesta rodada. São as perguntas que precisam de resposta por
escrito antes de cobrar de verdade.

**Para o advogado (regulatório):**

1. Manter saldo de motoristas numa carteira e pagá-lo quando eles pedem caracteriza atividade que exige
   autorização do Banco Central (conta de pagamento ou instituição de pagamento)? Existe enquadramento
   que dispense, pelo volume ou pela forma?
2. Se o saldo ficar em subconta do motorista num provedor autorizado (W2), isso resolve ou só reduz?
3. Reter o dinheiro do motorista por até uma semana (nível novo) precisa estar escrito no termo do
   motorista, com o prazo de cada nível?
4. Saldo de motorista que sai do app (exclusão de conta, inatividade): por quanto tempo guardar e como
   devolver?

**Para o contador (fiscal):**

1. Com o valor inteiro entrando na conta da VuumBora, a receita é a corrida inteira ou só a comissão
   (intermediação)? Isso muda imposto e nota.
2. Nota fiscal da comissão e ISS em Natal; e se a VuumBora precisa emitir algo ao passageiro pela
   corrida inteira.
3. O saldo das carteiras como passivo (dinheiro de terceiros), separado do caixa próprio: como
   contabilizar e se precisa de conta bancária separada.
4. O motorista recebendo como pessoa física: há retenção ou informe de rendimentos a fazer?
5. O CPF do passageiro precisa ir ao gateway na cobrança?

**Para o provedor (comercial):**

1. Custo do Pix de entrada, do cartão à vista, do estorno de cartão e **do Pix de saída por saque**.
2. Limite de saques por dia e por valor; se confere a titularidade da chave Pix (devolve o documento do
   titular).
3. Reter o dinheiro na conta da empresa por até 7 dias e pagar terceiros depois: o contrato permite, e
   com qual cadastro de cada motorista (KYC)?
4. Prazo de contestação de cartão e como ela chega (webhook?), porque o saque pode já ter saído.

### 13.4 Mercado Pago (D-03, escolhido em 02/01/2027): o que a documentação muda

Fontes oficiais lidas em 02/01/2027: `/docs/payouts/*` e `/reference/online-payments/*` em
`mercadopago.com.br/developers/pt`.

| Ponto | O que está escrito | Consequência |
|---|---|---|
| Envio do Pix | `POST /v1/payouts`, com `X-Idempotency-Key` e `external_reference` obrigatórios; `202` é "aceito", não "pago" | `processing` até a consulta confirmar |
| Assinatura | Em produção, corpo assinado com par de chaves Ed25519 nosso; a chave pública é entregue à equipe de Integrações deles | Chave privada cifrada como as demais credenciais; pedir a habilitação cedo |
| Procurar por referência | O mapa de rotas só lista consulta por ID; por `external_reference` não consta | Em `unknown` sem ID, repetir **só** com a mesma chave de idempotência e o mesmo corpo. A validade dessa chave não consta: confirmar com eles antes de ligar. Sem confirmação, o saque vai para conferência manual |
| Quando é "pago" | `success` + `accredited`. `approved` vazio é "ainda não processada"; `success` + `in_progress` é "ainda não creditada" | Só `success` + `accredited` vira `paid`; qualquer par desconhecido vira `unknown` |
| Dois identificadores | Lote e transação têm IDs próprios | `driver_withdrawals` guarda os dois |
| Titular da chave | Não há campo para o CPF esperado | Mantém a regra do §8.1: só chave CPF, igual ao CPF conferido |
| Saldo disponível | O envio exige saldo disponível; cada pagamento traz `money_release_date` | `payments.provider_release_at`. Ver abaixo |

**Cartão pode liberar depois do motorista.** Se o prazo do cartão contratado na conta for maior que o prazo do
nível, o motorista terá saldo liberado e a conta da VuumBora, não. O prazo de cada meio é escolhido na conta
do provedor. Regras: o painel mostra saldo disponível no provedor contra saldo liberado dos motoristas; sem
saldo, o saque falha com `insufficient_platform_balance` e o valor volta à carteira.

**A confirmar com o Mercado Pago:** custo por Pix enviado, habilitação do Payouts para a conta, limites por
dia, validade da chave de idempotência e prazo de liberação de cada meio.

---

## 14. O provedor simulado (FAKE)

Estado em `payment_fake_gateway_records`, para sobreviver a reinício.

- **Cartão:** tokens mágicos `fake_card_ok`, `fake_card_declined`, `fake_card_insufficient`,
  `fake_card_review` (aprova em 30 s).
- **Pix de entrada:** texto copia e cola falso e marcado; paga por `/v1/dev/fake-payments/:id/pay` ou
  sozinho depois de N segundos, se a homologação ligar; pagamento **depois** do vencimento, para provar
  o estorno automático.
- **Saque:** chaves mágicas que dão `paid`, `failed` (`pix_key_invalid`), `unknown` (e depois `paid`) e
  titular diferente.
- **Webhook assinado** com o segredo do ambiente, enviado para a nossa rota pública.
- **Defeitos de propósito:** webhook repetido 10 vezes, fora de ordem, atrasado, assinatura errada,
  `unknown` na criação com a cobrança feita, e liquidação com um centavo de diferença.
- **Pelo app, só com o FAKE:** botão "Simular pagamento" na tela do Pix (pagar, recusar, pagar atrasado) e
  `/v1/dev/fake-earnings/:tripId/release` para adiantar a liberação. Ambos recusados em produção, com teste.
- **Liquidação e taxa simulada** fixa por meio, para exercitar `gateway_fee_expense` e `payout_fee`.

---

## 15. Conciliação

A prova de ponta a ponta do M6 com o FAKE é o `docs/roteiro-fluxo-real.md`.

- Trabalho `reconcile_daily` às 06:00 (Natal) para o dia anterior, por provedor e ambiente, e manual pelo
  painel.
- Casa por referência do provedor: cobranças, estornos e **saques**. Cada diferença vira item.
- Diferença de um centavo gera alerta por e-mail ao financeiro (mesmo serviço de alerta do backup).
- Duas provas por dia: `gateway_clearing` = saldo do provedor; e soma das carteiras + retido
  (`trip_escrow`) + comissão ainda no provedor = `gateway_clearing`. A segunda mostra que o dinheiro dos
  motoristas está todo lá.
- Critério do M6: 200 corridas em sandbox, com Pix, cartão, cancelamentos, estornos antes e depois da
  conclusão, liberações e saques, fecham ao centavo.

---

## 16. Telas afetadas (sem redesenhar cards existentes)

O visual atual fica (decisão de 01/01/2027). Muda conteúdo e estado, com os componentes que já
existem. Toda entrega de tela vai ao dono com imagem.

### 16.1 App do passageiro

| Tela | Mudança |
|---|---|
| `confirmacao.tsx` | A lista `PaymentMethodOption` vem de `GET /v1/payment-methods`: Pix, cartões salvos e "Adicionar cartão". O botão passa a dizer "Pagar e pedir" |
| **Pagamento** (nova, a P12 do plano) | Pix: QR, copiar, contagem até o vencimento, "Cancelar pedido". Cartão: "Cobrando…", e recusado com "Escolher outra forma". Ao confirmar, segue para a busca que já existe |
| **Adicionar cartão** (nova) | Componente do provedor. Até o gateway ser escolhido, só a versão de homologação com os tokens do FAKE |
| `corrida.tsx` | Sem estado novo de pagamento (a corrida só existe paga). Se "ninguém aceitou" ou o passageiro cancelar, a mensagem diz que o estorno foi pedido e em quanto tempo costuma cair |
| `concluida.tsx`, `historico-detalhe.tsx` | Linha de pagamento no recibo: forma, final do cartão, situação e estorno |
| `perfil` | "Formas de pagamento": listar e remover cartões |

### 16.2 App do motorista

| Tela | Mudança |
|---|---|
| `oferta.tsx` | O valor em destaque passa a ser o **líquido**; linha com valor da corrida e comissão em reais, dentro do card atual |
| `corrida.tsx`, `finalizada.tsx` | Valor da corrida, comissão e líquido; "o líquido entra na sua carteira e fica disponível em <data>" |
| `index.tsx` (resumo), `historico.tsx`, `historico-detalhe.tsx` | Líquido; o detalhe mostra valor, comissão e líquido, sem percentual |
| **Carteira** (nova, a M11 do plano) | Quatro números (a liberar, disponível, em saque, sacado), próxima liberação, nível e o que falta para subir, extrato, botão "Sacar". Trava e saldo devedor aparecem com explicação |
| **Sacar** (nova) | Valor (mínimo e custo, se houver), chave mascarada, senha, confirmação; situação do saque depois |
| **Chave Pix** (nova) | "Usar meu CPF como chave Pix", senha e código do e-mail; aviso do período de espera |

### 16.3 Painel

| Tela | Mudança |
|---|---|
| `PaymentSettingsPage.tsx` | Roteamento ganha o provedor de saque; endereço do webhook para copiar |
| **Financeiro › Pagamentos** (nova) | Lista, fila "Revisar", detalhe, estorno |
| **Financeiro › Saques** (nova) | Lista, situação, reconsulta |
| **Financeiro › Carteiras** (nova) | Por motorista: quatro números, nível, travas (criar e soltar), extrato |
| **Financeiro › Conciliação** (nova) | Execuções, diferenças, resolução |
| **Configurações › Níveis e carteira** (nova, só dono edita) | Critérios e liberação de cada nível; mínimo, custo e limites de saque; janela do Pix |
| Detalhe da corrida e do motorista (existem) | Bloco de pagamento e de carteira, somente leitura |

---

## 17. Fatias, em ordem

**Livre** = não depende de decisão do dono. Toda fatia de dinheiro passa pela Íris e pela Órion antes da
`main`. Rota nova leva as três camadas: servidor, `packages/api-client` e tela.

| # | Fatia | Dono | Depende de | Critério de aceite | |
|---|---|---|---|---|---|
| **PG0b** | Refazer no domínio: situações do §5 (pagamento, estorno, ganho, saque), contas e construtores do §6, cálculo de `release_at` por `release_kind`, números da carteira. **Aproveita** `calculatePaymentSplit`, `buildLedgerLine`, `assembleLedgerJournal` | Vega | — | Todo lançamento do §6.3 soma zero; estorno depois da conclusão divide `x`/`y` certo; `release_at` certo nos três tipos com virada de dia e semana no fuso de Natal; transição fora da tabela recusada | Livre |
| **PG1** | Migração 0070: todas as tabelas do §11 menos `passenger_payment_methods` e a coluna condicional de `platform_fee_rates` | Cronos | PG0b | Lançamento que não soma zero recusado no fim da transação; UPDATE e DELETE no livro-caixa dão `42501`; dois pagamentos vivos e dois saques abertos dão `23505`; níveis semeados; rollback reversível; suíte inteira verde | Livre |
| **PG2** | Porta nova e FAKE completo (§9, §14), teste de arquitetura, `payout_provider` no roteamento | Vega | PG1 | Regras da fronteira viram teste; FAKE recusado em produção; todo desfecho coberto | Livre |
| **PG3** | Webhook e `payment_sync`/`withdrawal_sync` | Vega | PG2 | 10 webhooks iguais = 1 lançamento; assinatura inválida = 0 lançamentos e 1 registro sem corpo; "pago" no webhook com consulta "pendente" não muda nada | Livre |
| **PG4** | Pagar ao pedir, Pix: corrida espera em `requested`, despacho só com `confirmed`, janela, desistência, pagamento tardio com estorno, ninguém aceitou com estorno, cancelamento com estorno | Vega | PG3 | Corrida sem pagamento confirmado nunca gera oferta (teste na rota, não só no serviço); cada caso do §3 com teste de integração | Livre |
| **PG5** | Pagar ao pedir, cartão: cartão salvo (`passenger_payment_methods`), cobrança na hora, recusa e nova forma | Vega + Cronos | PG4 | Nenhuma coluna aceita número de cartão; recusa mantém a corrida em `requested` até a janela | Livre |
| **PG6** | Comissão fixada na oferta, copiada no aceite, apagada na desistência; conclusão grava `trip_completed` e `driver_earnings`; troca de fonte do líquido na oferta, corrida, finalizada, resumo e histórico | Vega | PG4 | Oferta, finalizada, carteira, histórico e resumo devolvem o mesmo `netCents` para a mesma corrida; troca de motorista não cobra de novo | Livre |
| **PG7** | Níveis: atribuição na aprovação, recálculo diário, descida por evento, fixação pelo painel; `earnings_release` | Vega + Cronos | PG6 | Liberação no horário de cada nível; mudança de nível não mexe em `release_at` já gravado; trava de liberação segura | Livre (os números de critério são do dono, e o painel já nasce com a proposta) |
| **PG8** | Carteira e saque: chave CPF, troca protegida, pedido idempotente com trava por motorista, envio, falha com devolução, `unknown`, saldo devedor, exclusão de conta com saldo | Vega | PG7 | Dois pedidos simultâneos geram um saque (teste dentro da janela da corrida, não por contagem de conexões); falha devolve ao disponível; saque bloqueado na espera da chave e com saldo negativo | Livre |
| **PG9** | `packages/api-client`: tipos, adaptador HTTP e simulador das rotas do §12.1 e §12.2 | Vega | PG5, PG8 (formatos) | Testes de contrato do simulador iguais aos da API | Livre |
| **PG10** | Telas do passageiro (§16.1) contra o FAKE | Lyra | PG9 | Pix ponta a ponta na homologação; recusa e nova forma; desistência; estorno; recibo. Imagens ao dono | Livre (menos o campo real do cartão) |
| **PG11** | Telas do motorista (§16.2) | Lyra | PG9 | Líquido igual nas cinco telas; carteira e saque ponta a ponta com FAKE; trava e saldo devedor explicados. Imagens ao dono | Livre |
| **PG12** | Painel financeiro e configurações (§16.3) | Vega + Lyra | PG8 | Teste por papel (suporte não vê financeiro); toda escrita com linha no `admin_audit_log`; estorno acima do saldo recusado | Livre |
| **PG13** | Conciliação, as duas provas diárias, alerta e tela | Vega + Lyra | PG12 | 200 corridas FAKE com defeitos ligados fecham ao centavo; o defeito de 1 centavo gera item e alerta | Livre |
| **PG14** | Comissão por nível (`platform_fee_rates.driver_level_slug`) e tela da comissão por nível | Cronos + Vega + Lyra | PG6 + **D-M6-12** | Sem linha por nível, comportamento igual ao de hoje | **Dono** |
| **PG15** | Adaptador real (cobrança, estorno, saque), componente do cartão nos apps; subconta se W2 | Vega + Lyra (+ Cronos se W2) | PG13 + **D-03**, **D-M6-14**, conta sandbox criada pelo dono | Teste de conexão real; cartão tokenizado sem tocar o servidor (Órion confere o tráfego); saque real em sandbox | **Dono** |
| **PG16** | Prova do M6 no sandbox real | Íris + Órion | PG15 + advogado e contador (§13.3) | Critério do §15, ao centavo | **Dono** |

**PG0b a PG13 não dependem do dono.** Paralelismo (teto de ~4 agentes): PG0b e PG1 em sequência curta;
depois Vega em PG2→PG8, e Lyra nas telas PG10/PG11 contra o simulador de PG9 assim que os formatos das
rotas estiverem fechados (estão neste documento).

---

## 18. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R1 | Regulatório: guardar saldo de terceiros (§13.3) | Perguntas ao advogado antes de cobrar de verdade; W2 como alternativa pronta no desenho |
| R2 | Contestação de cartão depois do saque | Prazo mínimo de liberação (nível novo é semanal); trava `chargeback_open`; saldo devedor; descida de nível |
| R3 | Pix de saída com custo fixo comendo o ganho em saques pequenos | Mínimo e limite por dia no painel; custo confirmado com o provedor antes |
| R4 | Cobrança ou saque em dobro por `unknown` | Procurar antes de repetir; mesma chave de idempotência; defeito do FAKE em teste |
| R5 | Saque para chave de outra pessoa (conta invadida) | Só chave CPF do próprio motorista no lançamento; troca com senha e e-mail; espera de 48 h; e-mail em todo saque |
| R6 | Passageiro que paga e desiste gera estorno de cartão com custo | Medir; D-M6-10 |
| R7 | Pagamento tardio sem estorno automático | Pagamento vai a `confirmed` mesmo fechado e estorna na hora; teste com FAKE |
| R8 | Dado de cartão ou chave Pix em log ou auditoria | Sem coluna para cartão; teste com sentinela (como o FC12) cobrindo token, chave e referência |
| R9 | Líquido diferente entre telas | Um cálculo só, gravado na oferta e na conclusão; teste de igualdade nas cinco fontes |
| R10 | Uma chave de cifra para tudo (dívida D1), agora também a chave Pix | Rotação antes do lançamento público, já registrada |

Dívidas conscientes: sem carteira do passageiro, sem gorjeta, sem nota fiscal automática (depende do
contador), conciliação diária e não contínua, saque só por chave CPF no lançamento.

---

## 19. Decisões do dono

**Aprovadas pelo dono em 02/01/2027, todas pela recomendação:** D-M6-9, D-M6-11, D-M6-12, D-M6-13, critérios de nível
(§7.1) e janela do Pix de 600 s. A PG14 deixa de depender dele. O dono também escolheu o Mercado Pago (D-03, §13.4).
Seguem abertas: D-M6-10, D-M6-14 e P4.

Poucas e em português simples, com a minha recomendação. Nenhuma trava as fatias PG0b a PG13.

| # | Pergunta | Recomendação |
|---|---|---|
| **D-03** (decidida: Mercado Pago) | Qual gateway? | Pedir proposta aos três com as perguntas do §13.3 (custo do Pix de saque, reter e pagar depois, titular da chave, contestação). Pelas fontes, **Mercado Pago** (Payouts) e **Asaas** (subconta e retenção) cobrem a regra nova; a **Pagar.me** precisa confirmar se paga por Pix e se transfere ao motorista depois |
| **D-M6-9** | Motorista que sai do app devendo (estorno depois do saque): cobrar por fora? | **Não no lançamento.** Fica registrado; se ele voltar, desconta das próximas corridas |
| **D-M6-10** | Se o estorno de cartão tiver custo no gateway, cobrar o cartão só quando um motorista aceitar? | **Manter a sua regra (cobra na hora)** e só rever se o custo aparecer na proposta |
| **D-M6-11** | Premium libera no **fim do dia** (23:59) ou quando ele **encerra o turno**? | **Fim do dia.** "Fim do turno" é fácil de manipular |
| **D-M6-12** | O nível que define o prazo do saque também define a comissão? | **Sim, uma escada só**: subir de nível paga menos comissão e recebe mais rápido. Os critérios já são os mesmos da decisão 3 |
| **D-M6-13** | Quem paga o Pix de saque? | **A VuumBora**, com saque mínimo (sugestão R$ 20) e um saque por dia |
| **D-M6-14** | A carteira fica na conta da VuumBora (W1) ou em conta do motorista no provedor (W2)? | **Decidir depois de ouvir o advogado.** Construímos W1, que serve aos dois, e o W2 entra sem refazer |
| **Critérios de nível** | Os números do §7.1 servem? | Usar a proposta para começar; ajustar no painel sem deploy |
| **P4** (aberta) | Contador e advogado | As perguntas do §13.3 |
