---
name: project-gateway-d03
description: D-03 gateway (22/11/2026) — comparação entregue em docs/decisao-gateway-pagamento.md; recomendação MP condicionada a C1-C4, Pagar.me Flex a cotar, Asaas descartado pelo Pix fixo
metadata:
  type: project
---
Comparação de gateways entregue em 22/11/2026 (docs/decisao-gateway-pagamento.md), preços de tabela acessados nessa data.
Recomendação: **Mercado Pago padrão** (Pix 0,99%, application_fee por pagamento, webhook HMAC, token de cartão no cliente), **condicionado a C1-C4** por escrito: Pix no Split 1:1; se taxa/prazo do cartão são da conta do motorista (pagamento nasce na conta dele via OAuth); estorno sem saldo do motorista; dados no Brasil. **Pagar.me Flex** a cotar já (recebedor = conta bancária de qualquer banco; split só no Flex, preço não público). **Efí** reserva (motorista precisa conta Efí; webhook Pix exige mTLS). **Asaas fora**: Pix R$ 2,15 fixo (49% da comissão numa corrida de R$ 22), cartão via API passa pelo servidor (fere critério M6), período de avaliação regulatória (10 subcontas, R$ 2.000 cada, 60 dias).

Decisão de desenho que vale para qualquer gateway: split enviado como **valor fixo em centavos calculado pela VuumBora**, nunca percentual do gateway (Asaas aplica % sobre o líquido) — isso resolve a faixa 20-25% e a conciliação.

**Why:** o dono decide D-03 com números; Pix domina o custo no ticket R$ 15-30.
**How to apply:** não refazer a pesquisa do zero — conferir só se a proposta comercial chegou ou se passaram meses (preço muda). Pendências do dono: P1 gateway, P2 quem paga a taxa (recomendado: plataforma), P3 dinheiro (recomendado: fora do lançamento; comissão vira dívida do motorista abatida no split), P4 contador. Tela de recebedor do M3 depende de P1. Ver [[project-plano-mestre]].
