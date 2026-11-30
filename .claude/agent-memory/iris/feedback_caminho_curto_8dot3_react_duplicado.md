---
name: feedback-caminho-curto-8dot3-react-duplicado
description: rodar o Metro/qualidade-tela por um caminho 8.3 (C:\Users\PERSON~1\...) duplica o React no bundle ("Invalid hook call", tela branca em TODAS as rotas dos dois apps); usar o caminho longo (C:/Users/Personal Computer/...)
metadata:
  type: feedback
---

Se a cópia (worktree) for chamada pelo nome curto 8.3 do Windows (`C:\Users\PERSON~1\AppData\...`, que é como o
scratchpad costuma vir no briefing), o `expo start --web` sobe e serve o bundle, mas a página fica **branca em toda
rota dos dois apps**. O console mostra `Invalid hook call ... more than one copy of React` e um `pageerror`
`Cannot read properties of null (reading 'useRef')`. Na captura isso aparece como `page.waitForFunction: Timeout
30000ms exceeded` em todas as telas.

**Causa:** o `npm ci` cria os links de workspace (`node_modules/@vuumbora/*`) apontando para o caminho LONGO
(`/c/Users/Personal Computer/...`), enquanto o `cwd` do Metro vem do caminho curto (`APPS_SRC` sai do
`import.meta.url` do jeito que o módulo foi importado). Aí o Metro resolve o mesmo `node_modules/react` por dois
caminhos diferentes e empacota duas instâncias. Existe UMA cópia física só (conferido com `find`), ou seja, não é
dependência duplicada.

**Correção:** é o mesmo diretório, só que chamado pelo caminho longo
(`C:/Users/Personal Computer/AppData/Local/Temp/...`). Dá para ver qual nome o git registrou com `git worktree list`.
Com isso a P01 renderizou em 11,8 s, de primeira. Não precisa limpar cache nem mexer em código.

**Quando desconfiar:** tudo em branco, nos dois apps, desde a primeira rota, com "Invalid hook call" no console.
Antes de culpar o código, confira se algum caminho do comando tem `~1`.

Achado em 27/11/2026, na captura da galeria para o dono (94e7688). Ver também
[[feedback-cache-global-metro-envenenado]] (outra armadilha de ambiente com o mesmo sintoma de tela branca) e
[[feedback-ferramenta-qualidade-tela-export-quebrado]].
