---
name: feedback-registerhooks-file-url-windows
description: node:module registerHooks com URL stub "file:///algo-sem-letra-de-unidade" quebra 100% no Windows (ERR_INVALID_FILE_URL_PATH) e o CI (ubuntu) não pega — achado na revalidação das sondas de foco/sem-rede (30/11/2026)
metadata:
  type: feedback
---

`packages/ui/test/useNetworkStatus.test.ts` (novo, do Vulcano, para fechar a ressalva R2 do DS c87ac9b) usa
`node:module` `registerHooks` com uma URL de stub tipo `file:///__vuumbora_test_stub__/react-native.cjs` — um
"caminho" inventado só para o resolver achar. No **Windows**, `fileURLToPath` (chamado por dentro do loader CJS ao
resolver o `require`) exige que o `file://` tenha letra de unidade (`file:///C:/...`); sem ela, estoura
`TypeError [ERR_INVALID_FILE_URL_PATH]: File URL path must be absolute`. No POSIX (CI, `ubuntu-24.04`) o MESMO código
passa, porque `file:///qualquer/coisa` já é um caminho absoluto válido lá — por isso `npm test -w @vuumbora/ui`
fecha verde no CI e quebra 100% das vezes rodando local no Windows (medido 2x, mesmo erro).

**Why:** o "rodou e passou" do autor não provava nada aqui — ele rodou noutro SO (ou nem rodou), e o CI nunca ia
acusar porque é Linux. É o mesmo princípio de "você não herda o resultado do outro agente", só que o motivo é SO,
não falta de esforço.

**How to apply:** ao revisar qualquer teste que usa `registerHooks`/`Module._resolveFilename` com URL de stub
fabricada, rodar `npm test -w <pacote>` de verdade NO WINDOWS antes de aceitar — não basta ler o código nem confiar
no CI. Se for autor: prefixar a URL fake com `file:///` + letra de unidade (`file:///C:/...` fixo, ou
`pathToFileURL(path.join(os.tmpdir(), 'nome.cjs'))` de verdade) resolve nos dois SOs.

Ver [[project-portao-sondas-foco-semrede-revalidadas]] (achado completo, 30/11/2026).
