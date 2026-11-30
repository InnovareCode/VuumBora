---
name: project-ds-dividas-c87ac9b-qa
description: QA das dívidas do design system em c87ac9b (rede no web, aria nas abas, anel da rolagem e do CTA, escala do Avatar, 190 fixo na P09) — APROVADO com ressalvas; o que ficou sem guarda automática e as áreas frágeis
metadata:
  type: project
---

c87ac9b (main, 27/11/2026), cópia limpa no caminho longo, apagada no fim. **APROVADO com ressalvas.**

Provado por mim: rede só com `context.setOffline` (espião no `change` do navigator.connection = 0) em 5 telas x 4
larguras + WebKit; aria-selected/aria-checked com `tablist` pai, acompanhando Enter e clique; anel da rolagem como
camada irmã (mesmo retângulo, some ao sair, volta com Shift+Tab, segue a faixa de rede, setas rolam com ele); anel do
CTA 4 lados amarelos em 7 telas x 4 larguras + WebKit, sem anel no mouse; Avatar sm/md/lg = 32/44/64 (12/17/24 px)
em 9 telas; P09 com 190 no rodapé, inteiro e no topo, tel:190 por clique e teclado. Portão oficial 172 combinações:
zero geometria, contraste, alvo pequeno, link.

Mutantes: 8 de unidade mortos; integração MI1 (hook sem o navegador), MI2 (aba volta a accessibilityState), MI3
(anel acende com foco do filho), MI4 (anel antes da superfície) mortos pelas minhas sondas.

**Ressalvas (áreas frágeis para a próxima):**
- **MI1 não tem guarda automática:** suíte 134/134 e o sem-rede da ferramenta (que dispara o `change`) passam com a
  correção desfeita. Só `setOffline` puro pega.
- Base do anel da rolagem escurecida pela sombra do rodapé (154,123,0) em P07/P07c/P08: a camada é desenhada antes
  do `footer` no AppShell. É a mesma causa que a correção resolveu no CTA. Passa no G-22 (4,7:1).
- Vizinhos ainda com accessibilityState: StarRating (no pacote de UI), cartão de categoria (P05), pagamento (P06),
  OnlineToggle (M05, `role=switch` sem aria-checked). Espaço não alterna o interruptor do ListRow (só Enter).
- A 320, um alvo no pé da rolagem fica com a base do anel cortada (o Tab encosta a borda). Medido igual com o
  ButtonCore de antes, ou seja, é anterior ao commit.

Ver [[feedback-sonda-semindicador-tres-causas]], [[feedback-netinfo-web-semrede-nao-chega]], [[project-portao-onda4-corrida-qa]].

**Atualização 30/11/2026 — refiz a verificação (não herdei o relato da Lyra):**
- R2 (MI1 sem guarda): `packages/ui/test/useNetworkStatus.test.ts` novo, exercita o módulo de verdade (`registerHooks`
  com stub REAL em disco, não só `source`). Windows: 140/140. Mutei de propósito (desliguei o lado do navegador) e
  4 dos 6 casos caem — guarda funciona. Restaurado e revalidado 140/140.
- R1 (anel escurecido pela sombra do rodapé): `AppShell.tsx` agora desenha `{footer}` ANTES da camada do anel (era
  depois) + `scroll-padding` (8pt topo, 24pt rodapé, só web). Portão oficial `sondas` em P07/P07c/P08/M05/M13 × 4
  larguras × padrão/sem-rede = 36 combinações, `semIndicadorDeFoco: 0` em todas, `semRedeSoReageAoChange: false`
  em todas (não regrediu o achado da onda 4). Saída completa em
  `tools/qualidade-tela/.saida/sondas/resumo-sondas.json` (não versionado).
- Vizinhos com `accessibilityState` (StarRating, OnlineToggle M05): agora `aria-pressed`/`aria-checked`/`aria-busy`
  direto, confirmado no DOM com Playwright real contra o Metro vivo (`getAttribute`, não dedução lendo o código).
  Espaço no `OnlineToggle` (`page.keyboard.press('Space')`) dispara `onToggle`: `aria-busy` vira `true` na hora,
  `aria-checked` vira `true` só depois do "backend" simulado assentar (não otimista, como o comentário promete).
- **APROVADO.** As 4 ressalvas de c87ac9b fechadas e reprovadas por mim de novo (não só lidas). `npm run check`
  limpo (boundaries, docker-context, support-channels, sem-cifra, typecheck dos 8 workspaces).
- Pendente (fora do pedido desta rodada): cartão de categoria (P05) e pagamento (P06) ainda não confirmados com
  `accessibilityState`; Espaço no `ListRow` continua só com Enter (eram parte da ressalva 3 original, mas não
  entraram no aceite desta tarefa).

**Atualização 30/11/2026 — G-22 (`RouteInputCard`) e Espaço no `ListRow` fechados, QA própria (não herdada da Lyra):**
Ver [[project-g22-routeinputcard-ring-webkit]] e [[feedback-contraste-de-anel-so-por-pixel-real]] para os detalhes
e a armadilha de medição. Resumo: anel do campo de destino 11,44:1 (era 1,21:1) confirmado por pixel real em WebKit,
não só Chromium; `Espaço` no `ListRow` com `toggle` alterna `aria-checked` nos dois motores (sem uso em produção
ainda, só no catálogo dev).
