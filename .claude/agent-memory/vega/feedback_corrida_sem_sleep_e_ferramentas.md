---
name: feedback-corrida-sem-sleep-e-ferramentas
description: Teste de corrida com sleep mata mutante so as vezes (SF4 sobreviveu na suite da Iris); gates deterministicos; armadilhas do Bash/Windows (escape em heredoc, python3, API do HEAD com arvore suja, kill -TERM que nao mata)
metadata:
  type: feedback
---

- **Teste de corrida com `sleep` deixa mutante vivo "so as vezes".** O teste antigo do SF4 (`login que chega enquanto o refresh é GRAVADO`) matava o mutante em ~7 de 8 rodadas e sobrevivia nas demais, em especial na 1ª execução logo depois de copiar a árvore (antivírus/carga). A Íris viu "SOBREVIVEU"; eu, rodando só aquele teste, vi "MORTO". Causa raiz: a ordem dos eventos dependia de `sleep(5/20/40)`; sob carga o cenário se desfaz e o código mutado passa.
  **Why:** nenhuma assertão estava errada — o cenário é que não acontecia.
  **How to apply:** corrida = promessas controladas (`deferred`), `waitFor(condição)` e portão de gravação (`spy.holdWrites(chave)`, em `packages/api-client/test/helpers/session-kit.ts`); cada teste afirma a PRÉ-CONDIÇÃO (o refresh está em voo / a gravação está presa) antes de provocar a corrida. Meça com `REPEAT=3` no harness de mutação: `KILLED` só vale se falhou em TODAS as rodadas, `FLAKY` é tão ruim quanto `SURVIVED`. Negativo ("nada chamou X") em ponto síncrono pode checar logo após o `await`; senão `sleep` curto só como segundo cinto.
- **Mutar sempre em cópia fresca, com o trecho achado EXATAMENTE 1 vez** (senão `INVALID`), com `\r\n` normalizado (a árvore é CRLF por `autocrlf`) e copiando também `docs/contrato-identidade-apps.md` (o teste "mock x contrato" lê esse arquivo por caminho relativo; sem ele o baseline já falha e tudo "morre"). Harness: junção `node_modules` -> raiz (`fs.symlinkSync(alvo, caminho, 'junction')`).
- **Bash tool no Windows:** sequências com barra invertida dentro de heredoc (`\\r\\n`, `\\x1b`) chegam diferentes do que foram escritas, e um script com muitas aspas/crases falhou com "unexpected EOF" (de novo em 27/11, DUAS vezes, mesmo com `<<'EOF'` entre aspas: TS com crase + `${}` + aspas mistas). Primeira escolha para edição grande: `Write` do script/trecho no scratchpad (nome próprio, a pasta é compartilhada com outras sessões) e `python3 arquivo.py alvo` ou `cat trecho >> alvo`. Em 27/11 `python3` rodou normal várias vezes (não pendurou). Script com escape ou template literal: grave com `Write` e rode com `node arquivo`. `python3` é o atalho da Loja no Windows e PENDURA o shell (nem `taskkill` foi permitido): não invocar, usar `node`. `mklink` com caminho com espaço falha: usar o `fs.symlinkSync`.
- **"API real do HEAD" com a árvore suja de outro agente:** `git archive HEAD apps/api | tar -x -C <pasta>` + junção de `node_modules` da raiz; rodar `tsx` com cwd nessa pasta. HEAD mudou durante a tarefa (Atlas commitou), então registre `git rev-parse --short HEAD` no relatório.

**Acréscimos (27/11/2026, D5):** (1) heredoc do Bash com `\n`/`\u0000` passado ao python virou caractere REAL no fonte (NUL dentro de regex): script com barra invertida vai por Write + `python3 arquivo.py`; conferir com varredura de caractere de controle. (2) `spawnSync` de um script que fala com um servidor falso (SMTP, HTTP) aberto NO MESMO processo dá timeout: o laço de eventos do pai fica parado; use `execFile` assíncrono.

**REPETIDO em 27/11 (G3), apesar da nota acima:** uma regex de caractere de controle escrita com barra dupla dentro de heredoc
`<<'PYEOF'` virou NUL real no fonte do mock; o sinal foi `git diff --stat` mostrar `Bin` e o grep dizer "Binary file matches".
Regra dura: edição com QUALQUER barra invertida vai por `Write` de um `.py` (montando o texto com `chr()`/concatenação) ou pela
ferramenta `Edit`; e, antes de dar a fatia por pronta, varrer todo arquivo alterado com `tr -cd '\000-\010\013\014\016-\037\177' | wc -c`.

**E as ferramentas `Write`/`Edit` também (27/11, revisão da G2-G4):** uma sequência \uXXXX escrita no conteúdo pode chegar ao
arquivo como o CARACTERE de verdade. Controle C0 ficou escapado, mas marcas de direção, largura zero, BOM e acentos
combinantes viraram caracteres INVISÍVEIS na regex (o código funciona, mas ninguém vê o que está ali). A varredura com
`tr` não pega (não são bytes de controle). Regra: depois de escrever qualquer escape Unicode, varrer por categoria
(`unicodedata.category` em Cf, Mn, Cc) e reescrever o achado como escape com um `.py` que monte a barra com `chr(92)`.
O teste de mutação acusou: o trecho da regex "não foi achado" porque no arquivo estava o caractere, não o escape.

**`kill -TERM $PID` do git-bash NÃO mata um `node.exe` real no Windows — mesmo com `wait` devolvendo código 143 (01/12/2026, M5 C3).**
Testei manualmente um processo filho (`node --import tsx test/helpers/job-worker-process.ts`) com `kill -TERM $CHILD && wait $CHILD` — o
shell devolveu exit code 143 (parece morto), mas `tasklist` continuava mostrando o `node.exe` vivo (PID real diferente do que o bash
reporta: a emulação POSIX do git-bash tem sua própria noção de PID, desalinhada do PID do Windows). O zumbi ficou escutando o MESMO
`vuumbora_jobs`/Postgres de teste por **mais de uma hora**, entre sessões, e roubou ~75% dos jobs de um teste de 2-processos seguinte
(contagem batia 40/40 `done` no banco, mas só ~9 linhas `PROCESSED` apareciam nos dois processos esperados — o 3º trabalhador invisível
pegava o resto). Sinal de alerta: `done` no banco bate, mas a soma do que os processos que você está observando dizem ter feito não bate.
**Como evitar:** (1) nunca confiar em `kill -TERM`/`wait` do git-bash para provar que um processo Node morreu — checar com
`tasklist | grep node.exe` (ou `wmic process where "name='node.exe'" get ProcessId,CommandLine`) antes de seguir. (2) Para matar de
verdade: `taskkill //PID <pid> //F` (barra DUPLA — `/PID` sozinho o git-bash expande para um caminho e o taskkill devolve "argumento
inválido"). (3) Em teste automatizado que precisa desligar um processo filho de verdade (não produção, que já usa SIGTERM em Linux),
prefira um protocolo que não dependa de sinal do SO: linha `STOP\n` por stdin, o filho lê e chama `process.exit()` sozinho — funciona
igual nas duas plataformas (ver `test/helpers/job-worker-process.ts`). (4) Depois de QUALQUER teste manual com processo em background,
`tasklist | grep node.exe` antes de considerar o ambiente limpo — principalmente antes de confiar num "deu 40/40" de um teste de
concorrência com múltiplos processos reais.
