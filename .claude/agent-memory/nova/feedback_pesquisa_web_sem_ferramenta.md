---
name: feedback-pesquisa-web-sem-ferramenta
description: WebSearch/WebFetch falham neste ambiente (erro de modelo); pesquisar com node fetch em scripts no scratchpad, incluindo truques para páginas renderizadas por JS
metadata:
  type: feedback
---
WebSearch e WebFetch falharam de novo em 22/11/2026 ("issue with the selected model"), como em 20/11. Não insistir: ir direto para Node 26 com `fetch`.

**Why:** a pesquisa de gateways só saiu porque o caminho alternativo funcionou; tentar as ferramentas de novo só gasta chamadas.
**How to apply:**
- Busca: GET em `https://html.duckduckgo.com/html/?q=...`, extrair `a.result__a` e decodificar `uddg=`.
- Página: `fetch` com User-Agent de navegador, tirar script/style/tags e gravar em arquivo; depois Grep no arquivo, nunca despejar a página inteira.
- Docs no ReadMe (docs.asaas.com, docs.pagar.me): acrescentar `.md` à URL e usar `llms.txt` como índice.
- Central de ajuda do Mercado Pago é renderizada por JS: o conteúdo vem escapado dentro do HTML (`<...`); desescapar `\uXXXX` e `\n` antes de tirar as tags.
- Scripts e downloads em pastas separadas do scratchpad; em Bash com `&`, usar caminhos absolutos (o `cd` não vale para os jobs em segundo plano).
