---
name: project-f08b-e-p02b-qa
description: QA da F08b (corrida do passageiro sobre o mock + oferta só-bairro do motorista) e conferência da P02b (rodapé fixo do cadastro) — ambas APROVADAS, 22/11/2026
metadata:
  type: project
---

F08b (`c5a88a2`, branch `fatia/f08b`) e P02b (`ccd4aad`, branch `fatia/f09-p02b`), as duas sobre a `main`
`394a0d6`. Testadas em cópias limpas (`git archive`) separadas, Metro vivo, portas acima de 8800 (8810/8811 e
8820). Veredito completo em `docs/veredito-iris-f08b.md`.

**F08b — 39/39 checagens, inclui mutação de prova real:** mutei de verdade `onCompleted` de
`useRideRequestStore.ts` (recibo lê categoria selecionada em vez de pedida), reiniciei o Metro e confirmei que a
checagem de preço detecta a regressão (2490¢ vs 1890¢ esperado); arquivo revertido depois. Prova que D-08/D-09
(Entrega/Pet/Motorista mulher desligadas) nunca aparecem no DOM da Home, que trocar categoria depois do pedido
não muda o preço (via gancho de store só da cópia de teste), e que cancelar (com e sem motorista) realmente para
a simulação.

**P02b — 16/16 checagens:** CTA sempre visível sem rolar nas 4 larguras, nada overlapa no fim do scroll, resumo
"Revise os campos" aparece dentro do `FooterActions`, link de login funciona.

**Por que isso importa:** registra o padrão "mutação real exige restart do Metro" e "scroll de verdade, não
`scrollTo()`" — ver [[feedback-mutacao-real-precisa-restart-metro]] e
[[feedback-scrollto-nao-confiavel-rn-web]].

**How to apply:** próxima QA de fluxo de corrida (F08c+) pode reaproveitar o roteiro de login via
`window.__vuumboraIdentity` (cadastro+verifyEmail com código fixo `123456`+login) em vez de reinventar; é o
único jeito de entrar no grupo `(app)` sem API real.
