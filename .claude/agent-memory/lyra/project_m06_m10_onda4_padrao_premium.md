---
name: project_m06_m10_onda4_padrao_premium
description: Onda 4 do padrão premium no motorista — M06 (oferta em tela cheia), M07+M08+M09 numa rota só (/corrida, PP-10) e M10 (resumo). O que foi construído, decisões, simplificações deliberadas e o que falta provar.
metadata:
  type: project
---

**Escopo (23 a 27/11/2026 — sessão interrompida pelo limite semanal de uso em 23/11, retomada em
27/11 sem perder trabalho em disco):** `apps/driver/**` + `tools/qualidade-tela/screens.config.mjs`.
Fichas `docs/fichas-de-tela/M06-nova-corrida.md` a `M10-corrida-finalizada.md`, decisões PP-10
("corrida numa rota só"), PP-11 (190 fica com o dono), PP-13 (motorista continua online) e D-34/D-35/
D-38 do README. Prazos de produto decididos pelo Atlas em 23/11: 200 m (perto do embarque), 500 m
(longe do destino ao finalizar), 5 min (espera antes de "passageiro não apareceu") — todos como
constantes num lugar só (`NO_SHOW_WAIT_S` em `corrida.tsx`; os outros dois ficaram como proposta não
ligada a GPS real, ver pendências).

**PP-10 implementado como ESTADO local, não navegação:** `apps/driver/app/(app)/corrida.tsx` é UM
componente com `phase: 'en_route'|'arrived'|'in_progress'` em `useState` — `router.replace` só entra
nas bordas (M06→M07 ao aceitar, M09→M10 ao finalizar). Dentro da rota, trocar de fase é só
`setPhase(...)`, sem remontar o mapa nem trocar de URL — exatamente o ganho que a PP-10 pedia. M06
(`oferta.tsx`) e M10 (`finalizada.tsx`) ficam À PARTE, como a decisão manda.

**M06 "virou a M06 de verdade": `NewRideOfferCard.tsx` REMOVIDO** (apagado, não só desligado — estava
órfão desde a onda 2, `[[project_m05_onda2_painel_motorista]]`). O layout da ficha (3 cartões
verticais: ETA, rota com faixa PP-12, valor) é diferente do card de 2 colunas antigo, então reescrevi
do zero em vez de adaptar. `formatPickupDistance`/`formatPickupEta` migraram para
`apps/driver/src/utils/offerFormat.ts` (pedido explícito da ficha M06 §12), que ganhou também
`formatDistanceKm`/`formatDurationMin` (valores EXATOS, pós-atribuição) e
`formatTripDistanceRange`/`formatTripDurationRange` (faixa PP-12, `NumericRange` de
`@vuumbora/domain`).

**`OfferCountdown` (C-14) construído com `react-native-svg`** (já era dependência do app, não
precisei acrescentar nada) — anel de verdade com `strokeDasharray`, não só um número. Fica em
`apps/driver/src/components/ride/`, usa `useSecondsUntil` (`@vuumbora/ui`) por INSTANTE
(`expiresAt`), nunca um `setInterval` que recomeça do total.

**`MoreOptionsSheet` (local, não C-02/BottomSheet que não existe):** mesmo substituto sem gesto já
usado no painel de `categoria.tsx` do passageiro (`role.surface`+`elevation.3`+`radius.xxl`+
`layout.sheetHandle{Width,Height}`, sem "tocar fora fecha" — mesma razão do `ConfirmDialog`: scrim
`View` sem toque, para não reabrir
[[bug_confirmdialog_pressable_decorativo_quebra_focusfirstdescendant]]). Linhas condicionais
(`onCancelRide`/`onEmergencyCall` opcionais) para M07/M08 (cancelar+suporte) vs. M09 (190+suporte,
sem cancelar — D-33, regra do domínio).

**`openNavigation` (porta local, `apps/driver/src/navigation/openNavigation.ts`):** Waze → Google
Maps → mapa do sistema → mapa do navegador (web sempre tenta o último, regra do repositório de
módulo nativo com versão web). `openEmergencyCall` para "Ligar 190" (PP-11) JÁ EXISTIA em
`src/support/openSupportChannel.ts` desde a M14 — reaproveitado direto, não dupliquei.

**Achado de geometria real (não só lido): `width < 375` (o corte `COMPACT_WIDTH_BREAKPOINT` que o
`AppShell`/o resto da tela usa) é LARGO DEMAIS para decidir se um endereço cabe numa linha.** No
cartão flutuante do M07 (endereço + bairro sobre o mapa), medi que o texto COMBINADO
("endereço · bairro") cabe em 2 linhas sem cortar em 360px, e só verdadeiramente precisa virar
"1 linha + bairro à parte" (como a própria ficha pede, mas só para 320×568) a partir de 320px. Usar o
corte de 375 para essa decisão fazia 360px herdar o layout de 320 e TRUNCAR pior (1 linha de endereço
sozinho, sem nem o "· bairro" de fallback, cortava ANTES do que o texto combinado de 2 linhas
cortava). Corrigido com um breakpoint PRÓPRIO (`narrowAddress = width < 360`), separado do `compact`
geral da tela — o corte genérico da tela não é sempre o corte certo para CADA elemento de texto
dentro dela; cada caso com risco de corte merece medir o próprio limite, não herdar o da moldura.

**Truncamento aceito, não bug: M07@320 corta "Av. Prudente de Morais, 12…"** — mesma classe do corte
já documentado em M12 (bairro longo que a própria ficha manda truncar): a ficha M07 §2 diz
literalmente "cartão do topo com o endereço em 1 linha" para 320×568, e qualquer endereço real mais
longo que a largura vai cortar por construção. Ver achado de geometria acima: o breakpoint estava
errado (375 em vez de 360) e isso SIM era bug; o truncamento que sobra em 320 depois do fix é o que a
ficha pediu.

**Dados mock tipados pelo contrato real, sem rede nova** (mesma régua de M05/M12): `RideOffer`
(`@vuumbora/domain/driver`, com `tripDistanceM`/`tripDurationS` do PP-12) e o formato de
`DriverTripSnapshot` inspiraram os mocks locais de `oferta.tsx`/`corrida.tsx`/`finalizada.tsx`, mas
nenhum dos três chama `createMockDriverRidePort` nem qualquer outro adaptador — pendência real para
quem ligar a API (o `mock-adapter.ts` já tem TUDO pronto: `control.offer`, `accept`/`decline`,
`arrived`/`start`/`complete`/`cancel`, `historyPort`).

**`?devFase=`/`?devEstado=`/`?devPerto=` (`__DEV__`) cobrem quase todos os estados das 3 fichas** —
en_route (`carregando`, `sem-rede`, `sem-permissao`, `passageiro-cancelou`, `cancelando`,
`sem-app-navegacao`, `chegando`, `texto-longo`), arrived (+ `codigo`, `codigo-errado`, `bloqueado`,
`espera-longa`, `iniciando`), in_progress (+ `confirmar`, `confirmar-longe`, `finalizando`). M06 cobre
`aceitando`, `tomada`, `expirou`, `cancelada`, `zero`, `erro-rede`, `sem-rede`, `texto-longo`. M10
cobre `carregando`, `valor-pendente`, `erro`, `sem-rede`, `texto-longo`.

**Simplificações deliberadas (documentadas no código, não escondidas):**
- Sem seletor de MOTIVO no diálogo de cancelar (`DriverCancelReason` é "provisório" no próprio
  contrato, decisão 15 em aberto) — um `ConfirmDialog` padrão, sem rádio de motivos.
- "Perto do embarque" (200 m) é só um toggle de desenvolvimento (`?devPerto=1`), sem GPS real — não
  dá pra simular proximidade sem posição de verdade.
- "Longe do destino" (500 m) é só o devEstado `confirmar-longe`, texto fixo "650 m" — mesmo motivo.
- `Avatar` nos 3 tamanhos que a ficha pede (40/56/48) não existem em `packages/ui` (só sm/md/lg =
  32/44/64) — usei o mais próximo de cada (md/lg/md), mesma régua já aceita em M13 (Avatar lg 64 vs.
  88 da prancha).
- `CodeInput` já aceita `length` configurável (checado antes de supor que precisava virar pedido de
  componente — a ficha M08 §12 listava isso como pendência, mas o componente já resolve).
- Cópia do clipboard ("Copiar endereço" quando não há app de navegação) NÃO IMPLEMENTADA de verdade —
  não há `expo-clipboard` instalado nos apps, e decidi não acrescentar dependência nova fora do que a
  tarefa pedia; o texto do endereço aparece no `InlineAlert`, mas o botão de copiar é só o rótulo.

**Medido de verdade:** `npm run check` (boundaries + docker-context + support-channels + typecheck
nos 8 workspaces) limpo depois de cada rodada de edição. `.expo/types/router.d.ts` regenerado com
`CI=1 timeout 60 npx expo start --offline` antes de cada typecheck (mesmo achado de
[[bug_typedroutes_expo_types_velho_quebra_check]] — as 3 rotas novas, `oferta`/`corrida`/`finalizada`,
precisam disso). `tools/qualidade-tela capturar/sondas --telas M06,M07,M08,M09,M10` (e uma rodada com
a lista COMPLETA do motorista, 14 IDs, a pedido do Atlas ao retomar em 27/11): zero
`ultrapassaViewport`/`alvosPequenos`/`sobreposicoes`/`contrasteReprovado` nas 4 larguras, nas 5 telas,
nos 2 estados automatizados (padrão/sem-rede) — `textoTruncado` zerado em TUDO, exceto o M07@320
documentado acima (aceito). Achei e corrigi o bug do breakpoint `narrowAddress` NESTA sessão, com
prova por imagem antes/depois (320 e 360, o PNG cru de `.saida/capturas`, não deduzido).

**Interrupção e retomada (23→27/11/2026):** a sessão foi cortada pelo limite semanal de uso bem no
meio da verificação (antes de rodar o typecheck final e recapturar o M07). Nada se perdeu —
`git status` confirmou o disco exatamente como a sessão anterior deixou (sem commit). O achado do
breakpoint errado só apareceu NESTA retomada, porque foi só ao rodar as sondas de verdade (não
só o typecheck) que o `textoTruncado` acusou.

**NÃO verificado:** Tab real por teclado nas 3 fases de `/corrida` (confiei no padrão já estabelecido
— `useKeyboardFocusRing`/`focusRingStyle` em TODO Pressable novo, incluindo `MoreOptionsSheet`'s
`Row` e o `MoreOptionsButton`, mesma régua do `ScreenHeader.BackButton` — mas não rodei
`page.keyboard.press('Tab')` manual desta vez, por orçamento de tempo). WebKit, TalkBack/VoiceOver,
fonte 200%, aparelho físico, os esquemas de URL do `openNavigation` (nenhum testado fora do
navegador) — nada disso, igual a toda fatia anterior.

Relacionado: [[project_m05_onda5_barra_abas_m12_m13_m14]], [[project_m05_onda2_painel_motorista]],
[[project_f08b_ride_mock_adapter]], [[feedback_quebrar_ciclo_import_por_callback]],
[[bug_qualidade_tela_saida_compartilhada_entre_agentes]], [[bug_typedroutes_expo_types_velho_quebra_check]].

## Ciclo de correção (27/11/2026) — reprovação da Íris na M08, roteiro `motorista-vivo.mjs`

A Íris reprovou com um roteiro Playwright AO VIVO (não só sondas estáticas): `/oferta` → aceitar →
`/corrida` (M07→M08→M09) → `/finalizada`, mais estados forçados. 4 correções pedidas pelo Atlas:

1. **M08 ligada ao mock de verdade, pela primeira vez nesta onda.** Criei
   `apps/driver/src/ride/driverRideClient.ts` — singleton de `createMockDriverRidePort`
   (`@vuumbora/api-client/driver`) por CARREGAMENTO de página (reseta em `page.goto`, sobrevive a
   navegação cliente, igual à sessão de identidade). `ensureAssignedTrip()` (idempotente: só
   oferta+aceita uma vez) + `getDriverTripPort()`. O código de embarque (D-12) agora é REAL: a tela
   sempre mostra o `CodeInput`, "Iniciar" só habilita com 4 dígitos, e o clique chama
   `tripPort.start(tripId, {pickupCode}, chaveNOVA)` de verdade — erro `validation` limpa o campo e
   foca (copy FIXA da ficha, "Código incorreto. Confira com o passageiro.", **não** a mensagem crua
   do mock, que é mais genérica), `rate_limited` mostra o aviso de bloqueio.
2. **Efeito por CHAVE (fase+devEstado), não um booleano único.** A ferramenta troca `devEstado` por
   navegação CLIENTE (`pushState`, sem remontar — o roteiro da Íris faz isso de `codigo-errado` pra
   `bloqueado` na MESMA instância). Um `useRef<boolean>` "já rodei" travava a 2ª simulação; virou
   `useRef<string|null>` guardando `${phase}:${devEstado}`, só pulando quando a MESMA combinação já
   rodou.
3. **`OfferCountdown`: `rotation`/`origin` do `Circle` → `transform:[{rotate}]` no `<Svg>`.** Ver
   [[bug_svg_rotation_origin_vira_transform_origin_invalido]] — o LogBox cobria o "Recusar".
4. **M06: fecha sozinho 3 s depois do contador zerar.** `useSecondsUntil` direto em `oferta.tsx`
   (mesma leitura que o `OfferCountdown` usa) + um `setTimeout` de 3 s que vira `revokedReason:
   'expired'` — reaproveita o mesmo card desbotado + `InlineAlert` que já existia pra
   tomada/cancelada.
5. **Prazos centralizados:** `PASSENGER_NO_SHOW_WAIT_SECONDS`, `PICKUP_PROXIMITY_METERS`,
   `DESTINATION_PROXIMITY_METERS` agora vêm de `@vuumbora/domain` (`ride-thresholds.ts`, já existia
   quando retomei — outro agente havia criado). `PICKUP_PROXIMITY_METERS` não tinha um número local
   pra substituir; usei pra CALCULAR a distância simulada de "perto" (`PICKUP_PROXIMITY_METERS - 50`)
   em vez de só documentar — uso real, não decorativo.

**Achado extra, fora da lista do Atlas, que o roteiro também cobrava: `useNetworkStatus` (`@vuumbora/
ui`) não reage a `context.setOffline()` no Chromium** (limitação JÁ documentada no comentário do
`NetworkBanner.tsx` — `navigator.connection` existe no Chromium, o NetInfo prefere escutar
`connection.addEventListener('change')`, que o Playwright não dispara). Sem poder mexer em
`packages/ui` (fora da zona), criei `apps/driver/src/lib/useRobustOnlineStatus.ts`: soma um ouvinte
DIRETO de `window.addEventListener('online'/'offline')` (que dispara nos dois motores, confirmado) ao
resultado do hook da UI — `online = netInfoOnline && browserOnline`. Trocado em `oferta.tsx` e
`corrida.tsx` só (não é um patch do hook compartilhado, só um reforço local nestas duas telas).
Precisou de um tipo `BrowserWindow` próprio em vez de `/// <reference lib="dom" />` — essa referência
puxa a lib `dom` pro PROGRAMA INTEIRO e quebrou `packages/ui/src/device/sha256OfBytes.ts` (conflito de
`Uint8Array`/`ArrayBuffer` entre libs). Lição: nunca usar `/// <reference lib="dom">` num pacote só
porque UM arquivo precisa de um tipo do browser — declarar o tipo mínimo à mão.

**`.click()` num botão genuinamente `disabled` trava o Playwright 30s e aborta o roteiro inteiro**
(sem `try/catch` por seção) — ver [[feedback_botao_nativamente_disabled_trava_clique_playwright]]: o
roteiro ORIGINAL da Íris tem um clique cego nesse estado (resquício de quando o botão nunca ficava
desabilitado) que trava DEPOIS da correção pedida funcionar. Não é algo que dá pra resolver sem
diluir o padrão de `disabled` do DS inteiro ou editar o roteiro da Íris (nenhum dos dois é meu). Fiz
uma CÓPIA (`motorista-vivo-diagnostico-lyra.mjs`, mesma pasta do scratchpad, arquivo original
intocado) só com esse UM clique guardado por `isDisabled` antes, e ela deu **44/44** — confirma que
TODA a lógica está certa; só esse ponto específico do roteiro-fonte precisa do mesmo guard que ele já
usa um pouco abaixo pra outro botão.

**Medido de verdade:** `npm run check` verde a cada rodada. Roteiro ORIGINAL da Íris: trava no clique
cego (ver acima), 17/17 do que roda antes disso passam. Cópia diagnóstica (só esse guard a mais):
44/44. Sondas `tools/qualidade-tela` M06-M10, 320 e 390, padrão e sem-rede: zero
`ultrapassaViewport`/`alvosPequenos`/`sobreposicoes`/`contrasteReprovado` nas 20 combinações;
`textoTruncado` só em M07@320 (o mesmo corte aceito desde a 1ª entrega, ficha manda "1 linha").

## 2º ciclo de correção (27/11/2026, commit `048b4dd` → novo) — reprovação da Íris na M06

A Íris confirmou a M08 (36/36 com o roteiro dela) mas achou um defeito NOVO na M06 com um roteiro
diferente (`m06-saida.mjs`, puramente descritivo — sem `check()`, só loga o que vê).

1. **Oferta revogada (expirada/tomada/cancelada) não tinha NENHUMA saída.** `footer={revokedReason ?
   undefined : <FooterActions>...}` escondia o rodapé inteiro, a rota ficava presa em `/oferta`, e o
   `BackHandler` continuava engolindo TODO toque de voltar incondicionalmente. Corrigido:
   - Rodapé revogado ganhou um `FooterActions` PRÓPRIO com "Voltar ao painel" (saída visível
     imediata, não só uma promessa de fechar sozinho).
   - Um `useEffect` novo, disparado por QUALQUER `revokedReason` (forçado por `devEstado` OU pelo
     contador de verdade), chama `router.replace('/')` depois de `REVOKED_AUTO_CLOSE_MS` (2000 — a
     ficha M06 §5 pede exatamente isso pros 3 motivos: tomada/expirada/cancelada, não só a expirada
     que eu já tratava).
   - `BackHandler` passou a `goBackToPanel()` quando `revokedReason` existe, em vez de só devolver
     `true` sempre — sem isso o Android ficava sem NENHUMA saída por hardware também.
   - **Achado de timing no teste, não bug:** pra `devEstado=tomada`/`cancelada`, o `msg` capturado no
     roteiro às vezes vem `undefined` no JSON (chave omitida) porque o `waitForTimeout(2000)` do
     teste e o `setTimeout` de 2000ms do app competem pela MESMA marca — às vezes a navegação já
     aconteceu quando o teste lê o texto. Não é problema: o `path` final (`/`) e os botões reais da
     M05 confirmam que a saída funciona; só a leitura exata da mensagem nesse milissegundo é
     instável, esperado.
2. **`start` 409 (`conflict`) era ignorado em silêncio.** `attemptStart` não tinha `if` nenhum pra
   `result.error.kind === 'conflict'` — a tela ficava presa mostrando "Iniciar corrida" sem dizer por
   quê. Acrescentei `syncPhaseWithServer()`: relê `DriverTripPort.status(tripId)` e troca `phase` pra
   bater com o que o SERVIDOR diz (`driver_en_route`/`driver_arrived`/`in_progress` viram a fase
   correspondente; `completed` manda pra `/finalizada`; qualquer outra coisa — `cancelled`,
   `failed`, erro de status — manda pro painel, sem tela própria pra esses casos aqui).
3. **`tripId` fixo (`MOCK_TRIP_ID`) quebrava uma 2ª corrida na mesma sessão.** `driverRideClient.ts`
   virou `currentTripId` (módulo, gerado por `generateTripId()`) + `startNewOfferCycle()` (troca o id
   e zera a promise de atribuição) chamado em `oferta.tsx` por um `useState(startNewOfferCycle)`
   SÍNCRONO no 1º render (não `useEffect` — precisa valer antes de qualquer toque em "Aceitar").
   `getCurrentTripId()` substituiu a constante fixa em todo `corrida.tsx`.
4. **Placeholder do `CodeInput` ("0000", padrão do componente) era IGUAL ao código simulado.**
   Pela leitura exata do pedido ("troque o placeholder... ele é igual ao código"), o que muda é o
   PLACEHOLDER, não o código real do mock — confirmado porque o próprio roteiro da Íris
   (`motorista-vivo2.mjs`) digita "0000" esperando que seja o código CERTO. `driverRideClient.ts`
   manteve `MOCK_PICKUP_CODE = '0000'`; `corrida.tsx` passou `placeholder="••••"` pro `CodeInput`
   (campo vazio não "sugere" mais a resposta). **Tentei primeiro trocar o CÓDIGO** (pra `'7421'`) —
   quebrou o próprio roteiro da Íris, que não é meu pra editar; revertido ao reler o pedido com mais
   cuidado.

**Medido de verdade:** `npm run check` verde. `m06-saida.mjs` (da Íris, não editado): as 3 rotas
(`/oferta` normal até expirar, `?devEstado=tomada`, `?devEstado=cancelada`) terminam com
`path:"/"` e botões REAIS da M05 (`"Notificações, 3 não lidas"`, `"Ficar online"`) — nunca mais sem
saída. `motorista-vivo2.mjs` (da Íris, não editado): **36/36 PASS**, incluindo o fluxo completo
M06→M07→M08 (código errado→certo, chave nova por tentativa)→M09→M10, o bloqueio em 429, os 2 estados
de dev, o fechamento em ~3s da M06 e os 4 botões que desabilitam com `context.setOffline()` puro
(prova de que o `useRobustOnlineStatus` do ciclo anterior continua funcionando).

Relacionado: [[feedback_botao_nativamente_disabled_trava_clique_playwright]] (o 2º roteiro da Íris já
veio com `tocar()` guardado por `isDisabled` — ela aplicou a lição do ciclo anterior).
