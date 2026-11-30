---
name: project_passageiro_p13_email_telefone_qa
description: QA do P13 (passageiro) mostrando e-mail/telefone reais em /perfil e /perfil/dados (30/11/2026) — APROVADO; como provei (mutação dupla) e o detalhe do auth-bootstrap.mjs oficial não cobrir telefone de registro
metadata:
  type: project
---

**Veredito: APROVADO.** Escopo: só `apps/passenger/src/identity/useAccountSummary.ts`,
`apps/passenger/app/(app)/perfil.tsx`, `apps/passenger/app/(app)/perfil/dados.tsx` (trabalho da
Lyra, ver `[[project_passageiro_p13_email_telefone]]` dela e `project-me-contrato-crescido-email-telefone`
do Vega). Nada commitado, nada tocado em `apps/admin`/`apps/api`/`packages/api-client` (QA
concorrente em voo sobre essas três).

**Prova (rodado de ponta a ponta, não só lido):** script Playwright ad-hoc em scratchpad
(reaproveitando `tools/qualidade-tela/lib/{browsers,dev-server}.mjs`, sem editar a ferramenta),
registrando 2 contas pelo gancho `window.__vuumboraIdentity` — uma com `phone`, outra sem — via
`register` → `verifyEmail` (código mock fixo `'123456'`) → `login`, navegando por `pushState` +
`popstate` (nunca `page.goto` depois do login, ver `[[feedback_bootstrap_sessao_mock_qualidade_tela]]`).
Testei os 4 breakpoints padrão do projeto (320/360/390/430) em `/perfil/dados` sem telefone: sem
overflow horizontal em nenhum, "Não informado" sempre visível e com altura > 0. `/perfil` confirmado
em 390px nos dois casos: phone quando existe, e-mail quando não, **sem nenhuma ocorrência de "ID"
público** na tela (bug antigo corrigido de verdade). `/perfil/dados`: `"<email> • Verificado"` e
`"Não informado"`, nunca a string `"null"`. Nenhuma requisição de rede (capturada via `page.on('request')`)
expôs e-mail/telefone na URL; `grep` nos arquivos mudados não achou `console.*` com dado pessoal.

**Mutação dupla, prova de que o harness pega regressão de verdade:**
1. Troquei `{account.account.phone ?? account.account.email}` por `{account.account.publicId}` em
   `perfil.tsx` → o script voltou a mostrar o ID público (`VB100001`) e o teste "/perfil mostra o
   e-mail" falhou. Restaurei e reconfirmei zero falhas.
2. Troquei `state.account.phone ?? 'Não informado'` por `String(state.account.phone)` em
   `dados.tsx` → a tela voltou a mostrar a string `"null"` (exatamente o que o critério de aceite
   proíbe) e dois checks falharam. Restaurei e reconfirmei zero falhas.

**Achado sobre a ferramenta oficial:** `tools/qualidade-tela/lib/auth-bootstrap.mjs` já existe
(`garantirSessaoEDestino`) e detecta sozinho o redirect da guarda `Stack.Protected`, mas o
`register` que ele chama **não aceita telefone** (a função `contaDeProva` não inclui o campo) —
para o caso "com telefone" tive que escrever meu próprio `page.evaluate` chamando
`identity.register({..., phone})` diretamente (o mock aceita `phone` desde a mudança do Vega,
`normalizeBrazilianPhoneForMock`). Se outro caso de teste precisar de conta com telefone no
futuro, vale considerar estender `contaDeProva`/`garantirSessaoEDestino` para aceitar overrides
em vez de reescrever o bootstrap manualmente de novo.

Capturas em `C:/Projetos/Web/Vuumbora/.saida/perfil-p13/` (6 PNGs: perfil e dados, com/sem
telefone em 390×844, mais 3 geometrias extras em 320/360/430).

Relacionado: [[feedback_bootstrap_sessao_mock_qualidade_tela]], [[feedback_ferramenta_qualidade_tela_export_quebrado]].
