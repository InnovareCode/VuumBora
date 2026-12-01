---
name: project_pp8_location_nativa_e_copiar_numero
description: PP-8 — locationPort.ts nativo (expo-location) implementado de verdade, e porta nova clipboardPort para "Copiar número" na P14. O que mudou e o que ainda falta confirmar num aparelho real.
metadata:
  type: project
---

**O que foi feito (01/12/2026):** duas dívidas curtas do passageiro.

1. `apps/passenger/src/location/locationPort.ts` deixou de responder sempre `unavailable` e
   passou a usar `expo-location` de verdade: `permission()` só LÊ o estado
   (`getForegroundPermissionsAsync`, nunca pergunta); `currentPosition()` é quem pede
   (`requestForegroundPermissionsAsync`, que abre o diálogo do sistema na 1ª vez). Espelha o
   `locationPort.web.ts` existente: mesmo prazo (10 s, com `Promise.race` manual porque
   `getCurrentPositionAsync` não tem timeout próprio), mesma regra de idade (leitura automática
   aceita até 60 s via `getLastKnownPositionAsync({ maxAge })`; `fresh:true` pula direto para
   `getCurrentPositionAsync`). O plugin do `expo-location` com os textos de permissão (PT-BR) já
   estava em `app.config.ts` desde que a dependência entrou — não precisei tocar lá.
2. `apps/passenger/src/support/clipboardPort.{types,ts,web}.ts` — porta nova, mesmo padrão do
   `locationPort`/`documentPicker` do motorista: `.ts` usa `expo-clipboard` (instalado nesta
   missão, `~58.0.4`, sem permissão de sistema em nenhuma plataforma); `.web.ts` usa
   `navigator.clipboard` direto (o mesmo código que já existia solto dentro de `ajuda.tsx`, só
   extraído). `ajuda.tsx` (P14) trocou o `Platform.OS === 'web'` que escondia "Copiar número" no
   nativo por um botão sempre visível, e ganhou feedback real: `Toast` do design system
   ("Número copiado"), mesmo padrão de `concluida.tsx` (Toast como filho irmão do `View` de
   conteúdo dentro do `AppShell scroll`).

**Não verificado:** a leitura de GPS de verdade num aparelho/emulador Android ou iOS — este
ambiente não tem um. Provado só por `tsc` (tipos do `expo-location` batem) e pela leitura do
contrato; a P03 (`index.tsx`) não mudou, só passa a receber posição real do `useLocationStore`
sem saber da troca (a porta é a mesma interface). Quando alguém tiver um aparelho/emulador à mão,
vale confirmar os 4 estados reais: concedida, negada, indisponível (GPS desligado) e prazo (sala
sem sinal).

Ver também [[feedback_forcar_falha_window_open_para_testar_fallback]] — como medi a ação
"Copiar número" num Chromium real sem tocar no código do app.
