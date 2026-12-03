---
name: bug_tsconfig_sem_lib_dom_document_global
description: apps/passenger e apps/driver não têm a lib "DOM" no tsconfig (canário contra código web em arquivo nativo) — `document.createElement` quebra o typecheck num `.web.tsx`, mesmo que `HTMLDivElement` como tipo funcione.
metadata:
  type: project
---

Achado escrevendo `RideRouteMap.web.tsx` (A6, 03/12/2026): `document.createElement('div')` deu
`TS2584: Cannot find name 'document'`. Causa: `apps/passenger/tsconfig.json` e
`apps/driver/tsconfig.json` têm `"lib": ["ES2022"]`, que SOBRESCREVE (não mescla) o
`"lib": ["DOM","ESNext"]` de `expo/tsconfig.base` — deliberado, para pegar código web colado sem
querer num arquivo nativo.

**Pegadinha:** `HTMLDivElement` como TIPO (`useRef<HTMLDivElement | null>`) continua funcionando —
vem de um shim leve dos elementos JSX intrínsecos (`<div>`), não da lib DOM inteira. Só os GLOBAIS
de valor (`document`, `window`, `navigator` direto) ficam de fato indisponíveis.

**Como evitar:** em `.web.tsx`, preferir a API da própria lib de terceiros em vez de montar DOM à
mão — ex. `new mapboxgl.Marker({ color })` em vez de `document.createElement('div')` + `Marker({
element })`. Se algum dia for inevitável usar `document`/`window` de verdade num `.web.tsx`, a
correção é adicionar `"DOM"` ao array `lib` DAQUELE arquivo via um `tsconfig` específico (ou
`/// <reference lib="dom" />` no topo do arquivo) — nunca mudar o `lib` do projeto inteiro, que
perderia o canário para todo o resto do código nativo.

Relacionado: [[project_a6_mapa_real_corrida_e_destino]].
