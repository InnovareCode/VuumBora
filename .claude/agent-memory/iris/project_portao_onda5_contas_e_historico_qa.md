---
name: project-portao-onda5-contas-e-historico-qa
description: QA da onda 5 (P11,P13,P14,M12,M13,M14) em 52dc2d5 — REPROVADO por número de WhatsApp errado no motorista; resto aprovado com sondas + prova à mão
metadata:
  type: project
---

Commit candidato `52dc2d5` (branch `fatia/f09-onda5`, merge de `fatia/f09-onda5-passageiro` 719dc52 +
`fatia/f09-onda5-motorista` 79ea1ef), validado em **cópia limpa** via `git worktree add --detach 52dc2d5`
(nunca na pasta de trabalho — a `main` local já tinha essas mudanças como diff não commitado por cima, o que
teria misturado as duas coisas).

## Veredito: REPROVADO

**Achado único e bloqueante:** `apps/driver/src/support/openSupportChannel.ts:12` —
`WHATSAPP_DIGITS = '5584931132584'` tem um "9" a mais depois do DDD. O número oficial, usado pelo site e
pelo app do passageiro (`apps/passenger/src/support/supportChannels.ts:9`), é `558431132584` (= (84)
3113-2584, confirmado em `docs/direcao-apresentar-a-marca.md:96` e no histórico da Lyra do site). Provado
ao vivo: interceptei `window.open` no clique de "Falar no WhatsApp" na M14 e a URL real foi
`https://wa.me/5584931132584?text=...` — motorista com um problema (inclusive em corrida, quando a seção
Segurança sobe pro topo) não cai no número certo. O comentário do próprio arquivo cita "(84) 3113-2584"
mas o código não bate com o comentário — bug de digitação, não decisão.

**Tudo o resto: aprovado**, com prova real (não só leitura de código):
- Sondas oficiais (`node cli.mjs sondas`) nas 10 telas (P11,P11b,P13,P13b,P14,M12,M12b,M13,M13c,M14) × 4
  tamanhos × estados padrão/sem-rede = 80 combinações: **zero** ultrapassaViewport, alvosPequenos,
  sobreposicoes, contrasteReprovado, aneisDeMouse, linksComFalhaDeAtivacao, linksComControleInvalido.
  `textoTruncado:1` em M12 é truncamento de 1 linha esperado (rota longa do mock), não bug.
- **semIndicadorDeFoco (achado da sonda) é FALSO POSITIVO, confirmado por mim, não só repetindo a palavra
  da Lyra.** Tab real (`page.keyboard.press('Tab')`) + `getComputedStyle` em TODAS as 10 telas: todo alvo
  real mostra indicador visível de teclado. A sonda erra de 3 formas diferentes, cada uma específica de um
  componente: (1) ela mede ANTES do documento ter foco real — sem um clique prévio na página, Playwright
  manda o 1º Tab pra fora do documento e o teste "não acha" os elementos seguintes (isso também me
  enganou numa primeira tentativa: child crachou achando que os cartões do histórico não eram focáveis —
  eram, só faltava `page.mouse.click()` antes do 1º Tab); (2) a `BottomTabBar` (abas do motorista) desenha
  o anel como uma CAMADA FILHA própria (`position:absolute; borderColor` — ver `BottomTabBar.tsx` comentário
  "não é o outline do Pressable"), não como `outline` CSS — confirmado vendo o 3º filho do botão virar
  `borderColor: rgb(255,204,0); borderWidth: 2px` ao focar; (3) o `PasswordInput` mostra o anel no DIV
  wrapper (muda de borda cinza pra amarela), não no `<input>` em si. Qualquer sonda/script que só olhe
  `outline` no próprio elemento focado erra nos três casos.
- **corForaDoConjunto e possivelLegado são ruído PRÉ-EXISTENTE, confirmado comparando com P03/M05 da
  `main` (commit `ef4a5d0`, sem a onda 5)**: rodei as mesmas sondas lá e saiu a MESMA cor
  `rgb(242,242,242)` nos mesmos seletores genéricos (`div#root > div > div > div > div`) e a mesma
  `fontFamily: "Times New Roman"` no inventário — artefato da sonda medindo um nó sem estilo explícito
  (herda o padrão do navegador), não introduzido pela onda 5.
- D-38 (sem linhas de tarifa fabricadas no comprovante/detalhe do motorista), PP-15 (sem linha "ainda não
  disponível" — Endereços/Preferências/Notificações simplesmente não aparecem), D-36 (abas sem seta, valor
  não amarelo), D-37 (Sair no pé da M13, sem câmera no avatar), aba "Ganhos" escondida (só 3 abas em
  `buildDriverTabs`): conferidos lendo o código das 10 telas.
- **Exclusão de conta, ao vivo, nos dois apps** (cadastro+verifyEmail+login via `window.__vuumboraIdentity`
  no mock, senha real): senha errada → fica em `/excluir-conta`, sessão continua `signed_in`, "Senha
  incorreta." aparece no CAMPO (não aviso geral); senha certa → sessão vira `signed_out`, passageiro cai em
  `/boas-vindas`, motorista em `/entrar`.
- **"Sair da conta" com confirmação, ao vivo, nos dois apps**: Cancelar mantém a sessão; confirmar encerra e
  volta à entrada.
- **Abas do motorista são navegação real** (clique muda a URL de verdade: `/`→`/historico`→`/perfil`,
  `router.replace`). Achado à parte (não bloqueante, registrado como pendência): os 3 botões de aba têm
  `accessibilityState={{selected}}` no código, mas essa versão do `react-native-web` NÃO traduz
  `accessibilityState` pra `aria-*` (só props `aria-selected` passadas diretas são repassadas — ver
  `forwardedProps` do pacote) — nenhuma aba tem `aria-selected` no DOM, nem `="false"` nem `="true"`.
  Pré-existente no componente `BottomTabBar` (existe desde a onda 2, `df743f0`), só fica "real" agora que a
  onda 5 liga a 3 telas de verdade. Leitor de tela não sabe qual aba está selecionada (a marca amarela é só
  visual). Registrar para o Vulcano/Lyra do design system.
- "Relatar um problema" no detalhe do histórico do motorista abre `/suporte` de verdade com o cartão
  "Corrida em questão" preenchido (bairro→bairro + data).
- Texto do 190 nos dois apps: "Polícia Militar, em emergência." — sem nenhuma palavra que sugira que a
  VuumBora é avisada (PP-11 respeitada).

## Revalidação em `a280d81` (filho de 52dc2d5, mesmo turno)

Atlas corrigiu a constante e criou `scripts/check-support-channels.mjs` (entra no `npm run check`/CI).
Revalidei só o que mudou, em cópia limpa nova (`git worktree add --detach a280d81`):

1. **Ao vivo:** Metro vivo do motorista (porta 8402), login mock, intercept de `window.open` no clique de
   "Falar no WhatsApp" na M14 → URL real `https://wa.me/558431132584?text=...` — número oficial confirmado.
2. `npm run check:support-channels` → `ok: os dois apps abrem o WhatsApp oficial (558431132584)`.
3. **Mutação de prova:** troquei a constante do motorista de volta pra `'5584931132584'` (o bug original) e
   rodei o check de novo → reprovou de verdade (`exit 1`, mensagem aponta o arquivo e o valor errado).
   Revertida a mutação depois, check voltou a passar.

**Veredito final da onda 5, para `a280d81`: APROVADO.** O resto da onda (sondas, exclusão de conta, Sair,
abas reais, "Relatar um problema", texto do 190) não foi refeito — já estava provado no `52dc2d5` e o filho
só mexeu no WhatsApp do motorista + no script de check.

## Para o próximo

Vega ou Lyra corrige `apps/driver/src/support/openSupportChannel.ts:12`: trocar `'5584931132584'` por
`'558431132584'` (igual ao passageiro). Pedir um teste de regressão (unitário, comparando a constante ou a
URL montada com o valor do passageiro/`docs/direcao-apresentar-a-marca.md`) pra não repetir — é exatamente o
tipo de erro que passa batido numa leitura superficial porque o COMENTÁRIO do arquivo está certo e só o
valor está errado.

Ver também [[feedback-numero-whatsapp-so-prova-digitando-e-abrindo]],
[[feedback-accessibilitystate-nao-vira-aria-em-rnw]].
