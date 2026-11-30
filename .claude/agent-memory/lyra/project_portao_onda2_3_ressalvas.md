---
name: project_portao_onda2_3_ressalvas
description: Correção das 3 ressalvas do veredito do portão onda 2 (docs/veredito-iris-portao-onda2.md) — ListRow.valueLines, atalhos da P03 com ação real, M05 "sem aprovação" acessível por dev param.
metadata:
  type: project
---

23/11/2026, sobre `main` em `04c6ac1`. As 3 ressalvas (ver `docs/veredito-iris-portao-onda2.md`):

**1. `ListRow` truncava endereço em 1 linha (P04 pede 2):** `packages/ui/src/ListRow.tsx` ganhou
`valueLines?: number` (padrão **1**, preserva todo uso existente — `HomeMenuSheet`, `perfil.tsx`
dos dois apps, nenhum passa `value` hoje). `PlaceRow` (`apps/passenger/src/components/destination/
PlaceRow.tsx`) passa `valueLines={2}` — cobre lugares salvos, recentes E resultados de busca (os 3
usam o mesmo `PlaceRow`). Ver [[bug_componente_reaproveitado_numberoflines_fixo]] (mesma causa raiz
já catalogada, desta vez resolvida generalizando o componente em vez de duplicar — aqui dava para
generalizar porque EU sou dona do componente promovido e só havia 1 consumidor de `value` até agora).
**Residual medido, não corrigido:** a 320px, o endereço de "Trabalho" ("Av. Engenheiro Roberto Freire,
3000 — Capim Macio, Natal - RN") ainda estoura 2 linhas e corta com reticências (sonda `texto.truncados`
achou 1 em P04 320×568, zero nos outros 3 breakpoints) — a ficha pede "2 linhas", não "nunca truncar";
um endereço real desse tamanho em 320px exigiria 3. Não mexi além do pedido; reportar se o dono quiser
`valueLines={3}` especificamente em 320px ou abreviar o endereço.

**2. Atalhos Casa/Trabalho/Favoritos da P03 sem ação (G-19):** `apps/passenger/app/(app)/index.tsx`.
Casa/Trabalho: se existe lugar salvo com aquele rótulo em `MOCK_SAVED_PLACES` (hoje sempre existe),
o toque chama `setDestination(place)` da store **sem navegar** — é a mesma ação que escolher o lugar
na P04 (a store já dispara `refreshQuote` sozinha), e a seção "Escolha sua viagem" atualiza na própria
Home. Sem lugar salvo (não alcançável hoje, mas o código trata), o rótulo vira "Salvar Casa"/"Salvar
Trabalho" e leva para `/destino`. Favoritos não tem 1 lugar fixo — sempre `router.push('/destino')`
(abre já na seção "Lugares salvos", que é o padrão quando não há busca ativa). Confirmado interativo
com Playwright (gancho `__vuumboraIdentity`, ver [[feedback_medir_tela_protegida_via_hook_identidade]]):
tocar Casa manteve `pathname: '/'` e fez a seção de categorias sair do `EmptyState` pra cartões reais;
tocar Favoritos levou a `pathname: '/destino'` com a seção salva visível.

**3. M05 "sem aprovação" inalcançável na UI:** `apps/driver/app/(app)/index.tsx`. Não existe campo de
cadastro aprovado na identidade real (`SessionProvider` já documenta isso), então não dava pra ligar a
um dado de verdade. Usei o MESMO padrão de gancho de prova do resto do projeto (`__DEV__`, removido do
bundle de produção pelo Metro): `useLocalSearchParams<{ devAprovado?: string }>()` +
`const registrationApproved = __DEV__ && devAprovado === 'false' ? false : true`. `?devAprovado=false`
na URL agora mostra o estado correto (sem chave/CTA, aviso "Cadastro em análise", métricas em "—") —
confirmado por screenshot via navegação client-side (`history.pushState` + `popstate`, nunca `page.goto`
depois do login, a sessão mock é só em memória). Não toquei `screens.config.mjs`/`capture.mjs` (zona do
Vulcano nesta rodada) — quem quiser capturar esse estado pela ferramenta oficial pode acrescentar uma
entrada de tela com `rota: '/?devAprovado=false'`.

**Achado da rodada sobre a própria ferramenta:** `tools/qualidade-tela/lib/auth-bootstrap.mjs` (novo,
não existia na onda 2 anterior) já resolve o bootstrap de sessão que eu fazia via script ad hoc antes —
`cli.mjs capturar --telas P03,P04,M05` agora autentica sozinho. O comentário antigo em
`screens.config.mjs` sobre M05 "ainda não autentica" está desatualizado (ninguém me pediu pra
atualizá-lo e não editei a pasta da ferramenta). [[feedback_bootstrap_sessao_mock_qualidade_tela]] e
[[feedback_medir_tela_protegida_via_hook_identidade]] continuam valendo para quem precisar de um script
PRÓPRIO fora da ferramenta (ex.: simular clique em botão específico, não só fotografar).

**Armadilha nova desta rodada:** rodar um script ad hoc via `Bash` (não `run_in_background: true`)
que importa `iniciarServidorDev` duas vezes (passageiro + motorista) pode ULTRAPASSAR os 180s do
primeiro `Bash` e ser movido pro background achando estar tudo certo — mas se o processo então FICA
preso (no meu caso, uma 1ª tentativa travou cedo, com CPU parada em ~1s, sem nenhum Chromium headless
chegando a abrir — causa não identificada, pode ter sido conflito de porta com uma captura anterior da
própria `cli.mjs capturar` ainda não finalizada), o jeito mais rápido de diagnosticar é checar processos
(`wmic process where "name='chrome.exe'" ...`, `tasklist /FI "PID eq X"` pelo tempo de CPU parado) em vez
de só esperar mais — e escrever a 2ª tentativa com `console.log` após CADA `await` assíncrono (import,
launch, goto, evaluate) pra saber exatamente onde travou se acontecer de novo. A 2ª tentativa (reusando
os 2 servidores `expo start` que já estavam de pé, sem reiniciá-los) rodou em menos de 1 minuto.
