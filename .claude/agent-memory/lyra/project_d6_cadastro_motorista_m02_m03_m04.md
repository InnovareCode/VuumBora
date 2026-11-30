---
name: project_d6_cadastro_motorista_m02_m03_m04
description: Fatia D6 (27/11/2026) — cadastro do motorista no app (M02 etapa 2, M03 documentos, M04 análise) sobre o mock do K0, e a correção do Q5 na Home. Onde mora cada peça, as decisões que não estão no plano e o que só se prova com a API/aparelho.
metadata:
  type: project
---

**Escopo:** `apps/driver/**` + entradas do motorista em `tools/qualidade-tela/screens.config.mjs`, sobre `main` `a67e25b`
(K0: `DriverOnboardingPort`/`DocumentUploadPort`, `createMockDriverOnboarding`). Sem tocar `packages/*`.

**Onde mora:** `apps/driver/src/onboarding/` — `onboardingClient.ts` (singleton do mock por carregamento de página;
`null` quando `identity.mode !== 'mock'`), `onboardingStore.ts` (zustand, voo único, `generation` para descartar leitura
velha, vínculo N3 automático ao ler `not_started`), `useOnboarding.ts` (lê ao montar + relê no foco), `verificationModel.ts`
(puro: checklist, "faltam n de m", cartão por estado, datas em Natal), `onboardingErrors.ts` (texto/ação por kind+code e
por OPERAÇÃO), `documentPicker.ts`/`.web.ts`/`.types.ts` (porta; nativo = `unavailable` até instalarem módulo),
`devScenarios.ts` (`?devCenario=`), `useSummaryAction.ts`. Telas em `app/(app)/cadastro/{index,dados,veiculo,documento,analise}.tsx`.
Componentes em `src/components/onboarding/` (C-15 `DocumentStatusCard`, `ChecklistItemCard`, `VerificationStatusCard`,
`ProgressBar`, `CadastroNotOpenScreen`). Fato público em `src/components/auth/registrationFact.ts` (um lugar só).

**Decisões que não estavam escritas:**
- Build com identidade REAL (`http`) não usa o mock do cadastro: mostra "ainda não aberto" + fato público. Ligar o mock
  em produção faria conta real "enviar CNH" para a memória — e ressuscitaria o Q5.
- Q5 resolvido por ESTADO: o fato "só abre depois..." só aparece em `not_started`; o ramo "Cadastro em análise" fixo saiu do
  `OnlineToggle` (prop `approved` removida); a Home só mostra "Ficar online" com `canGoOnline` (= `goOnlineBlocker` do domínio).
- "Ficar online" continua simulado (setTimeout): `setAvailability` exige `point` (M5). A REGRA de quem pode é real.
- Contrato não tem leitura da etapa 2 nem do veículo: o formulário volta vazio + aviso "enviar de novo substitui" (é PUT).
- `?devAprovado=false` da M05 saiu; M05 = `/?devCenario=aprovado`, M05b = `/` (pendente).
- Perfil ganhou linha "Cadastro e documentos" (PP-15 deixa: agora há destino real).

**Contrato mexendo por baixo:** durante a fatia, a Vega (D4) alterou `packages/api-client` SEM commit: códigos novos
`application_already_linked`, `cpf_locked`, `cnh_locked`, `cpf_in_use`, `vehicle_not_registered`, `not_driver_account`,
18 anos e limites menores (complemento 60, marca 40), e `onboarding-http-adapter.ts`. Achado por um teste que itera o
CATÁLOGO inteiro (`Object.keys(DRIVER_ONBOARDING_ERRORS)`) e exige texto não genérico por operação — mapear à mão os
códigos lidos no início teria deixado os novos caírem no texto genérico. Ao integrar com a API, rodar esse teste de novo.

**Provado (27/11):** roteiro próprio `scratchpad/d6/roteiro-d6.mjs` (60 verificações; Chromium 390 e 320, WebKit 390; dev server com
watch), Tab+anel em Chromium/WebKit, sondas da ferramenta (ver handoff). **NÃO provado:** câmera/arquivo nativos
(sem módulo), API real (D4 não existe), Firefox, TalkBack/VoiceOver, fonte 200%.

Relacionado: [[project_m05_onda5_barra_abas_m12_m13_m14]], [[bug_qualidade_tela_saida_compartilhada_entre_agentes]],
[[feedback_tela_mesma_rota_params_key]].
