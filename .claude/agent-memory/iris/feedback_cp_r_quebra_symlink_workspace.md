---
name: feedback-cp-r-quebra-symlink-workspace
description: copiar node_modules com `cp -r` entre duas cópias do monorepo para economizar o `npm install` quebra os symlinks de workspace (@vuumbora/*) — vira pasta vazia, Metro erra ao resolver import relativo de 3 níveis
metadata:
  type: feedback
---

Para montar a cópia "antes" (pré-onda2) de um portão, copiei `node_modules` de uma cópia já instalada
(`cp -r iris-onda2/node_modules iris-onda2-antes/node_modules`) para não esperar outro `npm install` —
funciona para a MAIORIA dos pacotes, mas os pacotes do workspace (`node_modules/@vuumbora/tokens`,
`@vuumbora/ui` etc.) são **symlinks** apontando para `packages/tokens`, `packages/ui` do PRÓPRIO
checkout. `cp -r` (GNU coreutils, Git Bash) **desreferencia symlinks por padrão** — o resultado na
cópia "antes" foi uma pasta `node_modules/@vuumbora/tokens` real, mas VAZIA (não uma cópia do
conteúdo nem um link), porque o link apontava pra fora do que estava sendo copiado.

**Sintoma:** `expo start --web` sobe normalmente (porta responde), mas QUALQUER rota que importe
`@vuumbora/tokens` (ou seja, qualquer tela) trava em branco — `page.waitForFunction(innerText.length>10)`
estoura timeout. O VERDADEIRO erro só aparece buscando o bundle diretamente
(`fetch(entryBundleUrl)`, status 500, corpo JSON `UnableToResolveError`): `packages/tokens/src/index.ts`
importa `../../../VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json` (relativo, 3 níveis) — essa
conta "3 níveis" só funciona por causa da RESOLUÇÃO DO SYMLINK (o arquivo de verdade mora em
`packages/tokens/src/`, não em `node_modules/@vuumbora/tokens/src/`); com o symlink quebrado virando
pasta real DENTRO de `node_modules`, os mesmos 3 `../` nunca saem de `node_modules`, e o JSON não
existe ali.

**Como saber que é isso e não um bug de produto:** `ls -la node_modules/@vuumbora/<pacote>` — numa
cópia instalada por `npm install` de verdade, a entrada começa com `l` (symlink,
`node_modules/@vuumbora/tokens -> ../../packages/tokens`); numa cópia corrompida por `cp -r`, é um
diretório comum (`d`), normalmente vazio ou com só parte do conteúdo.

**Correção:** não copiar `node_modules` entre cópias de monorepo com workspace. Rodar `npm install`
de verdade em cada cópia nova (o `package-lock.json` garante que é rápido e determinístico, ~1 min
nesta máquina) — ou, se precisar mesmo copiar para economizar tempo, usar algo que preserve symlink
(`cp -r -P`/`cp -a`, não o `cp -r` puro do Git Bash neste Windows) e CONFERIR com `ls -la` antes de
confiar.

Ver também [[feedback-cache-global-metro-envenenado]] (outra armadilha de "mesma tela quebra em
cópias diferentes" — aquela é cache global do Metro, esta é symlink de workspace; o diagnóstico que
distingue as duas é olhar `ls -la node_modules/@vuumbora/*` antes de suspeitar do cache).
