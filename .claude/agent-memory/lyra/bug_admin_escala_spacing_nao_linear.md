---
name: bug_admin_escala_spacing_nao_linear
description: apps/admin — `h-8`/`h-9`/`h-10` NÃO são 32/36/40 px: o @theme troca --spacing-1..10 pela escala do token (…7=32, 8=40, 9=48, 10=64). Causa raiz do X do Dialog com 40 px e do avatar de 64 px. Leia antes de dar tamanho com h-/w-/p- no painel.
metadata:
  type: feedback
---

**Causa raiz:** `global.css` sobrescreve `--spacing-0..10` com a escala do design system
(0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 px). Então no admin: `h-7`=32, `h-8`=40, `h-9`=48, **`h-10`=64**.
De 11 para cima (e frações como `2.5`, `0.5`) volta o cálculo padrão do Tailwind (`--spacing` 4 px):
`h-11`/`min-h-11`=44, `h-12`=48, `pl-11`=44, `py-2.5`=10. Negativos seguem a mesma regra (`-mt-2` = -8 px).

Efeitos medidos na onda 6 (27/11/2026): X do `Dialog` com `h-8` = 40x40 (achado da Íris, quem escreveu
achava 32); avatar da sidebar com `h-10` = 64 px cortando o nome; `pl-10` num campo seria 64 px de recuo.

**Como aplicar:** alvo de toque = `min-h-11`/`h-11` (44) ou `h-12` (48) — nunca `h-10` achando que é 40.
Para 40 px use `h-8`. Na dúvida, MEDIR (`getBoundingClientRect`), não ler a classe. Ver
[[bug_cn_sem_tailwind_merge_classes_conflitantes]] (outra armadilha de classe que só a medida pega).
