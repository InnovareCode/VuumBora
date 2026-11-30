---
name: bug_qualidade_tela_saida_compartilhada_entre_agentes
description: tools/qualidade-tela/.saida/capturas é um diretório ÚNICO no disco, compartilhado por qualquer sessão que rode a ferramenta — duas Lyras em paralelo (passageiro e motorista) se pisam, e o G-07b (lado-a-lado) pode compor uma imagem com uma captura ANTIGA mesmo com o código fonte já certo. Achado em 22/11/2026 (onda 1, M01/M02 do motorista).
metadata:
  type: feedback
---

**Sintoma:** depois de editar `entrar.tsx`/`criar-conta.tsx` (título, posição de link, `FooterActions`) e confirmar com
`node cli.mjs capturar --telas M01,M02` + `node cli.mjs sondas --telas M01,M02` que tudo batia (CTA fixo visível,
zero sobreposição), rodei `node cli.mjs lado-a-lado --telas M01,M02` alguns minutos depois e as imagens compostas
mostraram a versão ANTIGA da tela (título "Entrar" em vez de "Acesse sua conta", link "Esqueci" acima do CTA em vez
de abaixo, logo `lockup` em vez de `selo` no M02) — **mesmo o código fonte já tendo as edições** (conferido por
`grep` direto no arquivo).

**Causa raiz:** `lib/side-by-side.mjs` NÃO sobe Metro — ele só lê o PNG que já existe em `.saida/capturas/<app>/`
(escrito pelo comando `capturar`). Esse diretório é **compartilhado por qualquer processo** que rode a ferramenta
nesta máquina, sem isolamento por sessão/porta/PID. Entre o meu `capturar` (que gerou os PNGs certos) e o meu
`lado-a-lado` (que os leu), outro processo — quase certamente a outra Lyra rodando a mesma ferramenta em paralelo
no app do passageiro, com `node cli.mjs capturar` **sem** `--telas` (que varre os dois apps) — sobrescreveu
`.saida/capturas/motorista/*` no meio do caminho. Confirmado ao tentar `Read` os PNGs minutos depois: só sobravam 3
arquivos de 16 (`M02-sem-rede-*`), prova de uma escrita concorrente em andamento. É a mesma classe de problema de
[[feedback_agente_concorrente_edicao_transiente]], mas no diretório de SAÍDA de uma ferramenta compartilhada, não no
código-fonte.

**Como confirmei que não era regressão minha:** reli o arquivo fonte (`grep` das strings exatas), depois rodei
`capturar` e, NA MESMA respiração (sem nenhum outro comando no meio), li o PNG cru de `.saida/capturas` com a
ferramenta `Read` — bateu com o código. Só então rodei `lado-a-lado` imediatamente em seguida e reli o composto —
bateu também. A janela de vulnerabilidade é o tempo entre `capturar` e o consumo do resultado; quanto menor essa
janela, menor o risco de outro processo pisar no meio.

**Mitigação para a próxima vez:**
1. Sempre gerar e consumir no mesmo fôlego: `capturar` → `sondas`/`lado-a-lado` em sequência imediata, sem outros
   comandos longos no meio (cada minuto de intervalo é uma janela para outro processo escrever por cima).
2. Se o resultado de `lado-a-lado`/`comparar` parecer "voltar no tempo" (mostrar uma versão anterior do código que
   você sabe que já editou), a 1ª hipótese é esta corrida, não a sua edição. Confirme lendo o PNG CRU de
   `.saida/capturas` (não o composto) logo depois de rodar `capturar` de novo, isolado.
3. Usar `--telas <ID>` sempre reduz o dano (filtra o próprio diretório do app), mas não elimina: se a OUTRA sessão
   rodar sem `--telas`, ela ainda varre `.saida/capturas/motorista` mesmo trabalhando no passageiro.
4. Não existe hoje (22/11/2026) uma opção de diretório de saída isolado por sessão na ferramenta — pedido de melhoria
   para quem mantém `tools/qualidade-tela/` (`lib/paths.mjs`), não algo que dá para contornar de fora.

**Correção à mitigação #3 (achado de 23/11/2026, onda 5 do motorista):** "`--telas <ID>` filtra o
próprio diretório do app" era otimista demais — ele filtra por quais IDs regrava, mas primeiro
APAGA a pasta `.saida/capturas/<app>/` INTEIRA (todas as telas já capturadas daquele app, não só as
pedidas desta vez). Rodar `capturar --telas M12b` sozinho, depois de já ter `M12`/`M13`/`M14`
capturados, apagou os quatro e deixou só `M12b`. A pasta do OUTRO app sobrevive. Prática: ao
acrescentar uma tela nova a um conjunto já provado, repetir `capturar` com a lista COMPLETA de IDs
do mesmo app (não incremental, um ID de cada vez) antes de ler os PNGs.

**Achado novo (27/11/2026, onda 4 do motorista, M06-M10): `resumo-sondas.json` TAMBÉM é compartilhado,
não só os PNGs.** Rodei `sondas --telas M06,M07,M08,M09,M10`, li o resumo na mesma respiração e vi só
o achado esperado (1 truncamento em M07@320). Minutos depois, sem rodar mais nada, reli o MESMO
arquivo (`.saida/sondas/resumo-sondas.json`) só para checar `semIndicadorDeFoco` — e o conteúdo era
de telas do PASSAGEIRO (P08/P08b/P09), de uma sessão concorrente rodando `sondas` em paralelo. O
arquivo de resumo é ÚNICO (não por app, ao contrário dos PNGs que ficam em `capturas/<app>/`) — ele
é sobrescrito por QUALQUER chamada a `sondas`, de qualquer app, de qualquer sessão. Mitigação: tratar
o resumo exatamente como os PNGs — ler os campos que importam IMEDIATAMENTE depois de rodar `sondas`,
nunca guardar "vou conferir esse número depois" para uma chamada posterior.

**SOLUÇÃO de verdade (27/11/2026, fatia D6): isolar a rodada por variável de ambiente — a ferramenta JÁ suporta.**
`QUALIDADE_TELA_SAIDA_DIR=<pasta no scratchpad>` (lido em `lib/paths.mjs`) manda capturas, sondas e `resumo-sondas.json`
para uma pasta só sua, e `QUALIDADE_TELA_PORTA_MOTORISTA=<porta livre>` (`lib/dev-server.mjs`; idem `_PASSAGEIRO`) evita
brigar pela porta 8202 com outra sessão. Os comandos também aceitam `--saida <pasta>`. Com isso as mitigações 1-3 acima
viram desnecessárias. Ex.: `QUALIDADE_TELA_PORTA_MOTORISTA=8293 QUALIDADE_TELA_SAIDA_DIR=C:/.../scratchpad/d6/saida node
cli.mjs sondas --telas M03,M04`. Atenção: o Metro da ferramenta sobe com `CI=1` (não observa arquivos) — editar código no
meio da rodada NÃO entra nela; rode de novo depois da última edição.

Relacionado: [[feedback_agente_concorrente_edicao_transiente]], [[project_f09_onda0_premium_componentes]],
[[project_m05_onda5_barra_abas_m12_m13_m14]], [[project_m06_m10_onda4_padrao_premium]].
