---
name: feedback-producao-dev-eliminado-no-bundle
description: para provar que um gate `__DEV__ && ...` some de verdade em produção, gerar um build de producao real (expo export sem --dev, VUUMBORA_BUILD_PROFILE=production) e grep o bundle minificado — não basta ler o código-fonte
metadata:
  type: feedback
---

Ressalva 3 da onda 2 (M05b, `?devAprovado=false`): a ficha pedia confirmar que em produção o parâmetro não
muda nada. Ler o código (`__DEV__ && devAprovado === 'false' ? false : true`) só prova a INTENÇÃO — não prova
que o bundler de verdade elimina o `__DEV__` em build de loja.

**Como provei de verdade:** `npx expo export --platform web` com `VUUMBORA_BUILD_PROFILE=production` (sem
`--dev`) gera um bundle por rota minificado de verdade. `grep -o "__DEV__" <bundle da rota>` não encontrou
nada (constante eliminada em tempo de build) e a variável que guarda `registrationApproved` apareceu
literalmente como `const D=!0` (hardcoded `true`) no bundle — ou seja, mesmo que o parâmetro
`devAprovado=false` chegasse na URL de produção, o código que o liga a `registrationApproved` nem existe mais
ali. O `useLocalSearchParams` ainda desestrutura `devAprovado` (variável morta, o minificador não removeu),
mas isso é inofensivo — não é lido em lugar nenhum depois do dead-code-elimination do `__DEV__`.

**Regra:** para qualquer gate `__DEV__`/`__PROD__` que precise ser confirmado como "inofensivo em produção",
gerar o export de produção real e grepar o bundle da rota — não aceitar só a leitura do código-fonte como
prova. `expo export` falha com `EPERM` se o `--output-dir` cair fora do próprio projeto por path traduzido
errado pelo Git Bash (ex.: `/tmp-x` virou `C:\Program Files\Git\tmp-x`) — usar caminho absoluto Windows
completo (`C:/Users/.../scratchpad/...`) evita isso.

Ver [[project-portao-onda2-telas-casa-qa]] (ressalvas `ea1ad77`).
