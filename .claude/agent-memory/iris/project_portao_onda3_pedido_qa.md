---
name: project-portao-onda3-pedido-qa
description: QA do portão da onda 3 do padrão premium (P05 categoria/orçamento nova, P06 confirmação reescrita) — APROVADO, 23/11/2026
metadata:
  type: project
---

Candidata: `fatia/f09-onda3` (`940832a`) sobre `main` (`c971581`). Veredito completo em
`docs/veredito-iris-portao-onda3.md`.

**Fluxo real de clique provado** (a Lyra só tinha provado por `?devSeed=1` direto na rota): login pelo
gancho de identidade → Home → atalho Casa/Trabalho → `/categoria` (P05) → seleciona categoria →
Continuar → `/confirmacao` (P06) → Solicitar (segundo toque não duplica) → `/buscando` → simulação
completa → `/concluida`, preço da categoria **pedida** (não a 1ª da cotação) propagado até o recibo.
Favoritos (sem lugar salvo) vai para `/destino`, não tenta abrir P05 sem destino.

**3 mutações reais provaram a regressão pedida pelo Atlas** (editar no disco + restart do Metro,
[[feedback-mutacao-real-precisa-restart-metro]]): (1) habilitar `pet` no mock-adapter → aparece no DOM
quando deveria estar fora (B1); (2) `confirmacao.tsx` usar `quoteCategories[0]` em vez de
`.find(categoryId)` → preço de P06 muda pra errado; (3) `onCompleted` do store usar
`quoteCategories[0]` em vez de `requestedCategory` → recibo muda pra errado. As 3 revertidas depois.

**Achado novo de sonda: `semIndicadorDeFoco` pode ser falso negativo em anel de foco "por fora"
(`focusRingStyle('outside', ...)`).** A sonda de foco mede COBERTURA DE PIXEL do outline sobre o
elemento; um anel desenhado FORA do elemento (técnica usada no balão "‹ voltar" da P05 e no botão
Voltar do `ScreenHeader`) nunca cobre o elemento o suficiente pra bater o limiar, mesmo funcionando de
verdade. Confirmei com Tab real + `getComputedStyle` (`outline: rgb(255,204,0) solid 2px` ao focar).
**Regra:** sempre que a sonda acusar `semIndicadorDeFoco` num elemento que usa `focusRingStyle('outside', ...)`,
confirmar por Tab real antes de reportar como defeito — é o mesmo padrão de
[[feedback-numberoflines-webkit-line-clamp-no-leaf]] (a sonda automática mede uma coisa plausível mas
errada pro caso específico).

**`possivelLegado` (sonda de estilo) pode ser falso positivo em indicador de seleção circular**
(ex.: `radio`/`radioSelected` do `PaymentMethodOption`: 24×24, fundo e borda amarelos sólidos nas 4
bordas). A heurística ("fundo sólido + borda igual nos 4 lados") é genérica demais pra distinguir
"card chapado legado" de "círculo de seleção colorido" — a própria sonda já documenta isso como
indício, não reprovação; inspecionar o elemento exato (rect + seletor) antes de aceitar.

**`contagemAmarelo`/`corForaDoConjunto` ruidosos: sempre comparar contra uma tela JÁ APROVADA antes de
reportar.** Rodei a mesma sonda em P04 (aprovada na onda 2) e os MESMOS achados apareceram
(`rgb(242,242,242)` de fundo, 2 elementos sem indicador de foco) — confirma que é ruído da ferramenta/
pré-existente, não regressão desta fatia. Ver [[feedback-geometria-scroll-vs-overflow]] (mesma técnica:
rodar o script numa baseline aprovada pra validar o próprio script antes de confiar nele).

Ver também [[project-portao-onda2-telas-casa-qa]] (mesmo formato de nota por tela) e
[[feedback-producao-devdev-eliminado-no-bundle]] (reaproveitado aqui pra provar `?devSeed` eliminado
em produção, com `EXPO_PUBLIC_API_URL=https://...` necessário pro `metro.config.js` não abortar o
export de produção).
