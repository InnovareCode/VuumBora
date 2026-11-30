---
name: project-s1-passada-6-qa
description: Passada 6 de QA no SHA 818d655 (22/11/2026) — APROVADO com ressalvas; limites por IP, B5/B7/B8, foco, Q4, B1, B6, B3 e identidades provados; 1 falha de suíte sob carga minha; achados Q1 a Q5 só no veredito público
metadata:
  type: project
---

Veredito completo: `docs/veredito-iris-s1-passada-6.md` (achados e pendências estão lá, não aqui). Complementa [[project-s1-passada-5-qa]]; receitas e armadilhas em [[feedback-harness-passada-6]].

**Resultado: APROVADO com ressalvas.** CI verde (run 45030995992, 4 jobs). Suíte da API 432/432 em 6 de 7 execuções; a 7ª (aff-3, presa a 2 CPUs) caiu 1 teste em `bcrypt-ceiling` quando EU tinha carga pesada em paralelo; duas execuções quietas depois passaram. api-client 220 e ui 119 x3. Limites por IP medidos com a API real e 10 de 10 mutantes mortos (M8 só com a janela de 65 s). B1 18/18 e 9 de 9 mutantes mortos. B6 21/21 x6. B3 13 linhas x 2 apps x 2 vezes. Foco: escopo do `useFocusRing` ok nos 3 motores; Pressable fora do hook sem anel no WebKit (a Lyra já tinha registrado).

**Como aplicar:** antes de mexer em `ip-rate-limits.ts` ou no teto do /48, rodar `e2e/ip6.mjs` (E1 a E9) e a mutação do `dist` (`ipmut.mjs`); a mesma bateria serve de regressão. Para o foco, a matriz por tela (`ring6.mjs`) acha Pressable novo sem anel sozinha (anda de Tab em Tab), não depende de lista de alvos.

**Condições:** o Atlas avisou às 12:12 que a máquina deixou de ficar quieta (5 frentes). Antes disso o ruído era só meu. O veredito separa as medições antes e depois do aviso.

**O HEAD andou** (818d655 -> f412e8b): só docs e um ajuste de CI; `git diff -- apps packages` vazio.
