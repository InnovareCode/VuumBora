---
name: feedback_download_com_teto_prazo_duro_e_env_de_build
description: Padrões da rodada Q6 (22/11/2026) — download conferido com teto lido em fluxo e prazo por Promise.race, perfil de build lendo VUUMBORA_* só do ambiente real (getOriginalEnvValue), PasswordInput com autocorrect fixo; e as armadilhas do runner de mutação (processo pendurado) e da prova do metro.config.
metadata:
  type: feedback
---

**`fetchVerifiedText` (packages/ui/src/device/verifiedText.ts):** o corpo é lido em fluxo (`response.body.getReader()`) com contador de bytes; ao passar de `maxBytes` a leitura PARA e o
fluxo é cancelado (um `arrayBuffer()` só devolve depois de ler tudo, não impõe teto). O `fetch` do React Native é o `whatwg-fetch` — SEM `body` —, então no aparelho cai no
`arrayBuffer()` e só o `Content-Length` e a conferência depois protegem o teto (guardar isso ao falar de "provado"). O prazo corre contra o pedido INTEIRO (`fetch` + leitura) com
`Promise.race`, não só `abort()`: um fetch que ignora o sinal não pendura a função. Regras que os testes ensinaram:
- `Promise.race` assina as duas promessas: a rejeição tardia do pedido que perdeu fica tratada ali; `.catch` extra era código morto (sobreviveu à mutação, foi apagado);
- flag `stopped` + `cancel()` no timer: leitura que começa DEPOIS do prazo (resposta tardia, corpo sem fim) tem que nem começar — teste próprio, o mutante sobrevivia sem ele;
- vazamento de temporizador se prova com `process.getActiveResourcesInfo().filter(n => n === 'Timeout')` antes/depois de cada desfecho;
- teste de fluxo: dublê com a forma do `ReadableStream` (`getReader/read/cancel`) cujo `arrayBuffer()` LÊ TUDO como o real, contador de blocos lidos, corte no meio de caractere UTF-8.

**Runner de mutação que pendura (Windows):** `subprocess.run(timeout=...)` com `shell=True` não mata o `node` filho e `communicate()` fica preso para sempre (mutante que deixa laço/temporizador
vivo). Usar `Popen` + `communicate(timeout)` + `taskkill /F /T /PID`, e `node --test --test-force-exit --test-timeout=20000`. Mutante que vira laço de microtarefas infinito mata por
travamento, não por asserção: rodar esse mutante com `--test-name-pattern` do teste que o pega para ter a mensagem de asserção.

**Perfil de build (apps/*/metro.config.js, IDÊNTICOS — `cp` de um para o outro):** `VUUMBORA_*` só vale se veio do ambiente real do processo. O Expo CLI carrega o `.env*` da pasta do APP
ANTES de ler o `metro.config.js` (e o arquivo carrega o da raiz com `load()`), então "ler `process.env` no topo do arquivo" não separa ambiente de arquivo. O que separa:
`require('@expo/env').getOriginalEnvValue(chave)` (guarda o valor de antes de qualquer `.env` para toda chave que um arquivo tocou, nos dois caminhos de carga). Sem essa função o arquivo
ABORTA (falha fechada), em vez de ficar mais fraco calado. O aviso lista só os NOMES ignorados, nunca valores. Prova: harness em scratch com monorepo falso (`node_modules` por junction para o do
repo), preload que faz o `loadProjectEnv` do CLI na pasta do app, e cada entrada rodada contra o arquivo do `git show HEAD:` (antes) e da árvore (depois) — controle negativo e "o que já passava
continua passando" na mesma tabela; depois `expo export` real com `.env.local` temporário (git-ignorado) e o config restaurado por hash.

**`PasswordInput`:** o `InputCore` repassa `spellCheck={autoCorrect}`, então `autoCorrect={false}` fixo cobre os dois; a prop saiu do tipo (`Omit`) para tela nova não esquecer nem desfazer. Prova no DOM
(`autocorrect="off"` e `spellcheck="false"` no `<input>`, oculta e visível), com controle (campo de nome tem `on`/`true`) e mutação (tirar a prop reprova). `codigo` e `redefinir-senha` não abrem por URL
direta (dependem do estado do fluxo): abrir pelo caminho real (cadastro → código; esqueci-senha → redefinir).

Relacionado: [[feedback_mutacao_sobreviventes_assert_objeto_inteiro]], [[feedback_telas_de_dev_fora_do_build_por_metro_blocklist]], [[project_a3_secure_storage_and_verified_text]].
