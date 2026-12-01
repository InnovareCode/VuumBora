---
name: project_f06_diagnostico_build_android
description: F06 (primeiro build Android real, EAS) — achado de dependência nativa duplicada e como corrigir override já com lockfile travado; o que falta de projectId/owner antes do eas init.
metadata:
  type: project
---

Diagnóstico pré-build feito em 01/12/2026, SDK 58.1.0, antes do `eas login` do dono (conta Expo criada agora).

**Achado real (não é "tudo ok"):** `npx expo-doctor` reprovava 1/20 nos dois apps — `react-native-reanimated`
duplicado (4.7.1 nos apps vs 4.7.2 hoisted na raiz) e `react-native-worklets` (0.13.0 vs 0.13.1). Causa: nenhum
`package.json` da raiz declara essas duas libs; `expo-router` e `react-native-drawer-layout` pedem `"*"`/`">=
2.0.0"` (satisfeito por qualquer versão), então o npm hoisted a versão mais nova encontrada na árvore enquanto os
dois apps, com pin exato (`"4.7.1"`/`"0.13.0"`), ficavam com cópia própria aninhada — duas cópias reais no native
build. `expo-doctor` pega isso; `npm install` sozinho não via sintoma nenhum.

**Correção:** adicionar as duas libs em `overrides` na raiz do `package.json` (mesmo padrão já usado pra
`react`/`react-native`), pinadas na MESMA versão que os apps já pedem.

**Armadilha que custou tempo:** só editar `overrides` e rodar `npm install` **não bastou** — npm viu o lock já
"up to date" e manteve a resolução antiga (4.7.2/0.13.1 na raiz), mesmo com os arquivos apagados de
`node_modules`. Só funcionou depois de **remover manualmente as entradas dessas duas libs do `package-lock.json`**
(todas as ocorrências, raiz e aninhadas nos apps) antes de rodar `npm install` de novo — aí sim o resolver
recalculou do zero, dedupou pra uma cópia só na raiz, e as pastas `node_modules` dos dois apps ficaram vazias.
Ver também [[expo-sdk-upgrade-fluxo]] (override de react/react-native) e [[expo-monorepo-hoisting]] (hoisting
quebrado por instalação incremental) — é a mesma família de problema, mas aqui a reinstalação completa (`rm -rf
node_modules` geral) não era necessária: apagar as entradas específicas do lock bastou.

**Prova:** `npx expo-doctor` 20/20 nos dois apps depois da correção; `npx expo prebuild --no-install --platform
android` gerou `android/` limpo nos dois (sem erro), testado em `apps/passenger` e `apps/driver` dentro do próprio
projeto (não precisou de cópia externa, porque `android/`/`ios/` já estavam no `.gitignore` e não existiam antes —
removi as pastas geradas e revertido o `package.json` que o prebuild reescreve sozinho, via `git checkout`).

**O que falta para o build real (bloqueado em login do dono):** nenhum dos dois `app.config.ts` tem
`extra.eas.projectId` nem `owner`. Como é config dinâmica (`.ts`, não `app.json` estático), o `eas init` **não
consegue escrever direto nele** — mesma limitação já vista com `expo install --fix` em
[[expo-sdk-upgrade-fluxo]] item 5. O CLI imprime o bloco `extra.eas.projectId` pra colar à mão. São DOIS projetos
EAS distintos (slugs diferentes: `vuumbora-passenger` e `vuumbora-driver`), então `eas init` roda uma vez em cada
app e o `projectId` gerado precisa ser commitado nos dois `app.config.ts`.
