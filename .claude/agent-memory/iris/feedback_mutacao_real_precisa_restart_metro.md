---
name: feedback-mutacao-real-precisa-restart-metro
description: mutação de prova em app sem test runner (RN/Expo) exige editar o arquivo no disco e REINICIAR o Metro — reler a página não basta, porque dev-server.mjs sobe com CI=1 (fast refresh desligado)
metadata:
  type: feedback
---

Ao provar que meu teste "pega" uma regressão num app `apps/passenger`/`apps/driver` (sem Jest/test runner
próprio — só `expo start --web`), simular a mutação só na cabeça ("se o código fosse assim, o teste falharia")
não vale como prova. É preciso editar o arquivo DE VERDADE no disco.

**Armadilha:** `tools/qualidade-tela/lib/dev-server.mjs` sobe o Metro com `CI=1` de propósito (desliga
file-watching/Fast Refresh — é pensado pra uma captura única, não uma sessão de edição). Editar o arquivo e só
recarregar a página (ou reabrir a mesma URL) NÃO pega a mudança — o bundle servido continua o antigo.

**Como fazer certo:** `server.close()` do Metro antigo → editar o arquivo no disco (guardando o conteúdo
original) → `iniciarServidorDev(app)` de novo (processo novo, bundle novo) → rodar o teste → reverter o arquivo
e fechar esse Metro também. Custa ~15-20s a mais por mutação (boot do Metro), mas é a única forma honesta de
provar que a checagem pega a regressão.

Ver [[project-f08b-e-p02b-qa]].
