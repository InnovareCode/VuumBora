---
name: feedback-validar-sonda-como-codigo
description: ao revalidar uma sonda/ferramenta de QA nova (não só o código que ela testa), checar seletor (falso-negativo por convenção de nome não bater) e heurística (falso-positivo em cenário legítimo que ela não foi desenhada pra distinguir) — não só rodar e ver passar
metadata:
  type: feedback
---

Quando alguém entrega uma sonda NOVA (não um fix de app), validar como código mesmo: ler a lógica
inteira, não só rodar e conferir que "achou o que devia". Duas classes de erro que mutação sozinha
não pega (mutação só prova que ela pega o caso QUE FOI TESTADO, não os que não foram):

**Falso-negativo por convenção de seletor.** A sonda `rodape-fixo.mjs` usa
`[data-testid$="-footer"]` pra achar o rodapé — bate com `FooterActions` (dezenas de telas), mas
NÃO com `BottomTabBar` (`testID="driver-tab-bar"`, sem sufixo `-footer`). Resultado: rodando a sonda
numa tela com tab bar, ela encontra ZERO rodapés e portanto ZERO achados — SEMPRE, mesmo que haja
overlap de verdade. Silencioso, sem warning. Só achei grepando quem usa `BottomTabBar` e comparando
o testID literal contra o padrão regex — não apareceria rodando a sonda contra a tela que já tinha
(porque a tela testada, M06, usa `FooterActions`, que bate).

**Falso-positivo por heurística que não distingue "rolável de propósito" de "preso atrás do fixo".**
Construí uma página HTML sintética (fora do app, só pra isolar a lógica da sonda) com uma lista de
20 itens mais alta que a área de rolagem visível — cenário NORMAL de qualquer tela de lista/histórico.
A sonda acusou 12 "achados". A heurística ("elemento cujo fundo passa do topo do rodapé") não
diferencia "este item está mais abaixo porque a lista é longa, role pra ver" de "este cartão devia
caber e não cabe". Pra telas de conteúdo FINITO (como M06, 3 cartões que deviam caber sem rolar) a
heurística é válida; pra telas de lista ela precisa de outra regra (ex.: só contar elemento cujo
TOPO já está dentro da viewport — isso sim distingue "espiando por baixo do rodapé" de "simplesmente
mais pra baixo na lista").

**Como aplicar:** antes de aprovar uma sonda nova pra rollout amplo, (1) grepar os seletores dela
contra TODAS as variações de nomenclatura reais do código-alvo (não assumir que a convenção é
universal), e (2) testar a heurística contra um caso sintético do padrão oposto ao que ela foi
desenhada pra pegar (aqui: lista legítima vs. conteúdo preso) — mais barato que descobrir rodando
contra o app inteiro e lendo ruído.

Ver [[project-m5-c10-oferta-relogio-servidor-qa]].
