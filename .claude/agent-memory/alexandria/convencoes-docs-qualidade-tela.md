---
name: convencoes-docs-qualidade-tela
description: Como documentar tools/qualidade-tela sem afirmar o que não foi medido — tempos sem fonte, .saida que pode ser anterior ao commit, banner sem conexão no amarelo, telas sem prancha
metadata:
  type: project
---

Doc da ferramenta: `docs/qualidade-tela.md`. Código: `tools/qualidade-tela/`. Verificado em 27/11/2026 (commit 07580fa).

- **Tempos de execução (ex.: "captura ~20 min, sondas ~39 min") não estão em nenhum arquivo do repo.** A ferramenta não
  grava duração. Se o número vier do Atlas, escreva como "informado pelo Atlas, a confirmar".
- **`tools/qualidade-tela/.saida/` é local e descartável.** Antes de usar um `resumo-sondas.json` ou `manifest.json` como
  prova de um commit, compare `geradoEm` com a data do commit (`git log -1 --format=%ci <sha>`). Em 27/11 o resumo
  local (11:55 -03) era anterior ao commit 07580fa (12:38 -03).
- **O banner sem conexão ainda conta no amarelo** (`lib/probes/estilo.mjs` não o exclui). A decisão do Atlas (não contar,
  `docs/fichas-de-tela/README.md`) só vale no doc até a ferramenta separar.
- **Sem-rede:** `aplicarSemRede` lança erro só se `navigator.onLine` continuar `true`. Banner ausente vira
  `bannerVisivel: false`, sem erro. Quem escrever "para com erro se não há banner" está errado.
- **Telas sem prancha** (G-07b não se aplica): ler a lista no `screens.config.mjs` (`pranchaArquivo` ausente); não
  copiar a lista de memória, ela muda.

**Why:** o doc já tinha afirmações de estado antigo (item 8 "sem-rede idêntico a padrao", "NetworkBanner não existe") e
um tempo sem fonte seria lido como medido.

**How to apply:** ao atualizar este doc, confira cada afirmação no código, marque o que não é verificável como
"a confirmar" e diga quais provas são anteriores ao commit atual.
