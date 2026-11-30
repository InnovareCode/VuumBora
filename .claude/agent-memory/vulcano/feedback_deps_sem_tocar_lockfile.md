---
name: feedback-deps-sem-tocar-lockfile
description: Como usar Playwright/pngjs/qualquer pacote npm sem declarar dependência nem tocar package.json/package-lock.json — reaproveitar o cache do npx
metadata:
  type: feedback
---

Pedido explícito (F09, 22/11/2026): não editar `package.json`/`package-lock.json` da
raiz porque outro agente (Lyra) é a única pessoa mexendo no lock naquele momento.
Resolvido sem declarar a dependência: `npm config get cache`\`/_npx/<hash>/node_modules/`
guarda uma cópia de QUALQUER pacote que algum `npx <pacote>` já tenha baixado nesta
máquina (Playwright, pngjs, etc., mesmo vindo de outra ferramenta/outro agente,
como `eas-cli` que trouxe `pngjs` sem eu pedir). Padrão reaproveitável:

```js
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// 1. tenta require(pkg) normal (local)
// 2. varre `_npx/*/node_modules/<pkg>` e tenta require(caminho absoluto)
// 3. se nada: erro explicando "rode npx <pkg> --version uma vez, ou peça para declarar"
```

Implementado em `tools/qualidade-tela/lib/resolve-dep.mjs` (genérico, qualquer
pacote). **Armadilha:** `npm config get cache` via `execFileSync('npm.cmd', ...)`
dá `EINVAL` no Windows (precisa ser `execSync('npm config get cache')`, com shell).
E caminho Windows com `/c/Users/...` (estilo Git Bash) não funciona em `require()`
do Node nativo — precisa do caminho `C:\Users\...` de verdade.

**Armadilha de versão (Playwright especificamente):** cada cópia em cache do
`playwright`/`playwright-core` tem um `browsers.json` fixando a revisão exata de
Chromium/WebKit que ela sabe lançar. Se a revisão instalada em
`%LOCALAPPDATA%\ms-playwright` não bater, dá "Executable doesn't exist" mesmo com o
navegador no disco. `lib/browsers.mjs` varre todas as cópias em cache e escolhe a
que bate; quando nenhuma bate (aconteceu com o WebKit desta máquina), força
`executablePath` na revisão mais nova instalada — funciona para abrir página e tirar
screenshot, mas não é a combinação que o próprio Playwright testa.

**Como aplicar:** sempre que um agente precisar de uma ferramenta de linha de
comando/biblioteca npm só para rodar localmente (não para o app em produção), cheque
primeiro se já tem algo em cache do npx antes de pedir para declarar no
`package.json` — evita mexer no lock por uma dependência de desenvolvimento pontual.
