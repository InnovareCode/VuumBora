---
name: project-m5-c10-oferta-relogio-servidor-qa
description: QA da M5-C10 (motorista, 9167563) — contador da oferta por relógio do servidor provado por clique próprio + mutação; achado pré-existente M06 valor cortado a 320px (card tem overlap decorativo, mas só a variante texto-longo corta o TEXTO legível)
metadata:
  type: project
---

APROVADO (ver handoff completo para o Atlas). Três coisas que valem registrar para a próxima vez que mexer em M05/M06/driverRideClient:

**Scroll do AppShell FUNCIONA — não repetir a alegação "sem rolagem disponível" sem medir.** A Lyra reportou M06@320 com `devEstado=texto-longo` sem rolagem; medi com `page.mouse.wheel` (contexto `hasTouch:true`) e o conteúdo rola de verdade (ScrollView real, `AppShell scroll`), resolvendo o overlap. O que É real: no REPOUSO (sem gesto nenhum), a 320px, o cartão "Ganho estimado" fica atrás do rodapé fixo — mas só o FUNDO do cartão no estado padrão (14px de decoração, texto "R$ 18,90" continua 100% legível, 3px de folga); no estado `texto-longo` o TEXTO em si ("R$ 1.234,56") perde ~20px de altura (uns 36% da caixa) por trás do rodapé, só a metade de cima dos dígitos aparece. Prova: `getBoundingClientRect()` de `[data-testid="oferta-valor"]` vs `[data-testid="oferta-footer"]`, nas 4 larguras — só ocorre em 320px, zero em 360/390/430.

**Pré-existente, não da C10: provado algebricamente, não só lendo o diff.** `startNewOfferCycle` usa o MESMO valor (`1890` centavos, mesmos bairros "Lagoa Nova"/"Tirol") antes e depois da C10 para o estado padrão — o DOM renderizado é byte-a-byte idêntico, então qualquer overlap no estado padrão já existia. O diff da C10 (`git show 9167563 -- oferta.tsx`) também não toca `const styles` nem o JSX dos cartões, só a origem dos dados.

**Mutação própria no contador de relógio (não reaproveitei a da Lyra):** removi `- getServerClockOffsetMs()` (deixei `- 0`) em `oferta.tsx`, subi Metro fresco (processo novo por chamada do meu `dev-server.mjs`, sem o perigo do fast-refresh preso), e `?devSkewMs=30000` mostrou "45s" no load (errado). Revertido, voltou a "15s". Com a correção, três cenários (+30s, -30s, 0) convergem no MESMO instante real de expiração (±2s de tolerância da varredura) e aceitar a oferta com ±30s de desvio navega para `/corrida` com sucesso nos dois sentidos.

Ver [[feedback-harness-onda4]] (ainda vale: `CI=1 expo start` não recarrega sozinho — por isso sempre subi um processo NOVO por rodada, nunca reaproveitei um Metro antigo depois de editar o arquivo).
