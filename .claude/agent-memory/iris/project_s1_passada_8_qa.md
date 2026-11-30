---
name: project-s1-passada-8-qa
description: Passada 8 de QA no SHA 35233d8 (fatia/f02, 22/11/2026, F02/B4 + correção do Órion 3f) — APROVADO com ressalvas; fluxo real passageiro/motorista provado em http contra API+Postgres reais; exclusão de conta pelo cliente provada com token real; expo export --dev quebra ao servir estático (achado de ambiente, pré-existente, não é regressão)
metadata:
  type: project
---

Veredito completo: `docs/veredito-iris-s1-passada-8.md`. Complementa [[project-s1-passada-7-qa]] (CI/ambiente) e
[[project-s1-passada-6-qa]] (bateria de regressão original). Receitas e armadilhas em
[[feedback-harness-passada-8]].

**Resultado: APROVADO com ressalvas.** Começou no `99dfa53` (F02/B4: identidade real em preview/production,
simulada só em development, por troca de MÓDULO no `metro.config.js`), mas o Atlas avisou a meio do trabalho que a
branch ganhou `35233d8` (correção do Órion 3f: `production`/`preview` com `NODE_ENV` de dev, tipo `expo export
--dev`, agora aborta também — sem isso saía um bundle "quase produção" com `__DEV__` ligado). Como eu ainda não
tinha testado nada sobre `99dfa53` (só ambiente), refiz o escopo inteiro contra `35233d8` em vez de só reconferir o
delta — mais seguro e não custou muito mais, já que o delta é só 33 linhas em 3 arquivos.

**Como aplicar:** o `metro.config.js` dos dois apps intercepta o import `./mode` (`identityClient.ts`) e troca por
`./mode.http` (preview/production sempre; development com `VUUMBORA_IDENTITY=http` no ambiente real) ou
`./mode.mock` (development, padrão) — TROCA DE MÓDULO em tempo de build, não um `if` em runtime (o arquivo perdedor
nunca entra no grafo do Metro). Antes de mexer nessa guarda, rodar os 4 cenários do `ci.yml` (positivo https,
negativo http, negativo resolver mutado, negativo `--dev` em release) nos dois apps — script reaproveitável em
[[feedback-harness-passada-8]].

**Achado mais importante (Q9, não bloqueia, é de AMBIENTE):** `npx expo export --dev` servido por um servidor
estático simples e navegado direto quebra em QUALQUER rota (até `/`) com "Requiring unknown module 847" (LogBox
vermelho, app nunca monta). Reproduzi IDÊNTICO no commit anterior a F02 (`2523d67`, sem a troca de módulo nova) —
não é regressão desta fatia. Mas isso quer dizer que `tools/qualidade-tela` (que usa exatamente esse export +
servidor estático pra capturar telas) **nunca foi provada de ponta a ponta com navegador de verdade** nesta
máquina — só o `exportar` (que não navega) foi testado até agora. Usei `npx expo start --web` (Metro vivo) em vez
do export estático para toda a prova de UI desta passada — funciona normalmente. Reportar ao Vulcano/Lyra antes de
confiar nas capturas da ferramenta.

**Exclusão de conta pelo cliente:** não existe `deleteAccount` no `packages/api-client` nem tela nos apps — "pelo
cliente" aqui significa capturar o TOKEN REAL (escuta de rede) de uma chamada autenticada feita pelo app de
verdade durante o login, e chamar `POST /v1/auth/delete-account` direto com ele. Funcionou de ponta a ponta (senha
errada 401, senha certa 200, mesmo token depois 401, login antigo falha, recadastro com o mesmo e-mail funciona).
A rota em si já tinha sido provada isolada na [[project-s1-passada-7-qa]]; a novidade aqui é a integração com o
token que o app de verdade emite.

**"Sessão sobrevive a recarregar":** no web a sessão é SÓ MEMÓRIA por desenho (A3) — recarregar a página perde a
sessão em mock E em http igualmente, não é isso que a garantia promete (ela é do cofre NATIVO, sem aparelho pra
testar). Reproduzi a garantia real no nível do `packages/api-client`: duas instâncias de `IdentityClient` sobre o
MESMO "cofre" (um `Map` meu), a 2ª representando "fechar a força e reabrir". Achado fino: `session.restore()` é
SEMPRE otimista (só lê o token local, nunca bate no servidor) — em `http` E em `mock` a 2ª instância mostra
`signed_in` logo após o restore; a diferença só aparece na 1ª CHAMADA autenticada (`me()`): em `http` funciona
contra o servidor real, em `mock` falha (`invalid_refresh_token`) e cai pra `signed_out/session_expired`. Não
assumir que `restore()` já prova a sessão — testar sempre com uma chamada de rede depois.

**HEAD não andou** (`db821a3` -> `a04216f` em `main`, só o veredito de docs da própria passada 7; `fatia/f02`
parada em `35233d8`).
