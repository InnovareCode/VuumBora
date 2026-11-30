---
name: project-d6-cadastro-motorista-qa
description: QA da fatia D6 (cadastro do motorista M02 etapa 2/M03/M04 sobre o mock K0, d18107c, 27/11/2026) — APROVADO com ressalvas; o roteiro da Lyra não pega hash truncado; produção mostra "ainda não aberto" e não chama /v1/driver
metadata:
  type: project
---

Candidata `d18107c` (main), cópia limpa `git worktree add --detach` pelo caminho LONGO. Veredito: **APROVADO com
ressalvas**. Nenhuma promessa das telas quebrada.

**Provado por mim (não só repetido da Lyra):**
- SHA-256: embrulhei `port.requestUploadUrl` e `uploader.upload` (o upload faz `fetch(blob:)` e calcula o SHA do blob):
  3 MB aleatório, PDF com os 256 bytes, PNG de 10 MB exatos (limite aceito), tipo vazio + `.PNG`, "Trocar arquivo"
  A→B + queda de rede = o declarado e o blob batem com o `crypto` do Node. Chromium e WebKit.
- Zero chamada da porta e zero requisição fora do Metro com 7 arquivos ruins, câmera negada, seletor fechado,
  arquivo bom ainda não enviado e sem rede (toque forçado no botão desligado).
- Textos por código: 55/55 (dados 13, veículo 9, URL 11, submit 8, URL vencida 2x sem laço, leitura da Home 6);
  a `message` do servidor nunca aparece.
- **Mutação real M1 (hash só do 1º MB): minha sonda reprova, o roteiro da Lyra passa 60/60** — o check dela usa um
  PNG de 70 bytes. M2 (sem o teto de 10 MB): as duas reprovam.
- Produção: export sem `--dev` + API falsa HTTPS só com login/me → Home, /cadastro/* e /perfil mostram "Cadastro de
  motorista ainda não aberto", sem "Ficar online"; a API recebeu só login e me (nenhum /v1/driver).
- Portão 33 entradas × 4 larguras (168 sondas): 0 geometria/contraste/links; `semIndicadorDeFoco` (525) e
  `avisoOrdem` são falso positivo (Tab real: 63 alvos, todos com anel; input no wrapper, aba em camada filha).

**Ressalvas:** "Faltam 1 de 7" (concordância) em M03, Home e Perfil; mock do cadastro e cenários de dev vão no
bundle de produção (código morto, ganchos dobrados); cabeçalho "Olá, Carlos! Pronto para dirigir?" + "3" fixos em
produção ao lado de "ainda não aberto" (pré-existente, ficha M05 §10); nenhum teste automatizado commitado da lógica
pura do D6 (o app não tem runner); o fato público do `application_not_approved` vira falso quando o D4 abrir.

**How to apply:** ao revalidar envio de documento, usar arquivo ≥ 3 MB aleatório no check de SHA. Roteiros em
`scratchpad/iris-d6/` (provas-d6.mjs, textos-d04.mjs, foco-d6.mjs, producao-d6.mjs, fake-api.mjs).
Ver [[feedback-harness-d6]].
