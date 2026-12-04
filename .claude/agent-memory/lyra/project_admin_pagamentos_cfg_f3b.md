---
name: project_admin_pagamentos_cfg_f3b
description: apps/admin — tela Pagamentos (F3b), gateway de pagamento sobre admin-payment-settings-route.ts. Segunda metade do CFG-F3, depois de [[project_admin_integracoes_mapbox_storage_g3_g4]].
metadata:
  type: project
---

Construí sobre `GET /v1/admin/settings/payment`, `POST .../providers/:provider`,
`POST .../providers/:provider/credentials/remove`, `POST .../providers/:provider/test` e
`POST .../routing` (`apps/api/src/routes/admin-payment-settings-route.ts` +
`services/admin-payment-settings-service.ts`) — rotas já prontas (commit 86cab39, Vega).

**Peças**: `api/{paymentTypes,paymentResponses,payment}.ts`, `hooks/usePaymentSettings.ts`,
`pages/PaymentSettingsPage.tsx`, `components/payment/{CredentialSlotFields,ProviderForm,RoutingForm,
PaymentStatusBanner}.tsx`. Nav: "Pagamentos" no grupo "Configurações", depois de "Integrações", rota
`/settings/payment`, ícone `CreditCard`.

**Diferença estrutural do padrão de [[project_admin_integracoes_mapbox_storage_g3_g4]]: leitura E
escrita têm papéis DIFERENTES aqui** — `dono`+`financeiro` leem, só `dono` escreve (Mapa/Armazenamento
eram `dono` nas duas pontas). Resolvi com uma prop `readOnly` em `ProviderForm`/`RoutingForm`: quando
`!isOwner`, cada componente faz um `return` antecipado (ainda DEPOIS de todos os hooks, nunca antes —
regra das hooks) trocando o formulário inteiro por um `<dl>` só de leitura. Decisão deliberada: não
desabilitar inputs um a um (`disabled` em cada campo) — ofereceria um formulário que só devolve 403,
ruído maior que um resumo. O servidor é a proteção real; isto só evita a affordance enganosa.

**`ConnectionTestPanel` virou genérico (`<T>`)**: era acoplado ao `ConnectionTestResult` de
`integrationsTypes.ts` (`{reachable:true}`), mas o teste de pagamento devolve `{environment,
accountLabel}` — formato diferente. Como o componente nunca lê `result.data` no sucesso (só
`result.ok`), bastou trocar a assinatura de `run` para `Promise<Result<T>>` genérico. Reaproveitado tal
e qual nas três telas agora (Mapa, Armazenamento, Pagamento) — nenhuma duplicação.

**Armadilha nova: dois tipos com o MESMO nome (`ConnectionTestResult`) em dois arquivos de tipos
star-exportados por `api/index.ts`** — `export * from './integrationsTypes'` e
`export * from './paymentTypes'` colidem em `tsc` com `TS2308` ("already exported a member"), mesmo
sem nenhum código importando o nome ambíguo diretamente. Correção: renomeei o de pagamento para
`PaymentConnectionTestResult` (prefixo da área, não genérico) — qualquer tipo novo que vai para um
arquivo star-exportado por `api/index.ts` precisa de nome único no MÓDULO INTEIRO, não só no arquivo
onde nasce. `SecretState` já existia em `integrationsTypes.ts`; reusei por `import type` direto em vez
de redeclarar/re-exportar (mesmo raciocínio, evitado antes de acontecer).

**Estado derivado de DUAS fontes exige recarregar, não só aplicar o patch local**:
`runtime.billingAvailable`/`reasons` dependem de roteamento E credencial do provedor JUNTOS. O padrão
de `applyGeo`/`applyDocumentStorage` (trocar só a seção que o POST devolveu, sem reler) deixaria esse
selo mentindo depois de uma escrita em QUALQUER um dos dois formulários. Resolvido com
`refreshRuntime()` em `usePaymentSettings`: busca `getAll()` de novo em segundo plano e substitui o
estado SEM passar por `status:'loading'` (a tela não pisca) — chamado depois de toda escrita bem
sucedida (`ProviderForm`/`RoutingForm` recebem `onRuntimeChanged`). Útil sempre que uma tela tiver um
banner cuja verdade depende de mais de um formulário irmão.

**Honestidade por modo, de novo** (ver [[feedback_mockbadge_honestidade_por_modo]]): `testProvider` no
mock NUNCA devolve sucesso — mesmo com credencial salva, cai no aviso "só funciona com a API real".
`PaymentStatusBanner` é permanente (não só quando falha) dizendo que hoje só existe o provedor FAKE e
nenhuma cobrança real acontece — pedido explícito do Atlas para a tela nunca deixar o operador supor
que salvar aqui liga cobrança de verdade.

**Medido de verdade** (`playwright-core` 1.62 de `C:/Users/.../npm/node_modules/omniroute/node_modules`,
chromium cacheado, `vite --mode mock --port 4531 --strictPort`, login mock que SEMPRE devolve `dono`):
1440/768/390 sem overflow. Fluxo interativo: preencher credencial sandbox → `StepUpDialog` escopado
(não caiu na armadilha de [[project_admin_integracoes_mapbox_storage_g3_g4]] — o campo de senha do
diálogo tem que ser localizado dentro de `[role="dialog"]`) → selo muda para "Definido" → roteamento
Pix para FAKE passa a aceitar (antes, `payment_provider_not_ready`) → banner de cobrança muda de
"nenhuma família pronta" para "ao menos uma pronta". Troquei o papel da sessão mock via
`sessionStorage` (`__vuumbora_admin_mock_session__`) + reload para provar a visão `financeiro`: zero
`button[type=submit]` na tela, duas notas "seu papel só pode ver" visíveis.

**Teste**: `apps/admin/test/payment.test.ts`, 33 casos novos (240 no total do workspace) — mesmo molde
de `integrations.test.ts`: papel (leitura dono/financeiro, escrita só dono), step-up sempre obrigatório,
FC6 (produção fora de instância de produção), `provider_unknown`/`not_found` dos dois 404 diferentes,
`payment_provider_not_ready` no roteamento, e a tradução http de cada código novo em `client.ts`.

Relacionado: [[project_admin_integracoes_mapbox_storage_g3_g4]] (molde original de porta/mock/
ConnectionTestPanel/StepUpDialog), [[project_admin_padrao_layout_l0_l4]] (`Page width="form"`, hoje
largura inteira por [[padrao-de-tela-do-painel]]).
