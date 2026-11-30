---
name: project_p11_p13_p14_onda5_padrao_premium
description: Onda 5 do padrão premium no passageiro — P11 (histórico), P13 (perfil e configurações) e P14 (ajuda, nova). Decisões tomadas, 3 gaps de contrato achados e reportados (não inventados), e 2 bugs de foco corrigidos.
metadata:
  type: project
---

23/11/2026. Fichas: `docs/fichas-de-tela/P11-historico.md`, `P13-perfil-e-configuracoes.md`,
`P14-ajuda-e-seguranca.md`. Decisões já dadas pelo Atlas: WhatsApp (84) 3113-2584 (mesmo do
site); "Ligar 190" sem dar a entender que a VuumBora é avisada; histórico só com total e forma
de pagamento (D-38); exclusão de conta usa `identity.deleteAccount` do api-client, 403
`wrong_password` não encerra sessão.

**3 gaps de contrato achados e REPORTADOS, não inventados** (a ficha supunha mais do que o
contrato real entrega):
1. **`AccountSummary`/`AccountWithConsent` (`me()`) não tem e-mail, telefone nem data de
   nascimento** — só `id`, `publicId`, `fullName`, `accountType`. A P13 original mostrava e-mail
   fabricado (`MOCK_PASSENGER_PROFILE`); o Perfil novo mostra só nome + ID público, os dois reais
   via `useAccountSummary` (`src/identity/useAccountSummary.ts`, novo).
2. **`deleteAccount` é um `POST` único e imediato** (reautentica por senha, anonimiza na hora) —
   a ficha imaginava um pedido assíncrono com `scheduledFor` e um `409 active_trip_exists` que
   não existem no contrato (`packages/api-client/src/identity/client.ts:100-107`). A tela
   `/excluir-conta` (nova) não promete prazo nenhum.
3. **Sem `expo-location` no projeto** — a "Localização em tempo real" da ficha (Configurações)
   dependia de refletir a permissão real do sistema; sem o módulo, mostrar qualquer coisa seria
   fabricado. A linha não entra (mesma régua da PP-15: sem dado real, sem linha).

**PP-15 aplicada a fundo no Perfil**: das 7 linhas da prancha, só 4 entram (Meus dados,
Privacidade e termos — que também concentra Segurança e privacidade + Excluir conta, Ajuda,
Sobre o VuumBora). Configurações ficou só com "Privacidade e termos" + "Excluir conta"
centralizado (a ficha já previa essa tela ficar enxuta: "prefiro vazia e verdadeira").

**P14 é tela nova** (não existia): ícone+pergunta, WhatsApp com mensagem pré-preenchida SEM
endereço/nome/telefone (`src/support/supportChannels.ts`, novo — usa `Linking.openURL` direto,
sem porta nativa×web porque RNW já implementa `Linking` de verdade), e-mail LGPD, "Ligar 190".
Entrada nova no menu ☰ da Home (`HomeMenuSheet`, ganhou prop `onPressHelp`).

**2 bugs de foco de teclado achados e corrigidos** (ver
[[feedback_sonda_foco_falso_positivo_e_negativo]] para o método): `TripHistoryCard` (P11) e o
botão de engrenagem do Perfil (`profile-settings-button`) eram `Pressable` sem
`useKeyboardFocusRing` — `outline: auto` do navegador, quase invisível sobre o fundo escuro.

**1 bug de ativação por teclado achado e corrigido**: `DangerLinkButton` (link vermelho
"Excluir conta", novo, `src/components/shared/DangerLinkButton.tsx`) com
`accessibilityRole="link"` não ativava por Enter — ver
[[feedback_pressable_role_link_fora_do_linkbutton]]. Trocado para `role="button"`.

**D-30 aplicada** (ícone de linha nunca amarelo): `TripHistoryCard` tinha o carro em
`ctaBackground`; virou `textSecondary`.

**Arquivos removidos** (ficaram sem nenhum importador depois da reescrita): `TripFilterChip.tsx`
(substituído por `SegmentedControl`, já em `packages/ui`), `ListMenuRow.tsx` e `ToggleSwitch.tsx`
locais de `components/shared` (o `ListRow`/`ToggleSwitch` de `packages/ui` já cobrem o uso),
`EditableAvatar.tsx` (sem lápis no avatar — a ficha decidiu "sem lápis", edição não existe) e
`mockPassengerProfile.ts`.

**screens.config.mjs** ganhou P11/P13/P13b/P14 (mesmo padrão de recorte com folga de 8px das
entradas anteriores). P14 referencia a prancha do MOTORISTA (`alvo_motorista`, ficha diz que
herda o "Suporte" dele) mesmo sendo tela do passageiro — intencional, não erro de cópia.

**Como medi:** `cli.mjs capturar/sondas --telas P11,P13,P13b,P14` (Chromium, Metro ao vivo) +
script ad hoc de Tab manual para confirmar/descartar os achados de foco da sonda automática.
`npm run typecheck --workspace=apps/passenger` e `node scripts/check-boundaries.mjs` verdes.
Script ad hoc de fluxo completo de exclusão de conta (senha errada → `wrong_password` no campo,
sessão viva; senha certa → sessão encerrada) via Playwright + `window.__vuumboraIdentity`.
**Não testado:** WebKit, TalkBack/VoiceOver, fonte 200%, Android físico (fora do alcance desta
ferramenta, como em toda fatia anterior).

**Zona tocada:** `apps/passenger/app/(app)/{historico,historico-detalhe,perfil,configuracoes,
ajuda,sobre,privacidade-e-termos,excluir-conta,index}.tsx`,
`apps/passenger/app/(app)/perfil/dados.tsx` (nova),
`apps/passenger/src/{components/history/*,components/shared/DangerLinkButton.tsx,
components/home/HomeMenuSheet.tsx,identity/useAccountSummary.ts,support/supportChannels.ts}`,
`tools/qualidade-tela/screens.config.mjs` (entradas P11/P13/P13b/P14). Não toquei `packages/ui`
nem `apps/driver`.
