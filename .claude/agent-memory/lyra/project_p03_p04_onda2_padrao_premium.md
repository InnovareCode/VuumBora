---
name: project_p03_p04_onda2_padrao_premium
description: Onda 2 do padrão premium no passageiro — P03 (início) e P04 (origem/destino): o que mudou, o que ficou de fora por decisão, e o PlacesPort mock novo.
metadata:
  type: project
---

22/11/2026. Fichas: `docs/fichas-de-tela/P03-inicio.md`, `P04-origem-e-destino.md`. Padrão:
`docs/padrao-premium-telas.md` (PP-2 a PP-9 decididos pelo Atlas: "menu e sino, sem abas,
conforme a prancha").

**P03 (`apps/passenger/app/(app)/index.tsx` + `src/components/home/*`):**
- `HomeHeader` ganhou ☰ (abre `HomeMenuSheet`, novo) + logo centralizado de verdade (caixa
  esquerda/direita do mesmo `touchTarget`, igual à técnica do `ScreenHeader` C-17) + sino.
  `BottomTabBar` de 4 abas SAIU (só o passageiro a usava; motorista não foi tocado).
- `HomeMenuSheet`: Modal (mesmo padrão do `ConfirmDialog` — scrim sem toque, foco do RNW).
  Só Viagens/Perfil/Configurações (rotas reais); Carteira e Ajuda NÃO entraram — não têm tela.
- `SafetyPromoBanner` SAIU (PP-6/D-07: prometia "motoristas verificados", "suporte 24h", "10%
  OFF" — nenhum real). O componente continua no repo, órfão, caso o dono queira reaproveitar
  com conteúdo verdadeiro depois.
- `GreetingRow` reescrito: era avatar + "Passageira VuumBora"; virou "Olá, {nome}!" +
  "Para onde vamos hoje?" (a pergunta que a tela responde, ficha §2/§3). <360pt: só o título
  curto "Para onde vamos?", sem a linha de saudação.
- `QuickAccessGrid`: 4 itens com subtítulo → 3 itens (Casa/Trabalho/Favoritos) SEM subtítulo
  (ficha: "a prancha tem 3, sem subtítulo"). "Agendar" saiu (decisão 14 adiada). Toda a lógica
  de grade 2×2 abaixo de 375pt saiu junto — não fazia mais sentido com 3 itens só.
  **Pendência:** "Atalho sem endereço salvo vira 'Salvar Casa'" não foi implementado — não
  existe fonte real de "lugar salvo" (API do usuário).
- `HomeMapPreview` ganhou a prop `bleed` (some a moldura/raio de baixo, `flex:1`, margem
  horizontal negativa IGUAL à margem do `AppShell` no breakpoint atual — 16 abaixo de 375,
  20 acima). Mapa é o ÚLTIMO elemento do conteúdo, sangrando até a borda e o pé (ficha §2).
- Categorias (F08b) e o invariante `requestedCategory` da store: **preservados sem alteração**,
  por pedido explícito do Atlas (PP-2 manda isso ir para a P05, que ainda não existe).

**P04 (`apps/passenger/app/(app)/destino.tsx` + `src/components/destination/*`):**
- `RouteInputCard` (novo, local): cartão único com origem (círculo verde `map.pickup`) +
  destino (pino vermelho `map.destination`) + linha conectora + botão ⇅. Corrige o defeito de
  consistência que a auditoria apontava (origem era disco AMARELO).
- Origem começa travada em "Sua localização atual" (renomeado de "Local atual" nos dados mock,
  `src/data/mockPlaces.ts` — era a copy errada contra a ficha); tocar converte pra campo de
  texto. **Regra nova:** escolher o DESTINO com a origem já resolvida navega DIRETO pra Home
  (sem precisar de "Confirmar"); editar a ORIGEM por último é o único caminho que mostra o
  `FooterActions` com "Confirmar". Ver `isUnmodifiedSelection` no código — sem essa checagem,
  reabrir a tela com destino já escolhido mostrava "Resultados" (autobusca) em vez de "Lugares
  salvos" (achado ao testar o fluxo de reabertura, não só o caminho feliz de primeira visita).
- Busca por texto: NASCEU um adaptador de verdade. Ver [[feedback_bootstrap_sessao_mock_qualidade_tela]]
  para como provar telas atrás da guarda de sessão.
- "Escolher no mapa": `ListRow` que revela `UnavailableNoticeBanner` (G-19 — sem mapa real/C-12
  ainda, não finge navegar).
- "Permissão negada" (ficha): **não implementado** — não há `expo-location` nesta fatia nem em
  nenhuma anterior; não dá pra simular negação de uma permissão que nunca é pedida.

**PlacesPort mock (novo, estava só declarado no contrato sem adaptador):**
`packages/api-client/src/passenger/places-mock-adapter.ts` (`createMockPlacesPort`), exportado
em `index.ts`. Consumido por `apps/passenger/src/places/placesClient.ts` (singleton, mesmo
padrão de `passengerRideClient.ts`). Atraso simulado 350ms + debounce de 300ms na tela = o
estado "carregando" da ficha aparece de verdade. Endereços fixos de Natal/RN (não é a amostra
da F10, é menor). Quando o Mapbox entrar (D1, `docs/area-de-servico-natal.md`), troca só esse
adaptador.

**Bug achado e corrigido na própria fatia:** ver [[bug_routeinputcard_outline_e_texto_fixo]].

**Zona tocada:** `apps/passenger/app/(app)/{index,destino}.tsx`, `apps/passenger/src/{components/home,components/destination,data/mockPlaces.ts,places}`,
`packages/api-client/src/passenger/{places-mock-adapter.ts,index.ts}`, `tools/qualidade-tela/screens.config.mjs`
(entradas P03/P04). **Não toquei** `packages/ui`, `apps/driver`, `apps/admin`, nem
`lib/probes/contraste.mjs` (reservado ao Vulcano nesta rodada).
