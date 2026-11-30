---
name: feedback-harness-d6
description: Armadilhas e receitas da QA da D6 (27/11/2026) — cenário de dev com envio instantâneo, clique triplo síncrono engana, API falsa HTTPS para logar no export de produção, cache isolado para exportar com Metro no ar, Firefox do roteiro da Lyra
metadata:
  type: feedback
---

- **`?devCenario=` recria o mock com `uploadStepDelayMs: 0`**: o envio é instantâneo, "Enviando… N%" nunca aparece e um
  segundo toque a 60 ms cai em "Enviar próximo documento" (mesma posição do rodapé). Para progresso, sair no meio e
  toque duplo, usar sessão SEM cenário (login novo, cliente padrão de 250 ms por passo).
- **Três `el.click()` síncronos na mesma tarefa furam a trava do React** (o estado só re-renderiza no microtask) e
  geram 3 pedidos. Não é toque de gente: provar toque duplo com `dblclick()` ou `mouse.click` espaçados.
- **Logar no export de PRODUÇÃO sem API real:** `fake-api.mjs` (HTTPS com `/v1/auth/login` e `/v1/auth/me`,
  `consent: null`, CORS `*`) + `ignoreHTTPSErrors`. Produção recusa `http:`. No Git Bash o `openssl req` precisa de
  `-config ossl.cnf` (arquivo mínimo) e `-subj "//CN=127.0.0.1"`.
- **Exportar com outro Metro no ar:** `TEMP`/`TMP` apontando para uma pasta própria isola o `metro-cache` (não
  existe `node_modules/.cache` neste repo). Mesmo assim, esperei o portão terminar antes de mutar arquivo.
- **Grep do bundle minificado não acha acento** ("Cadastro em análise" vira `\xe1`): procurar trecho ASCII.
- **Firefox do `roteiro-d6.mjs` da Lyra falha** (protocolo 1543 × 1538 instalado): usar
  `scratchpad/pw/node_modules/playwright-core` + `executablePath` do firefox-1538.
- `page.screenshot({path: new URL(...).pathname})` vira `%20` e falha calado: passar caminho em texto.
- Sonda de foco: diferença de `outline` com `style none` não é anel. O anel do input está no wrapper (borda 2 px
  amarela) e o das abas é um nó filho novo. Com `mode: 'onBlur'`, passar Tab num formulário vazio pinta tudo de vermelho.

Ver [[project-d6-cadastro-motorista-qa]], [[feedback-mutacao-real-precisa-restart-metro]].
