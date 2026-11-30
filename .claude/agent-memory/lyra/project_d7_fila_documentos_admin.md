---
name: project_d7_fila_documentos_admin
description: apps/admin — fila de documentos do motorista (D7, M3): espelho do DocumentReviewPort do K0 com guarda de contrato, visualizador com URL só no clique, home por papel; o que foi provado (mock + bundle http com API falsa) e o que falta (D5, CSP do bucket, hasExpiry).
metadata:
  type: project
---

D7 entregue sobre o mock do K0 em 27/11/2026 (não commitado por mim; o Atlas commita).

**Decisão: espelhar, não importar `@vuumbora/api-client/admin`.** Importar em runtime exigiria mudar
`package-lock.json` (fora da zona) e o `apps/admin/Dockerfile` copiar `packages/api-client` +
`packages/domain` antes do `npm ci` — o mesmo par que quebrou dois deploys do site em 19/11 — sem Docker
aqui para provar. O `Result` do pacote também não é o do painel. A divergência é barrada por
[[feedback_espelho_contrato_com_guarda_tsc]].

Peças: `api/documentReviewTypes.ts` (espelho + `DOCUMENT_REVIEW_ROLES` + `DOCUMENT_REVIEW_FIELD_BY_CODE`),
`documentReview.ts` (porta + http), `documentReviewResponses.ts` (fail-closed; `view-url` só `https:`
ou `http://localhost`; motivo de falha nunca leva valor), `documentReviewMock.ts` (regras do K0,
papel lido a CADA chamada via `readMockSessionRole()` de `auth.ts`, URL = SVG `data:` fictício).
`client.ts` ganhou `fieldByCode` opcional: o servidor do M3 manda só `{code,message}`; 400/413/422
com code no mapa vira `validation` no campo certo. Telas em `pages/DocumentReview*Page.tsx`,
componentes em `components/documents/`. Rota do detalhe DENTRO do prefixo `/document-reviews` para o
`NoAccessPage` do AppShell cobrir as duas.

`homePathForRole()` em `nav/adminNav.ts`: `/` e o pós-login vão para a primeira área visível do papel
(revisor → fila; suporte/financeiro → Segurança; dono/operação seguem no pré-cadastro).

**Provado:** 54 testes `node --test` do admin (5 mutações mortas), guarda de tipos com 3 controles
negativos, 103 checagens no mock (1280/768/390: sem estouro, alvos ≥44, 16px nos campos), 28 no
bundle http minificado com API falsa no `page.route` (0 view-url antes do clique, nem em hover/foco;
CSRF + mesma Idempotency-Key no retry; URL fora de console/storage; suporte = ZERO chamada de
documento) + controle negativo (viewer que pré-carrega reprova), 25 de contraste/foco.

**Não provado / pendente:** API real (D5 não existe); formato do envelope de
`GET /document-rejection-reasons` (assumi `data` = a lista); `AdminDriverDocument` não traz
`hasExpiry` (validade é opcional na tela, o 422 decide); CSP do nginx (`img-src 'self' data:`) vai
bloquear a imagem do bucket até entrar a origem dele (D2); URL assinada devia sair com
`response-cache-control: no-store` (D3). Admin não tem passo de teste no CI.

**Correção pós-reprovação da Íris (27/11/2026, sobre dcc30bb):** 403 em qualquer chamada descarta o cadastro
([[bug_403_com_tela_aberta_deixa_dado_sensivel]]); `localViewUrlExpiry` mede a validade do link pelo `Date` do
servidor (só legível se a API expuser `Access-Control-Expose-Headers: Date` — hoje NÃO expõe; sem ele, se a
conta der ≤ 0 vale o teto de 300 s); `Dialog` ganhou `footer` opcional (botões presos ao pé) usado nos três
diálogos de documento; aviso de suspensão não cita mais o nome. 76 testes, incluindo render com DOM mínimo.
