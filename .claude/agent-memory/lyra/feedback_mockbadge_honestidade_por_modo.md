---
name: feedback_mockbadge_honestidade_por_modo
description: MockBadge/selo escrito como literal fixo no JSX sobrevive à chegada do adaptador http sem avisar — ele continua dizendo "simulado"/"demonstração" mesmo quando o dado passou a ser real. Checar toda vez que uma tela ganha modo mock/http.
metadata:
  type: feedback
---

Ao ligar o modo `http` de uma porta que antes só tinha mock (C9, corrida do passageiro), achei
`MockBadge`/selo **incondicional** em 3 lugares que mostravam dado agora potencialmente REAL:
`SearchingPanel` ("busca de motorista simulada"), `AssignedDriverPanel` ("corrida simulada") e o selo de
`confirmacao.tsx` (sempre "tarifa de teste" ou "corrida de demonstração", nunca nenhum dos dois). Nenhum
deles checava o modo do adaptador — foram escritos quando SÓ existia mock, e ninguém voltou a olhar
quando o `http` chegou.

**Por quê:** `MockBadge` existe para marcar dado FABRICADO, não para decorar a tela. Uma vez que a porta
aceita os dois modos, o badge tem que amarrar no MESMO sinal que decide a fonte do dado (`passengerRide.
mode === 'mock'`, `identity.mode === 'mock'`, etc.) — nunca ficar fixo no JSX. O padrão já usado no resto
do app (`codigo.tsx`, `redefinir-senha.tsx`: `identity.mode === 'mock' ? <MockBadge .../> : null`) não
tinha sido replicado nos componentes de corrida porque eles nasceram ANTES de existir um modo `http` pra
corrida.

**Como aplicar:** sempre que uma porta ganhar adaptador `http` ao lado do `mock` já existente (ou
qualquer vez que alguém pedir "troca por modo"), grep por `MockBadge`/"simulad"/"demonstração"/"exemplo"
nos arquivos que consomem aquela porta e confirme CADA UM está condicionado ao modo — não só aos campos
que os dados trazem (ex.: "sem `pickupEtaMinutes` ⇒ sem badge" não é suficiente: no mock
`pickupEtaMinutes` também pode estar `undefined` por um instante, e isso NÃO deveria esconder o badge).
Prefira amarrar ao modo explicitamente (`simulated` como prop, computado de `xxx.mode === 'mock'` na
tela) em vez de inferir pela ausência de um campo — só é seguro inferir pela ausência do campo quando
esse campo for ZERO possível de existir em mock (ex.: `InProgressPanel.tripProgressPercent`, que o mock
SEMPRE preenche e o http NUNCA preenche nesta fatia — aí sim os dois sinais colapsam no mesmo booleano).

**Pendência que achei mas não corrigi (fora do escopo da tarefa):** `apps/passenger/app/(app)/
historico.tsx` e `historico-detalhe.tsx` têm o MESMO badge incondicional ("histórico de exemplo",
"comprovante de exemplo") sobre dado que também vem de `passengerRide.port.history()` — mesma correção,
outro dia.

Ver [[project_c9_passageiro_mock_http]] para o contexto completo desta fatia.
