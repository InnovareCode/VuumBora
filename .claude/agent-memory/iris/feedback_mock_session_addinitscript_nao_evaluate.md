---
name: feedback_mock_session_addinitscript_nao_evaluate
description: Logar na sessão mock do admin (sessionStorage) via Playwright precisa de page.addInitScript ANTES do goto, nunca page.evaluate depois do load — o adaptador mock lê sessionStorage só uma vez, no módulo
metadata:
  type: feedback
---

Pra medir/capturar telas do admin em modo mock (`VITE_API_MODE=mock`) com Playwright, tentei
`page.goto('/login')` seguido de `page.evaluate(() => sessionStorage.setItem(...))`. A sessão nunca "pegava"
— a tela continuava deslogada mesmo com o item certo no `sessionStorage`.

**Por quê:** `createMockAuthAdapter()` (`apps/admin/src/api/auth.ts`) lê `sessionStorage` **uma única vez**,
numa variável de módulo (`let session = readMockSession()`), no momento em que o módulo é avaliado — ou
seja, no primeiro carregamento de QUALQUER página da SPA. Escrever no `sessionStorage` depois desse
carregamento (via `evaluate` pós-`goto`) é tarde demais: a variável já capturou `null`.

**Como aplicar:** usar `page.addInitScript((role) => sessionStorage.setItem(...), role)` ANTES do primeiro
`page.goto()` da sessão (ou de cada `page` nova) — `addInitScript` roda antes de qualquer script da própria
página, inclusive antes da primeira avaliação do módulo do adaptador mock. Mesma lógica vale para qualquer
outro mock que leia `localStorage`/`sessionStorage` só na inicialização (ex.: `readMockSessionRole` é lido a
CADA chamada, esse não tem esse problema — só a sessão em si).
