---
name: project-plano-m5
description: Decisões N10-N22 do plano M5 (núcleo da corrida, S4) de 01/12/2026 — invariantes no banco, fila Postgres, NOTIFY em vez de Redis, WS só de descida, posição em lote, fatias R0/H0/C0-C15
metadata:
  type: project
---
Plano em docs/plano-m5.md (01/12/2026). Decisões que tomei e não devo reabrir sem motivo novo:
- N10: zero atribuição dupla = índices únicos parciais (1 oferta pendente por corrida e por motorista, 1 corrida ativa por motorista e por passageiro) + dois UPDATE condicionais no aceite + gatilho do grafo. Código só escolhe.
- N11/N12: fila `jobs` no Postgres (SKIP LOCKED, despertar por NOTIFY); avisos entre processos por LISTEN/NOTIFY e presença em tabela UNLOGGED — **revisa o §13.2 do plano-sistema (Redis)**. Motivo: a API não tinha cliente Redis; NOTIFY é transacional. Gatilho para Redis: p95 NOTIFY→socket > 200 ms, > 1.000 motoristas online ou 2ª máquina. Pende ratificação do Atlas.
- N13: WebSocket só de descida; comandos REST com Idempotency-Key; posição sobe por HTTP em lote com fila local (trilha sem buraco por queda de rede; o critério mede o Android matando a captura). Reautenticação no socket sem reconectar, via getValidAccessToken (voo único).
- N15 categoria imutável no banco; N16 PIN em tabela própria, apagado no início; N17 ALLOW_UNBILLED_TRIPS (produção recusa corrida sem cobrança); N18 admin tira corrida de in_progress; N22 nenhum aviso do favorito ao passageiro.
- Contrato aditivo: current() nas portas de corrida e GET /v1/driver/offers/current (o app precisa reabrir e ressincronizar ofertas).
- Fatias: R0 prova do socket no proxy, H0 homologação (não existia), C0 contrato, C1/C2 migrações 0027-0029, C3 fila, C4 corrida, C5 despacho, C6 WS, C7 adaptadores http, C8 arnês da Íris, C9/C10 apps, C11-C15. Caminho crítico C1→C3→C4→C5→C8; C14 (campo) espera o F06.

**Why:** critérios do S4 são duros (zero dupla em 1.000, p95 < 2 s); só o banco garante invariante com dois processos e repetição.
**How to apply:** ao conferir C0 ou revisar o despacho, partir daqui. Ver [[project-contrato-corrida]] e [[project-sistema-real]]. Limite da Matrix da Mapbox (~60/min) é lembrança minha, NÃO conferida.

**Conferência do C0 (01/12/2026):** veredito AJUSTAR antes do merge, com 4 itens aditivos:
(1) `RealtimeConnection<TExtra extends { readonly type: string } = never>` emitindo `RealtimeServerEvent | TExtra` (o genérico solto exigia `as TEvent` sem garantia nenhuma);
(2) o mock do passageiro tem de devolver `409 active_trip_exists` (I4): o `current()` por ponteiro só bate com o servidor se o mock impedir duas corridas ativas;
(3) no-show: `PASSENGER_NO_SHOW_WAIT_SECONDS` no domínio, `arrivedAt` no `DriverTripSnapshot`, `400 fields.reason too_early` documentado e imposto no mock;
(4) `rate()` no `PassengerRidePort` (o C9 começa contra o mock e a P10 precisa dele).
Aceitei: `paymentMethodId: string` (a N17 é flag do servidor; o C4 recusa com 400 o que não for `'test'` e a store passa a usar `'test'`). Ficam para o C0b: porta admin de corrida (antes da parte admin do C4 e do C15), link compartilhado (C12), leitura das preferências (C11).
