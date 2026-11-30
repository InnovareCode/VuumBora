---
name: feedback-cache-global-metro-envenenado
description: cache GLOBAL do Metro (%TEMP%\metro-cache, %TEMP%\metro-file-map-expo-*) pode ficar com uma resolução do resolver customizado (metro.config.js) corrompida entre cópias/processos diferentes na mesma máquina — limpar essas pastas antes de reportar "a tela não carrega" como bug do produto
metadata:
  type: feedback
---

Em duas cópias limpas diferentes (`git archive` de commits distintos, F08b e P02b), a MESMA tela (até a raiz
`/`) travou em branco com `pageerror`: `src/identity/mode.ts foi carregado diretamente — o metro.config.js
deveria ter redirecionado "./mode" para "./mode.http" ou "./mode.mock" antes de chegar aqui`. Reproduzia 100%
das vezes, inclusive depois de `page.reload()` — parecia um bug real do resolver customizado do
`metro.config.js` (`resolveIdentityModeTarget`).

**Não era.** `%TEMP%\metro-cache` e `%TEMP%\metro-file-map-expo-*` são cache GLOBAL do Metro, fora de qualquer
cópia de projeto — se duas cópias/processos diferentes rodaram `expo start --web` na mesma máquina em sequência
(ou em paralelo), uma resolução antiga/corrompida do resolver customizado pode ficar presa nesse cache e ser
reaproveitada por um Metro NOVO, mesmo com `metro.config.js` idêntico e correto no disco.

**Diagnóstico rápido:** se a MESMA tela falha igual em cópias/commits diferentes, e falha mesmo com reload
(não só na 1ª visita), suspeite do cache antes do código. `rm -rf` (ou `Remove-Item -Recurse`) nessas duas
pastas + `iniciarServidorDev` de novo resolveu nas duas cópias, de primeira, sem tocar em nenhum código.

**Quando desconfiar:** sessões de QA que sobem vários Metro em sequência/paralelo na mesma máquina (comum numa
rodada de portão com várias cópias). Registrado também em [[feedback-ferramenta-qualidade-tela-export-quebrado]]
(mesma família de armadilha: cache de bundler entre processos), e em [[project-f08b-e-p02b-qa]].
