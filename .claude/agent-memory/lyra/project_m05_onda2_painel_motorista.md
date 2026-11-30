---
name: project_m05_onda2_painel_motorista
description: Onda 2 ("casa") do padrão premium — M05 (painel do motorista/Home) reorganizada sobre a ficha. 9 alvos sem anel de foco corrigidos/removidos, grade sempre 2x2, "Taxa de aceitação" mantida como informação (decisão do Atlas), tool de qualidade-tela não autentica rotas protegidas.
metadata:
  type: project
---

**Escopo (22/11/2026):** `apps/driver/app/(app)/index.tsx` + `apps/driver/src/components/home/*`,
base `main` em `ce5a0a7`. Ficha `docs/fichas-de-tela/M05-painel-do-motorista.md`.

**Reorganização (fiel à ficha, não ao antigo código):**
- `DriverHeader` + `DriverProfileRow` viraram UM componente (`DriverHeader.tsx`): avatar (sempre
  inicial, D-27) + "Olá, {primeiro nome}! / Pronto para dirigir?" + sino. Sem marca/logo nesta tela
  (a prancha não tem) e sem o selo de volante sobre o avatar (não está na prancha e duplicava o
  estado já mostrado pelo cartão de status).
- `OnlineToggle.tsx` reescrito: cartão com "Você está" + título Offline/Online + chave (switch
  interativo, papel `switch`, MANTIDO por pedido explícito da ficha §8) + CTA cheio
  (`PrimaryButton`/`SecondaryButton`) fazendo a MESMA ação da chave — dois controles de propósito,
  não redundância acidental. Sem backend: `onToggle` no `index.tsx` simula confirmação com
  `setTimeout(600ms)` antes de comitar — a chave e o rótulo NÃO mudam durante o `loading` (medido,
  ver screenshot "ficando-online"), cumprindo a regra de não-otimismo do `MOTORISTA.md`.
- `DailySummarySection.tsx`: SEMPRE 2×2 nos 4 breakpoints (lacuna 9 da ficha corrigida — a versão
  antiga virava 4-numa-linha a partir de 360px, contrariando a própria auditoria que media corte até
  430px). Ícone 20px `textSecondary` em todos, EXCETO a estrela da Avaliação (fica amarela: é sinal
  permitido por semântica, §2 do padrão — "estrela de avaliação"). Removido: `trend` (▲/▼, enfeite
  sem dado real por trás) e o título de seção + selo próprios.
- **Selo único por tela** (não "um por bloco"): a ficha M05 pede explicitamente UM `MockBadge` só,
  embaixo da grade (§2 e §13 da ficha) — desvio deliberado da regra geral do padrão, documentado no
  código. Todos os selos por componente (nome/foto, status, cada métrica) foram removidos.
- **"Taxa de aceitação" MANTIDA** (não virou "Tempo online" como a ficha recomendava em D-17) —
  decisão explícita do Atlas no briefing desta tarefa: mantê-la como informação, sem prometer
  regra nenhuma por trás do número (`docs/decisoes-do-dono.md`, 18/11).
- `DriverMapPreview`: altura 220→180 (ficha pede 168-200pt), e só renderiza quando `online` (antes
  aparecia sempre). `AppShell glow` só quando `!online` (regra do padrão: glow nunca sobre mapa).
- **Removidos da tela** (arquivos apagados, não só desligados): `HighDemandBanner.tsx` (promoção
  fabricada, PP-6), `QuickActionsRow.tsx` (atalhos, fora da prancha), `DriverProfileRow.tsx`
  (fundido no `DriverHeader`). Barra de abas: 5→4 (Início, Ganhos, Histórico, Perfil — a ficha não
  tem "Corridas" nem "Métricas" como abas separadas).
- **`NewRideOfferCard` tirado da M05, arquivo PRESERVADO** (não apagado): a ficha manda a oferta
  virar tela cheia M06 (PP-4), que não existe ainda. Decisão: não reconstruir M06 nesta fatia (fora
  do escopo "Tela: M05"), mas manter o componente (com as regras do dono já corretas — só bairro,
  arredondamento, "menos de 100 m") para quem fizer a M06. **PENDÊNCIA real para o Atlas.**
- **"Sair da conta" removido e NÃO realocado.** Tentei inicialmente religar a aba Perfil para
  disparar `signOut()` direto (andaime), mas reconsiderei: um toque em "Perfil" que desloga sem
  avisar é uma AÇÃO DESTRUTIVA SEM SINALIZAÇÃO (pior infração ao G-19 do padrão do que uma aba
  inerte). Revertido — as 4 abas ficam como stub (`onPress:()=>{}`), igual ao resto do app hoje.
  **Efeito colateral: não há mais nenhum caminho de logout na M05.** Reportar para quem for testar
  fluxo de saída (Íris) ou decidir onde esse caminho mora até a M13 existir (Atlas).

**9 alvos sem anel de foco (do briefing) — contagem batida e corrigida:**
5 corrigidos com `useKeyboardFocusRing`/`focusRingStyle` (`@vuumbora/ui`, já existente, não mexi em
`packages/ui`): sino do `DriverHeader`, chave do `OnlineToggle`, e os 3 controles do
`DriverMapPreview` (localizar — `outside`; zoom in/out — `inside`, porque moram dentro de um
`zoomGroup` com `overflow:hidden` que cortaria um anel `outside`, ver
[[bug_webkit_foco_invisivel_em_pressable_anel_compartilhado]] para o mesmo tipo de armadilha). 4
eliminados por REMOÇÃO do componente (banner=1, atalhos=3). 1+3+5=9, bate com o que a sonda achou.

**Medido de verdade, não deduzido:** `npm run check` (boundaries+docker-context+typecheck,
workspace inteiro) limpo — o único erro é PRÉ-EXISTENTE em `apps/passenger/.../RouteInputCard.tsx`
(zona de outra Lyra, não toquei). Capturas e sondas próprias (script ad hoc, ver abaixo) nas 4
larguras do padrão: `ultrapassaViewport`, `alvosPequenos` (<44pt) e `textoTruncado` zerados nas 4.
Tab por teclado em 390×844 nos dois estados (offline e online): todos os 7-10 alvos (variando com
`online`) com anel amarelo 2px visível via `outline` (exceto as abas, que usam a camada própria do
`BottomTabBar` — `outlineWidth:0` nelas é o esperado, não bug). Testado visualmente: offline, "ficar
online" com loading (chave não muda, spinner no botão), online (chave ligada amarela, "Procurando
corridas perto de você", mapa aparece, CTA vira "Ficar offline").

**Achado real sobre a ferramenta compartilhada (não é bug meu, é limite dela):**
`tools/qualidade-tela/lib/capture.mjs` só faz `page.goto(rota)` sem autenticar — funciona para P01,
P02, M01, M02 (rotas públicas), mas a M05 mora atrás de `Stack.Protected` (`(app)`), e a sessão do
mock é SÓ EM MEMÓRIA (zera a cada `page.goto`/reload, nunca `localStorage`). Resultado: rodar
`cli.mjs capturar --telas M05` hoje captura a tela de LOGIN, não a Home — um falso "zero problemas"
enganoso se alguém assumir que capturou a tela certa sem olhar o PNG.
**Como medi de verdade:** script PRÓPRIO fora da ferramenta (não editei `capture.mjs`/`cli.mjs`,
para não colidir com quem mexe no resto da pasta), usando o gancho de prova
`window.__vuumboraIdentity` (`apps/driver/src/identity/identityClient.ts:63-66`, só `__DEV__` web)
para chamar `register`→`verifyEmail`→`login` DIRETO no cliente real (sem preencher formulário),
com o código de verificação fixo do mock (`'123456'`, `packages/api-client/src/identity/mock-
adapter.ts:129`) e `termsVersion`/`privacyVersion: 'mock-1'` (`identityClient.mode.mock.ts`). Como
`identity` é um singleton e `SessionProvider` usa `useSyncExternalStore(identity.session.subscribe)`,
chamar `login()` pelo hook atualiza a MESMA sessão que a guarda de rota observa — o app redireciona
sozinho pra "/" sem eu tocar em nenhum campo de formulário. Útil para QUALQUER tela futura atrás de
`(app)` nos dois apps (M06 a M14, e as telas internas do passageiro). Acrescentei a entrada M05 em
`screens.config.mjs` mesmo assim (documentando a limitação em comentário), para quem estender
`capture.mjs` com um passo de login ter o ponto de partida.

**NÃO verificado:** estado "sem aprovação" (`registrationApproved=false`, cartão sem chave/CTA) só
foi escrito, não capturado — fora do que o briefing pediu. TalkBack/VoiceOver, fonte 200%, teclado
aberto, aparelho real: nada disso, igual a toda fatia anterior. Contraste não medido com sonda
própria (Vulcano mexendo em `contraste.mjs` em paralelo); medi contraste só visualmente pelas
capturas, sem número.

Relacionado: [[project_f09_onda0_premium_componentes]], [[project_m01_m02_onda1_motorista_entrada]],
[[bug_agente_concorrente_edicao_transiente]] (outra Lyra editou `screens.config.mjs` ao mesmo tempo —
P03/P04 apareceram no arquivo entre minha leitura e minha escrita; resolvido relendo e só
acrescentando, sem sobrescrever).

**ATUALIZAÇÃO (mesmo dia, 2ª rodada — o Atlas pediu antes de commitar):** o app não podia ficar sem
NENHUM caminho de sair da conta (segurança de aparelho compartilhado; a Íris testa esse fluxo).
Decisão do Atlas: `perfil.tsx` nova (M13 PROVISÓRIA, descartável quando a M13 de verdade existir) —
`ScreenHeader` + card de nome/e-mail (demo) + `MockBadge` + `ListRow` "Sair da conta" + `ConfirmDialog`
(`destructive`, "Sair da conta?"/"Cancelar"/"Sair"). A aba Perfil do `index.tsx` agora navega para lá
(`router.replace('/perfil')`, não `push` — evita empilhar tela a cada troca de aba, já que não existe
navegador de abas de verdade ainda).

**Typed routes quebrou o check ao criar a rota nova** — `.expo/types/router.d.ts` não conhecia
`/perfil` ainda (mesmo achado de [[bug_typedroutes_expo_types_velho_quebra_check]]); resolvido com
`CI=1 timeout 60 npx expo start --port 9700 --offline` dentro de `apps/driver` antes do typecheck.

**Também capturei o estado "sem aprovação"** (só escrito antes, não medido) nas 4 larguras — achei e
corrigi uma divergência real da ficha: as métricas continuavam com os números de demonstração em vez
de "—". Acrescentei `approved` opcional em `DailySummarySectionProps` (default `true`, compatível com
quem já chamava sem a prop) para resolver. Medição feita trocando `registrationApproved` para `false`
TEMPORARIAMENTE em `index.tsx`, capturando, e revertendo para `true` antes de qualquer outra coisa —
`git status` confirmou o arquivo sem diff residual dessa troca. Resultado: zero overflow/truncamento
nas 4 larguras, chave e CTA corretamente ausentes (só o aviso "Cadastro em análise...").

**Medido o fluxo do Perfil de verdade (script com login por `window.__vuumboraIdentity`, ver
[[feedback_medir_tela_protegida_via_hook_identidade]]):** aba Perfil navega (pathname `/perfil`, sem
overflow em 390×844); abrir o `ListRow` mostra o diálogo; Tab dentro dele fica PRESO alternando
Cancelar↔Sair (armadilha de foco do `Modal` do RNW funcionando, com anel amarelo 2px visível em cada
Tab — só a PRIMEIRA leitura, antes de qualquer Tab, mostra o contorno padrão preto do navegador em vez
do anel customizado, porque o foco inicial do `ModalFocusTrap` é programático, não vem de um evento de
teclado que `isFocusVisibleEvent` reconheça — comportamento pré-existente do `useFocusRing`, não
introduzido por mim); Cancelar fecha o diálogo e continua em `/perfil` (não sai); confirmar ("Sair",
`DangerButton` vermelho) chama `signOut()` de verdade e o pathname vira `/entrar`.

**NÃO verificado:** o card de nome/e-mail e a nota "Tela provisória" não foram comparados com nenhuma
ficha (não existe ficha para esta tela — ela é andaime deliberado). Fonte 200%, TalkBack/VoiceOver,
teclado físico real, aparelho: nada disso, igual a toda fatia anterior.
