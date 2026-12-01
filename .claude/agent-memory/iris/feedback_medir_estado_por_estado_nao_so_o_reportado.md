---
name: feedback-medir-estado-por-estado-nao-so-o-reportado
description: ao revalidar um fix de layout/overlap, medir TODOS os devEstado/variações da tela, não só o que foi reportado — um fix pode fechar o caso relatado e deixar outro (com causa raiz diferente) aberto na mesma tela
metadata:
  type: feedback
---

Achado real (M06 `oferta.tsx`, fix 10349c9): a Lyra corrigiu certo o overlap que eu reportei
(`?devEstado=texto-longo` a 320×568) e também mediu padrão/sem-rede — mas não os outros `devEstado`
da mesma tela (`aceitando`, `tomada`, `expirou`, `cancelada`, `zero`, `erro-rede`). Varrendo os que
faltavam achei `erro-rede` ainda sobreposto (25px, valor TOTALMENTE invisível) — causa raiz
DIFERENTE da que ela atacou: não é o bloco de cima crescendo (bairro longo), é o PRÓPRIO rodapé
crescendo (`InlineAlert` dentro do `FooterActions` come a altura que sobrou). O ajuste dela era fixo
(`compactHeight` sempre aplica o mesmo aperto) e não reage a um rodapé mais alto.

**Por quê isso escapa fácil:** "mesma estrutura de cartão" (como a própria Lyra registrou,
honestamente, no commit) é uma suposição razoável mas não prova — o rodapé pode variar de altura por
um motivo que não tem nada a ver com o cartão que foi corrigido.

**Como aplicar:** quando revalidar um fix de overlap/geometria numa tela com múltiplos `devEstado`
(oferta, corrida, etc.), varrer TODOS eles na largura crítica com um script que mede
`getBoundingClientRect()` do elemento de interesse contra o rodapé REAL daquele estado (o rodapé pode
trocar de testID entre estados — aqui `oferta-footer` vira `oferta-revogada-footer`). Não vale ler o
código e confiar que "é a mesma estrutura" — meça.

**Bônus de rigor:** para confirmar que um achado remanescente NÃO é regressão do fix (só incompleto),
reconstruir a versão anterior do arquivo (`git show <commit-pai>:caminho > arquivo`), aplicar por
cima, medir o MESMO estado, reverter. Aqui provou que piorou de 56px pra 25px — o fix ajudou, só não
fechou aquele estado específico.

Ver [[project-m5-c10-oferta-relogio-servidor-qa]].
