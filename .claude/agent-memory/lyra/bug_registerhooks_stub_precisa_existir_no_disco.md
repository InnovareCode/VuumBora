---
name: bug_registerhooks_stub_precisa_existir_no_disco
description: node:module registerHooks com load() devolvendo source "virtual" não basta quando o script de teste roda sob --import tsx — o gancho CJS do tsx lê o ARQUIVO pelo nome, ignorando a source do load(). O arquivo do stub tem que existir de verdade no disco (fs.writeFileSync), não só a URL ser um file:// válido.
metadata:
  type: feedback
---

Completa [[feedback-registerhooks-file-url-windows]] (achado da Íris, 30/11/2026): aquele achado corrigia o formato da
URL (`file:///C:/...` com letra de unidade). Ao aplicar a correção em `packages/ui/test/useNetworkStatus.test.ts`,
troquei a URL fabricada por `pathToFileURL(path.join(os.tmpdir(), 'nome.cjs'))` — URL válida nos dois SOs — e o teste
ainda quebrava, agora com `ENOENT: no such file or directory, open '...react-native.cjs'`.

**Causa raiz:** o script de teste roda via `node --import tsx --test`. O `tsx` registra o PRÓPRIO gancho de CJS
(`tsx/dist/register-*.cjs`) que, ao compilar o módulo, faz `fs.readFileSync` do **nome do arquivo** resolvido — não
usa a `source` que o `load()` do `registerHooks` devolveu. Então mesmo com `resolve()`/`load()` corretos (URL válida,
`shortCircuit: true`, `source` certa), o `Module._compile` por baixo tenta ler o arquivo de verdade e estoura ENOENT
se ele não existir.

**Correção:** antes de `registerHooks`, escrever o conteúdo de verdade no disco:
```js
fs.mkdirSync(STUB_DIR, { recursive: true });
for (const [url, source] of Object.entries(STUB_SOURCE)) fs.writeFileSync(fileURLToPath(url), source);
```
e limpar no `after()` com `fs.rmSync(STUB_DIR, { recursive: true, force: true })`. O `load()` do `registerHooks`
continua no código (não faz mal, só nunca é de fato o caminho exercitado quando o `tsx` está no meio).

**Como evitar:** ao usar `registerHooks`/`Module._resolveFilename` para simular um módulo em um projeto que roda
testes com `tsx` (ou qualquer outro loader que instale seu próprio gancho de CJS), tratar a URL do stub como um
caminho que PRECISA ter um arquivo real por trás — nunca confiar só em `load()` devolver a fonte. Medir rodando
`npm test -w <pacote>` de verdade (não basta ler o código), como já dizia a regra original.

Ver também [[feedback-registerhooks-file-url-windows]], [[bug_rnw_accessibilitystate_nao_vira_aria]].
