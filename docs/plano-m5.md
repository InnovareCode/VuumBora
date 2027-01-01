# Plano executável do M5 (núcleo da corrida, S4)

Nova, 01/12/2026. **Desenho, contratos e plano — nada aqui está implementado.**
Fontes: `docs/plano-sistema.md` §6, §8 (S4), §11, §13 e §14; `docs/plano-sistema-arquitetura.md` §5.2–§5.5, §5.12, §6 e
§10 (S4); `docs/plano-sistema-dados.md` §2; `docs/plano-mestre.md` (M5); `docs/contratos/conferencia-f08-nova.md` e
`conferencia-pp12-nova.md`; os tipos em `packages/api-client/src/{trip,passenger,driver}/types.ts` e
`packages/domain/src/{trip-lifecycle,pickup-code,ride-thresholds}.ts`; migrações até `0026`.

**Contexto assumido:** MVP de uma cidade (Natal); escala de construção de ~200 motoristas online no beta e ~1.000
corridas/dia no lançamento, ou seja, **algumas corridas por minuto no pico**, não milhares por segundo. Servidor único no
Easypanel (Traefik na frente; a Cloudflare serve o site e pode vir a ficar na frente de `api.`). Squad pequena. Sem
prazo (D-02 aberta). O M5 roda **sem dinheiro**: só em homologação, com tarifa de teste.

**O que já existe e este plano não reinventa:** identidade com renovação em voo único e `getValidAccessToken()` feito
para o WebSocket (`identity/session-manager.ts`); documentos e aprovação do motorista (M3); área, categorias, tarifa
versionada e cotação assinada de 5 min (M4, `fare_quotes`); máquina de estados e guarda de cancelamento por ator no
domínio (`trip-lifecycle.ts`); formato do PIN (`pickup-code.ts`); os contratos de corrida conferidos na F08/PP-12
(projeção por perfil, `seq` só de estado, ressincronização na porta, ordem 404 → 409 → 400 → 429).

**O que NÃO existe ainda (conferido no código):** tabela `trips`, ofertas, fila de trabalhos, processo trabalhador,
WebSocket, estado online persistido (`setAvailability` só aplica a regra, `driver-onboarding-service.ts:350`),
elegibilidade por categoria, idempotência no servidor, ambiente de homologação. **A API não tem cliente Redis** (o serviço
`vuumbora-redis` existe no Easypanel, mas nada fala com ele).

---

## 1. Decisões que este plano toma (dentro do que o dono já decidiu)

Numeração continua a do `plano-m3-m4.md`.

| # | Decisão | Por quê |
|---|---|---|
| N10 | **As invariantes de "zero atribuição dupla" moram no banco**, como índice único parcial e `UPDATE` condicional — não em código de aplicação, trava em memória nem Redis | É a única camada que vale com dois processos, reinício no meio e requisição repetida. Código de aplicação só escolhe; o banco recusa o impossível |
| N11 | **Fila de trabalhos no Postgres** (`jobs`, `FOR UPDATE SKIP LOCKED`), com despertar por `LISTEN/NOTIFY` e relógio local só como atalho. Um processo trabalhador separado, **mesmo código** (`apps/api/dist/worker.js`) | Já era o desenho (§3 do plano). Enfileirar na mesma transação que muda a corrida é o ponto inteiro; `NOTIFY` evita a espera de polling no caminho do p95 |
| N12 | **Avisos entre processos por `LISTEN/NOTIFY` do Postgres, não Redis, no M5.** Presença do motorista em tabela `UNLOGGED`. **Revisa o §13.2 do plano**, com motivo novo (ver §4.3) | O argumento do §13.2 era "o Redis já entra pelo pub/sub do WebSocket". O `NOTIFY` é **transacional** (só sai no `COMMIT`: o aviso nunca chega antes da verdade) e não acrescenta dependência nem modo de falha novo. Gatilho para trazer o Redis: §4.3 |
| N13 | **Tempo real: WebSocket só de descida** (servidor → app). Todo comando é REST com `Idempotency-Key`; **a posição sobe por HTTP em lote** (`POST /v1/driver/locations`), não pelo socket | Mantém "o WS só avisa; quem dá o estado é o REST". A posição em lote funciona igual em primeiro e segundo plano (tarefa de localização do Android roda sem a tela) e sobrevive a queda de rede sem buraco na trilha (§5) |
| N14 | **Despacho sequencial, uma oferta por vez, 15 s; busca máxima de 3 min** → `failed` com `failureReason: 'no_driver_found'`. Parâmetros em `dispatch_settings` por cidade (dado, não código) | §5.4 do anexo. Os números são padrão seguro; o dono ajusta sem deploy |
| N15 | **A categoria da corrida é imutável no banco** (gatilho recusa `UPDATE` de `category_slug`). Não existe rota de "trocar categoria": aceitar outra categoria é **pedido novo com cotação nova** | É o consentimento do §5.3, feito impossível de contornar — inclusive por um bug futuro |
| N16 | **PIN gerado no servidor no pedido** (`crypto.randomInt`, 4 algarismos), em tabela própria, **apagado** ao iniciar a corrida ou ao terminar. Tentativas por (corrida, motorista), teto 5 → `429` | D-12 decidida. Tabela própria tira o código de qualquer `SELECT` de corrida; vida curta torna cifrar dispensável (a Órion pode pedir `secret-box`, custo baixo) |
| N17 | **Corrida sem cobrança só onde `ALLOW_UNBILLED_TRIPS=true`** (homologação). Em produção, `POST /v1/trips` responde `503 trips_not_available` até o M6 | Sem isto, no dia em que a decisão 7 publicar a tarifa real, a produção passaria a aceitar corrida de graça. Mesmo padrão da N8 (`ALLOW_TEST_FARES`) |
| N18 | **Saída administrativa de `in_progress`**: `in_progress → cancelled` só para `admin`/`system` (muda `TRIP_TRANSITIONS` e `CANCELLABLE_FROM.admin/system`; passageiro e motorista continuam sem essa saída) | Lacuna que registrei na F08: uma corrida travada em andamento bloqueia o passageiro para sempre (`active_trip_exists`). A cobrança nesse caso é do M6 |
| N19 | **Revogada para a CHEGADA pelo dono em 01/01/2027:** "Cheguei ao embarque" só vale a até 100 m do ponto (`isAtPickup`). Para a conclusão segue valendo: **Chegada e conclusão longe do ponto não bloqueiam no M5**: a distância vai para `trip_events.metadata` e vira sinal de risco | GPS ruim em rua estreita trancaria a corrida; bloquear sem dado é chute. Dívida consciente (§10) |
| N20 | **Motorista que deixa 2 ofertas seguidas expirarem fica offline sozinho**, com aviso no app | Celular no bolso faz cada corrida perder 15 s por motorista ausente — custo direto no p95 de atribuição. Regra de produto: **confirmação do dono** pedida em §9, com padrão seguro |
| N21 | **Recusa e expiração gravam motivo e destino** desde o primeiro dia (seletividade por destino, 18/11); recusa de oferta de favorito **não conta** na taxa de aceitação | §5.4 e §6.3 já decididos |
| N22 | **Passageiro não recebe nenhum aviso sobre o favorito durante a busca** — nem "seu favorito não pôde atender" | Proposta da conferência F08: o aviso sai igual em todos os casos ou não sai. "Não sai" é o único que não vaza disponibilidade pelo tempo de resposta |

---

## 2. Máquina de estados

### 2.1 Corrida (servidor é a fonte; o app só projeta)

O grafo é o de `packages/domain/src/trip-lifecycle.ts`, com **uma** mudança (N18). Toda transição passa por **uma
função só** no servidor (`transitionTrip` do repositório de corrida), que na **mesma transação**:
`UPDATE trips ... WHERE id = $1 AND status = $esperado` (zero linhas → `409 invalid_transition`), incrementa
`trips.state_seq`, grava `trip_events` (de, para, ator, motivo, chave de idempotência, `metadata`) e emite
`NOTIFY trip_event`.

| De | Para | Quem | Guarda no servidor | Efeitos na mesma transação |
|---|---|---|---|---|
| — | `requested` | passageiro (`POST /v1/trips`) | cotação dele, não vencida, categoria ligada; nenhuma corrida ativa (índice único) | gera PIN; `state_seq = 1` |
| `requested` | `searching_driver` | sistema | imediato no M5 (sem Pix) | agenda `dispatch` e `search_timeout` |
| `searching_driver` | `driver_assigned` | motorista (aceite) | oferta dele, `pending`, não vencida **pelo relógio do banco**; corrida com `current_offer_id` = essa oferta | oferta → `accepted`; `driver_id`, `vehicle_id`, `assigned_at` |
| `driver_assigned` | `driver_en_route` | sistema | — | **mesma transação do aceite** (dois eventos, dois `seq`) |
| `driver_en_route` | `driver_arrived` | motorista atribuído | — (N19: distância só registrada) | `arrived_at` |
| `driver_arrived` | `in_progress` | motorista atribuído | PIN certo, ordem 400 → 404 → 409 → 429 → 400 (contrato R3) | apaga o PIN e as tentativas; `started_at` |
| `in_progress` | `completed` | motorista atribuído | — | `final_price_cents` = preço da cotação (D-06); `engaged_seconds` |
| `searching_driver` | `failed` | sistema (`search_timeout`) | ainda buscando | revoga oferta pendente; `failureReason: 'no_driver_found'` |
| `driver_assigned`, `driver_en_route` | `searching_driver` | motorista (cancelar) | é o atribuído | limpa `driver_id`; o motorista entra na exclusão desta corrida; **nova janela de busca de 3 min**; agenda `dispatch` |
| `requested`…`driver_arrived` | `cancelled` | passageiro, admin, sistema; motorista só em `driver_arrived` | `isTripCancellable(status, ator)` do domínio | revoga oferta pendente (`offer.revoked`, `cancelled`); apaga o PIN |
| `in_progress` | `cancelled` | **só admin/sistema** (N18) | papel `operacao` | trilha mantida; motivo obrigatório; o M6 decide a cobrança |

**Visibilidade (regra R1 da F08, vale para REST e WebSocket):** o passageiro sempre vê a própria corrida. O motorista vê
enquanto é o atribuído; **perde** a visibilidade na volta para `searching_driver`; **continua** vendo o terminal
(`cancelled`/`completed`) se era o atribuído quando ela terminou. Fora disso, `404`.

### 2.2 Oferta

```
pending ──aceite (1 linha)──► accepted
   │──recusa────────────────► declined   (idempotente; agenda dispatch imediato)
   │──job expire_offer──────► expired    (só se expires_at <= relógio do banco; agenda dispatch)
   └──corrida cancelada/failed► revoked  (offer.revoked com reason 'cancelled' ou 'expired')
```

Aceite de oferta `declined`/`expired`/`revoked` → `409 offer_expired`; de oferta `accepted` por outro caminho (repetição
sem a mesma chave) → `409 offer_taken`; oferta que não é dele → `404`. Ordem: 404 → 409.

---

## 3. Despacho

### 3.1 As invariantes que tornam a atribuição dupla impossível (N10)

| # | Invariante | Como o banco garante |
|---|---|---|
| I1 | Uma corrida tem **no máximo uma oferta pendente** | `UNIQUE (trip_id) WHERE status = 'pending'` em `trip_offers` |
| I2 | Um motorista tem **no máximo uma oferta pendente** (não segura duas corridas) | `UNIQUE (driver_id) WHERE status = 'pending'` |
| I3 | Um motorista tem **no máximo uma corrida ativa** | `UNIQUE (driver_id) WHERE status IN ('driver_assigned','driver_en_route','driver_arrived','in_progress')` em `trips` |
| I4 | Um passageiro tem **no máximo uma corrida não terminal** | `UNIQUE (passenger_id) WHERE status NOT IN ('completed','cancelled','failed')` → `409 active_trip_exists` |
| I5 | O aceite só vence se a oferta ainda é a vigente | `UPDATE trip_offers SET status='accepted' WHERE id=$o AND driver_id=$me AND status='pending' AND expires_at > clock_timestamp()` **e** `UPDATE trips ... WHERE id=$t AND status='searching_driver' AND current_offer_id=$o`, os dois na mesma transação, cada um exigindo 1 linha |
| I6 | Transição fora do grafo é recusada mesmo se um bug passar | gatilho `trips_transition_guard` compara `OLD.status → NEW.status` com o grafo (defesa em profundidade; a tabela do grafo é semeada pela migração e conferida contra o domínio num teste) |
| I7 | `trip_events` é só acréscimo | `REVOKE UPDATE, DELETE` no papel da API (padrão da 0012/0017) + gatilho |

Corrida concorrente de passageiro cancelando × motorista aceitando: as duas são `UPDATE` condicional na mesma linha de
`trips`; o Postgres serializa, uma vence, a outra recebe `409`. Dois despachos escolhendo o mesmo motorista para duas
corridas: o segundo `INSERT` da oferta bate em I2, o trabalhador desfaz até o `SAVEPOINT` e oferece ao próximo.

### 3.2 O ciclo do despacho (trabalho `dispatch`, por corrida)

1. **Fora de transação** (leitura): candidatos = motoristas com `driver_online_state.online`, posição em
   `driver_presence` com `fix_at` há menos de 30 s, sem oferta pendente, sem corrida ativa, **elegíveis à categoria da
   corrida** (§3.4), não suspensos, fora da lista de exclusão desta corrida (já recusou, deixou expirar ou devolveu).
   Caixa delimitadora + haversine em SQL (sem PostGIS, N7), raio inicial 3 km crescendo com o tempo de busca até o teto
   (padrão 10 km). Os 10 mais próximos.
2. **Tempo até o embarque:** uma chamada à Matrix da Mapbox para os 10, **teto de 800 ms**; estourou, falhou ou o
   orçamento por minuto acabou (`geo-budget.ts`) → estimativa por haversine × 1,4 a 25 km/h. A fila de candidatos
   ordenada fica guardada no trabalho por 20 s (a próxima oferta da mesma corrida não chama a Mapbox de novo).
3. Ordena por tempo até o embarque; empate → quem está há mais tempo sem corrida.
4. **Transação curta:** `SELECT ... FOR UPDATE` na corrida; se não está mais em `searching_driver` ou já tem oferta
   pendente, sai sem fazer nada (trabalho repetido é inofensivo). Senão insere a oferta (I1/I2), grava
   `current_offer_id`, agenda `expire_offer` para `expires_at`, `NOTIFY offer`.
5. Sem candidato: reagenda `dispatch` em 5 s. O trabalho `search_timeout` (agendado no pedido, refeito na volta para a
   busca) leva a `failed`.

Trabalhos têm `UNIQUE (kind, trip_id) WHERE pending`: nunca há dois `dispatch` da mesma corrida no ar.

### 3.3 Motorista favorito (janela exclusiva, custo ≤ uma janela)

- Só se o pedido trouxe `preferFavorite: true` e o passageiro tem favorito.
- No passo 1, o favorito passa pelo **mesmo filtro** e mais: `acceptsFavorite`, tempo até o embarque ≤ 10 min **e** ≤ 2 ×
  o do mais próximo. Não passou → custo zero, segue a fila normal.
- Passou → **a primeira oferta é dele** (`isFavorite: true`, mesma validade de 15 s). A fila normal **já é calculada no
  mesmo passo** e guardada (passo 2): recusa → próxima oferta sai em milissegundos; expirou → sai no instante do
  `expire_offer`. **Pior caso = 15 s + latência do despacho sem Mapbox.**
- O passageiro não recebe nada sobre isso (N22). `matched_via = 'favorite'` fica só no servidor.

### 3.4 Elegibilidade por categoria

| Categoria | Elegível | Fonte |
|---|---|---|
| `vuumbora` | motorista `approved` com veículo `active`; carro marcado Conforto **também** (recomendação do §5.3, a confirmar em §9) | `drivers`, `vehicles` |
| `conforto` | linha em `driver_category_eligibility` `active` para `conforto` (o admin marca o veículo; critério do dono em §9) | tabela nova |
| `motorista_mulher` | linha `active` para `motorista_mulher` (D-08: categoria **desligada** em produção; ligada só no banco de teste) | tabela nova |
| `pet` | preferência `accepts_pets` do motorista (D-09: desligada) | `driver_preferences` |
| `entrega` | fora do M5 (desligada até parecer jurídico) | — |

O filtro é parâmetro obrigatório da consulta de candidatos — não existe assinatura da função sem categoria.

---

## 4. Tempo real

### 4.1 Transporte até o app: opções

| | A. **WebSocket** | B. SSE (`text/event-stream`) | C. Polling (curto ou longo) |
|---|---|---|---|
| React Native | **Nativo** (`WebSocket` global, Android e iOS) | Não existe `EventSource` no RN: biblioteca de terceiros sobre XHR com streaming, instável no OkHttp do Android | `fetch` puro |
| Atrás do Traefik (Easypanel) | Suportado sem configuração (upgrade HTTP/1.1) | Suportado; não pode haver buffer de resposta | Trivial |
| Atrás da Cloudflare (se `api.` passar a ser proxiada) | Suportado; corta conexão ociosa (~100 s, conferir) → precisa de batimento | Idem, e há relatos de buffer em alguns planos | Trivial |
| Latência da oferta | Push imediato | Push imediato | Curto: metade do intervalo (1 s de intervalo = 200 req/s com 200 motoristas, bateria e dados). Longo: ok, mas reconexão a cada resposta |
| Autenticação | Primeiro quadro (token fora da URL, que vai para log) | Só cabeçalho via biblioteca; renovar token = reabrir | Bearer normal, renovação já pronta |
| Complexidade no servidor | Plugin `@fastify/websocket`; estado de conexão em memória | Resposta longa, sem plugin | Nenhuma |

**Recomendação: A, WebSocket — só de descida (N13).** É o único com push nativo nos dois sistemas sem biblioteca frágil;
o custo (estado de conexão, batimento, reautenticação) é pequeno e todo concentrado num módulo. Polling fica como
**degradação**: se o socket não conecta por 3 tentativas, a porta passa a consultar `status()`/`offers/current` a cada
3 s até o socket voltar — a tela não percebe. A fatia R0 prova o socket atrás do proxy real **antes** de qualquer
código de corrida depender dele.

### 4.2 Protocolo (`GET /v1/realtime`, upgrade)

| Direção | Quadro | Conteúdo / regra |
|---|---|---|
| app → servidor | `auth` | `{ token }`. Primeiro quadro, em até 5 s, senão fecha `4408`. Mesma verificação do `requireAccount` (JWT + sessão viva). Repetido antes de o token vencer (o app pede `getValidAccessToken(120)`) — **reautentica sem reconectar** |
| servidor → app | `auth.ok` | `{ accountType, tokenExpiresAt, serverTime }` — `serverTime` dá ao app o desvio de relógio para o contador da oferta |
| app → servidor | `subscribe` / `unsubscribe` | `{ tripId }`. Corrida não visível (§2.1): **não entrega nada** e não diz por quê |
| servidor → app | `trip.status` | `{ tripId, seq, status, sentAt }` |
| servidor → app | `trip.location` | `{ tripId, seq (do estado vigente), point, heading?, at, sentAt }` — no máximo 1 a cada 2 s por corrida |
| servidor → motorista | `offer.created` / `offer.revoked` | `{ offer: RideOffer }` / `{ offerId, reason }` (só bairro; nunca o PIN) |
| servidor → motorista | `driver.availability` | `{ online: false, reason: 'missed_offers' \| 'document_expired' \| 'suspended' }` |
| servidor → app | `resync` | "consulte o REST": enviado quando o servidor perdeu avisos (ouvinte do `LISTEN` caiu e voltou, reinício) |
| ambos | `ping` / `pong` | servidor a cada 20 s; app sem nenhum quadro por 45 s considera morto e reconecta |

Fechamentos: `4401` token inválido/vencido ou sessão revogada (o app renova **pelo voo único** e reconecta; refresh
recusado = logout); `4408` sem `auth`; `4409` substituído por conexão mais nova da mesma conta; `4429` quadros demais
(> 10/s); `1012` reinício do servidor. Sessão revogada (`logout-all`, exclusão, suspensão) emite `NOTIFY account_revoked`
e fecha os sockets da conta na hora; além disso, a sessão é reconferida a cada 60 s.

**A porta ressincroniza, não a tela (B5/R8, já contratado):** ao assinar, ao reconectar, ao receber `resync` e ao ver
buraco de `seq`, o adaptador chama o REST e entrega um `status` antes de voltar a repassar o canal; descarta `seq`
repetido ou menor. Para ofertas, ao reconectar o adaptador chama `GET /v1/driver/offers/current`.

**Reconexão:** espera 0,5 → 1 → 2 → 4 → 8 s (teto 8 s, com sorteio de ±20%), **e** reconexão imediata quando o sistema
avisa que a rede voltou (`NetInfo`) ou o app volta ao primeiro plano. Os comandos que estavam no ar repetem com a
**mesma** `Idempotency-Key` (gravada antes do envio).

### 4.3 Avisos entre processos: opções

| | **P. Postgres `LISTEN/NOTIFY` + presença `UNLOGGED`** (recomendada) | R. Redis (pub/sub + GEO), como o §13.2 |
|---|---|---|
| Garantia | Aviso só sai no `COMMIT` — nunca anuncia estado que voltou atrás | Publicar depois do `COMMIT` pode perder aviso num crash entre os dois (a ressincronização cobre) |
| Peças novas | Nenhuma: uma conexão dedicada ao `LISTEN` | Cliente Redis, reconexão, monitoramento, backup não se aplica mas a queda sim |
| Capacidade | Folgada para o M5 (~50 posições/s com 200 motoristas; carga útil ≤ 8 kB) | Muito maior |
| Motorista mais próximo | SQL com caixa + haversine sobre ≤ centenas de linhas (`UNLOGGED`: sem WAL; some num crash e volta no próximo envio, ≤ 10 s) | `GEOSEARCH` |
| Limite | Uma máquina, poucos milhares de avisos/s | — |

**Recomendação: P.** O Redis volta à mesa quando **qualquer** um acontecer: atraso p95 do `NOTIFY` ao socket > 200 ms
medido; > 1.000 motoristas online; segunda máquina de API. A troca fica barata porque o envio e a escuta de avisos
passam por uma porta (`EventBus`) com um adaptador só.

---

## 5. Posição do motorista

- **Captura:** tarefa de localização do Expo (`expo-location` + `expo-task-manager`) com **serviço em primeiro plano**
  no Android (notificação fixa "Você está online"), intervalo de 5 s com corrida, 10 s online sem corrida.
- **Fila local persistente:** cada leitura (`at` = instante do GPS, `mocked`) entra numa fila no aparelho; o envio sai a
  cada 5 s em lote (`POST /v1/driver/locations`, até 60 pontos). Sem rede, a fila cresce e sai inteira quando a rede
  volta — **a trilha não ganha buraco por queda de rede**, só por o Android matar a captura (que é o risco R1 de
  verdade, e é isso que o critério mede).
- **Servidor:** atualiza `driver_presence` com o ponto mais recente; durante `driver_en_route`…`in_progress` grava na
  trilha (`trip_location_points`) **um ponto a cada ≥ 10 s** pelo `at`; recusa ponto com `at` mais de 30 s no futuro ou
  mais de 10 min no passado; deduplica por (motorista, `at`). Limite de taxa **por conta, não por IP** (CGNAT, lição da
  Órion). Emite `trip.location` ao passageiro com teto de 1 a cada 2 s.
- **Privacidade:** o passageiro vê a posição só de `driver_assigned` a `in_progress`. O motorista nunca recebe posição do
  passageiro. Retenção da trilha: 90 dias (`plano-sistema-dados.md`).

---

## 6. PIN de embarque (D-12, no servidor)

- Gerado no pedido (N16), estável até o fim, mesmo se outro motorista assumir.
- Vai **só** em `PassengerTripSnapshot.pickupCode`, nas fases de `isPickupCodeVisible`. Nunca em evento de WebSocket,
  `RideOffer`, `DriverTripSnapshot`, histórico, log ou `trip_events` (o evento grava `pickup_code_verified: true`).
- `start`: comparação em tempo constante; ordem 400 (formato) → 404 (não atribuído) → 409 (fora de `driver_arrived`) →
  429 (5 erros desta corrida por este motorista) → 400 (errado, conta tentativa). Travado em 429, a saída é cancelar
  (motorista em `driver_arrived` pode) ou o passageiro cancelar.

## 7. Cancelamento e falha

- Destino e permissão decididos **só** por `cancelTrip(status, ator)` do domínio (mais N18 para admin).
- Motorista em `driver_assigned`/`driver_en_route` → volta para a busca; passageiro vê `searching_driver` sem o
  `driver`; o motorista entra na exclusão da corrida.
- `passenger_no_show` só é aceito depois de `PASSENGER_NO_SHOW_WAIT_SECONDS` (5 min) em `driver_arrived` — antes disso,
  `400 validation` (`fields.reason: 'too_early'`).
- **Sem taxa no M5** (decisão 15 é M6): `cancellationFee` nunca vem.
- `failed` (`no_driver_found`): a tela oferece **cotar outra categoria** — pedido novo, que é o consentimento (N15).

## 8. Emergência: o 190

- **Discar vem primeiro e não depende da rede:** o botão chama `tel:190` pelo discador **antes** de qualquer chamada à
  API (PP-11). Vale nos dois apps, em qualquer fase com motorista atribuído, e fora de corrida também.
- **Em paralelo, sem esperar:** `POST /v1/trips/:id/sos` (passageiro) ou `POST /v1/driver/trips/:id/sos` (motorista
  atribuído) com `{ point? }` → grava `trip_safety_alerts`, avisa a operação (quadro `ops.sos` no painel e e-mail para o
  endereço configurado, D-15: 7h–22h). Falhou o envio, a porta guarda e repete. Fora do horário a operação não promete
  nada; o 190 é a resposta.
- Resposta `{ alertId }`; repetir com a mesma `Idempotency-Key` não duplica.

---

## 9. Contratos de API novos ou alterados (o detalhe de tipos é da fatia C0)

Tudo **aditivo** sobre `packages/api-client` da F08/PP-12; o adaptador `http` transforma `reason` fora das uniões em
`unknown` (R8). `Idempotency-Key` obrigatória em todo `POST` de corrida.

| Rota | Porta | Novidade |
|---|---|---|
| `POST /v1/trips` | `PassengerRidePort.request` | `preferFavorite?`; `paymentMethodId` aceita só `'test'` no M5; `503 trips_not_available` fora da homologação (N17) |
| `GET /v1/trips/:id` · **`GET /v1/trips/current`** | `status` · **`current()`** (novo) | `current()` devolve a corrida não terminal ou `null` — o app reabre no ponto certo depois de fechado. Snapshot ganha `failureReason?: 'no_driver_found'` |
| `POST /v1/trips/:id/cancel` · `GET /v1/trips?cursor` | `cancel` · `history` | sem mudança |
| **`GET /v1/driver/offers/current`** | `DriverOfferPort.current()` (novo) | oferta pendente dele ou `null` (ressincronização das ofertas) |
| `GET /v1/driver/offers/:id` (0064) | interno de `subscribeOffers` | como a oferta terminou: `taken`, `cancelled`, `expired`… |
| `POST /v1/driver/offers/:id/accept` · `/decline` | `accept` · `decline` | outro aceitou antes → `409 offer_taken`; oferta revogada → `409 offer_expired` |
| `GET /v1/driver/trips/:id` · **`/current`** · `/arrived` · `/start` · `/complete` · `/cancel` · `GET /v1/driver/trips?cursor` | `DriverTripPort` | `current()` novo; `cancel` com `passenger_no_show` cedo → `400` |
| `PUT /v1/driver/availability` | `setAvailability` | passa a **persistir** o estado; `point` obrigatório ao ligar; desligar com oferta pendente a recusa |
| `POST /v1/driver/locations` | `DriverLocationPort.sendLocations` | até 60 pontos; `429` por conta |
| `PUT /v1/driver/preferences` | `DriverPreferencesPort` (nova) | `{ acceptsPets, acceptsFavorite }` |
| `POST /v1/trips/:id/rating` | `PassengerRidePort.rate` (novo) | `{ stars 1..5, favorite? }`; só `completed`, uma vez, até 7 dias |
| `GET/PUT/DELETE /v1/favorite-driver` | `FavoriteDriverPort` (nova) | `PUT { driverId }` exige corrida concluída com ele; resposta **nunca** traz disponibilidade |
| `POST /v1/trips/:id/sos` · `POST /v1/driver/trips/:id/sos` | `SafetyPort` (nova, nos dois) | §8 |
| `POST /v1/trips/:id/share` · `GET /v1/share/:token` | `share` | link até o fim da corrida; primeiro nome, foto, placa, posição (C12) |
| `GET /v1/admin/trips?status=active` · `GET /v1/admin/trips/:id` · `POST /v1/admin/trips/:id/cancel` [operacao] | admin | linha do tempo de `trip_events`; N18; toda escrita no `audit_log` |
| `PUT /v1/admin/drivers/:id/categories` [operacao] | admin | concede/revoga `conforto`/`motorista_mulher` com motivo, auditado |
| `GET /v1/realtime` | `RealtimeConnection` (nova, uma por app) | §4.2 |

## 10. Dados (para o Cronos)

| Migração | Conteúdo | Invariantes no banco |
|---|---|---|
| **0027 corrida** | `trips` (colunas do `plano-sistema-dados.md` + `state_seq`, `current_offer_id`, `search_started_at`, `prefer_favorite`, `matched_via`, `failure_reason`, `engaged_seconds`, `billing_mode`), `trip_events`, `trip_offers` (+`is_favorite`, `decline_reason`, `responded_at`), `trip_dispatch_exclusions`, `trip_pickup_codes`, `trip_pickup_attempts`, `idempotency_keys` (conta, chave, rota, hash do corpo, resposta; purga em 24 h), `jobs`, `dispatch_settings` (semente Natal: 15 s, 180 s, 3 km, 10 km) | I1–I7; `category_slug` imutável (N15); `fare_quote_id` único (uma cotação, um pedido); PIN some fora das fases visíveis (gatilho) |
| **0028 presença e elegibilidade** | `driver_online_state` (registrada), `driver_presence` (**`UNLOGGED`**), `trip_location_points`, `driver_category_eligibility`, `driver_preferences` | ponto dentro de faixas válidas; elegibilidade só para motorista `approved`; purga da trilha em 90 dias |
| **0029 segurança e relação** | `passenger_favorite_drivers`, `trip_ratings`, `trip_safety_alerts`, `trip_share_links` | favorito exige corrida `completed` do par (gatilho); apagar conta de qualquer lado apaga a linha |

Papel da API (0017) recebe só o mínimo em cada tabela nova; `trip_events` e `trip_safety_alerts` sem `UPDATE/DELETE`.

---

## 11. Os critérios de aceite: como cada um é alcançado e como é medido

| Critério | Como o desenho alcança | Como se mede (quem, onde, qual número) |
|---|---|---|
| **Zero atribuição dupla em 1.000 pedidos** (50 motoristas, 20 simultâneos) | I1–I7 no banco (§3.1); aceite com dois `UPDATE` condicionais; trabalho repetido é inofensivo | **Íris**, arnês C8 em homologação: 50 robôs motoristas, 20 passageiros em paralelo até 1.000 pedidos, com robôs **adversários** (aceite duplo do mesmo motorista em duas conexões, aceite depois do vencimento, aceite de oferta alheia, cancelamento do passageiro no mesmo instante do aceite). Depois, consultas de auditoria: (A1) toda resposta `200` de aceite casa com exatamente um evento `→ driver_assigned` daquele motorista; (A2) entre dois `driver_assigned` da mesma corrida sempre há uma devolução do motorista; (A3) nenhum motorista com intervalos de corrida ativa sobrepostos; (A4) nenhuma corrida com duas ofertas `accepted` na mesma rodada. **Meta: 0 em A1–A4.** **Prova por mutação:** sem o índice I2/I3 ou sem a guarda de `status` no `UPDATE`, o arnês **tem de** achar dupla — senão o arnês não prova nada. Versão de 200 pedidos roda no CI contra Postgres real |
| **Oferta em p95 < 2 s** | `dispatch` enfileirado na transação do pedido; trabalhador acorda por `NOTIFY` (sem polling no caminho); Matrix com teto de 800 ms e alternativa; aviso ao socket por `NOTIFY` | Arnês: `t0` = robô passageiro envia `POST /v1/trips`; `t1` = robô motorista recebe `offer.created` dessa corrida; mesmo relógio (mesmo processo). Relata p50/p95/p99 sobre 1.000, **robôs fora do servidor** (rede de verdade). Também a 2ª oferta depois de recusa. Orçamento: pedido ~50 ms + despertar ~10 ms + candidatos ~20 ms + Matrix ≤ 800 ms + oferta ~20 ms + socket ~10 ms + rede ~2 × 100 ms ≈ 1,1 s no pior caso com Matrix lenta. Uma rodada com Matrix real (orçamento de requisições protegido) e a de 1.000 com a fonte de tempo marcada no relatório (% de alternativa) |
| **Queda de rede de 30 s se recupera sozinha** | Ressincronização na porta (§4.2); batimento 20/45 s; reconexão com teto 8 s e imediata na volta da rede; comandos repetidos com a mesma chave | (1) **Teste do adaptador** (C7) com servidor falso: socket cai 30 s, duas transições acontecem nesse meio; o 1º evento depois de voltar é `status` com o `seq` atual, sem `seq` repetido. (2) **Íris, navegador:** app do passageiro (build web) contra homologação, Playwright com `setOffline(true)` por 30 s enquanto o robô motorista chega e inicia; **a tela mostra "em andamento" em ≤ 10 s depois da volta, sem toque.** (3) Android em modo avião 30 s no teste de campo |
| **Favorito que recusa custa ≤ uma janela** | §3.3: fila normal calculada junto com a janela; recusa dispara a próxima oferta na hora; nada vai ao passageiro (N22) | Arnês, cenário F em pares (mesma geometria): favorito recusa / deixa vencer × sem favorito. Diferença de tempo até a atribuição **≤ 15 s + 1 s** (o 1 s é a tolerância do despacho, declarada). **Teste de contrato:** as cargas REST e WS recebidas pelo passageiro com favorito offline, recusando e aceitando são idênticas campo a campo (fora horários e dados do motorista atribuído) |
| **Motorista mulher sem elegível não vai para outro** | Filtro obrigatório por categoria (§3.4); categoria imutável no banco (N15); `failed` + pedido novo | Arnês, cenário W: categoria ligada **só no banco de teste**, 0 elegíveis e 50 outros online → **0 ofertas** para não elegíveis (SQL), corrida termina `failed` em 3 min. Teste do gatilho: `UPDATE category_slug` recusado |
| **Posição sem buraco > 30 s (10 corridas em Natal)** | Serviço em primeiro plano + fila local + lote (§5) | SQL na trilha de cada corrida: maior intervalo entre `at` consecutivos de `driver_en_route` a `completed` **≤ 30 s**, nas 10 corridas, **dois Android** (um de fabricante com economia de bateria agressiva). Relatado à parte, sem ser critério: o maior intervalo de **chegada** ao servidor (mostra a rede, não o Android). iPhone migra para o M8i (decisão de 22/11) |

---

## 12. Fatias em ordem

Tamanho: **P** dias · **M** 1–2 semanas · **G** 2–4 semanas. Portões como no `plano-mestre.md` §4 (branch `fatia/<id>`,
PR, Íris, Órion onde marcado, só então a main).

| Fatia | Quem (zona) | Entrega | Aceite objetivo | Depende de | Tam. |
|---|---|---|---|---|---|
| **R0** Prova do socket | Vulcano + Vega (rota descartável) | Eco WebSocket atrás do Traefik real (e da Cloudflare, se `api.` for proxiada): mede corte de ociosidade, confirma upgrade, confirma IP real | Conexão viva 30 min com batimento de 20 s; sem batimento, o tempo de corte medido e anotado | — | P |
| **H0** Homologação | Vulcano | Pilha de homologação no mesmo servidor (D-14): banco próprio, API, **serviço trabalhador**, `ALLOW_TEST_FARES` e `ALLOW_UNBILLED_TRIPS` verdadeiros, domínio próprio com HTTPS | `/healthz` informa os dois sinalizadores; produção continua recusando tarifa de teste (teste existente) | — | M |
| **C0** Contrato | Vega B (`packages/api-client/**`, `packages/domain/**`) | §9 em tipos; N18 no domínio; `current()` nas portas; portas novas (preferências, favorito, segurança, conexão de tempo real); **mocks atualizados** | Apps compilam; mocks cobrem caminho feliz e cada erro de §9; **Nova confere** antes do merge | este plano | M |
| **C1** Migração 0027 | Cronos (`apps/api/migrations/0027_*`) | §10 linha 1 | Sobe em banco limpo e numa cópia com dados; teste de banco para **cada** invariante I1–I7 e N15 (inserção que viola é recusada) | este plano (corre junto com C0) | M |
| **C2** Migrações 0028/0029 | Cronos | §10 linhas 2 e 3 | Idem; `UNLOGGED` conferida; gatilho do favorito testado | C1 | P |
| **C3** Fila e trabalhador | Vega A (`apps/api/src/jobs/**`, `worker.ts`) | Executor `SKIP LOCKED`, despertar por `NOTIFY`, reentrega com tentativas, desligamento ordenado; `EventBus` com adaptador Postgres | Trabalho atrasado roda após reinício; dois trabalhadores nunca executam o mesmo trabalho (teste com 2 processos) | C1 | M |
| **C4** Corrida no servidor | Vega A (`apps/api/src/trips/**`) | Pedido, consulta, `current`, cancelamento, chegada/início com PIN/conclusão, histórico dos dois lados, idempotência, N17, N18 e rotas de admin de corrida | Teste por linha da tabela §2.1 e por erro de §9; matriz ator × estado de visibilidade; **Órion** | C0, C1, C3 | G |
| **C5** Despacho | Vega A (`apps/api/src/dispatch/**`) | §3 inteiro: disponibilidade persistida, posição, candidatos, Matrix com teto e alternativa, ofertas, expiração, `search_timeout`, favorito, elegibilidade, N20, N21 | Teste com relógio controlado: sequência, exclusão, favorito, categoria W; **Órion** (projeção da oferta) | C2, C4 | G |
| **C6** WebSocket | Vega C (`apps/api/src/realtime/**`) — em paralelo ao C5 se o Atlas separar as zonas e só o C4 mexer em `app.ts` | §4.2: autenticação por quadro e reautenticação, assinatura com visibilidade, `NOTIFY` → sockets, posição limitada, `resync`, revogação, limites | Teste por quadro e por fechamento; socket de motorista que devolveu a corrida para de receber; **Órion** | C4 (eventos), R0 | M |
| **C7** Adaptadores `http` | Vega B (`packages/api-client/**`) | `createRealtimeConnection` (um socket por app, sobre `getValidAccessToken`), adaptadores de corrida do passageiro e do motorista, enviador de posição com fila persistente, degradação para polling | **A mesma suíte de conformidade roda contra o mock e contra a API local**; teste de queda de 30 s (§11); 401 no socket usa o voo único (nunca chama `/refresh` sozinho) | C0; C6 para a integração | G |
| **C8** Arnês de carga e aceite | **Íris** (`tools/carga-m5/**`) + semente de homologação (Cronos, script que **recusa rodar fora de homologação**) | Robôs e cenários de §11 (base, adversário, F, W, queda); relatório `docs/veredito-iris-m5-carga.md` | Os quatro critérios automáticos com número; prova por mutação do arnês | C5, C6, H0 | M |
| **C9** App do passageiro | Lyra A (`apps/passenger/**`) | Troca `mock` → `http` em `passengerRideClient.ts` por modo; P07–P10 com estados reais; reabrir pela `current()`; `failed` com "cotar outra categoria"; aviso de conexão; 190 discando primeiro; avaliação e favorito na P10 | Portão de tela; fluxo inteiro contra o mock **já** (pode começar após C0) e depois contra homologação | C0; C7 para a troca | M |
| **C10** App do motorista | Lyra B (`apps/driver/**`) | `driverRideClient.ts` → `http`; liga/desliga; M06 oferta com contador pelo `expiresAt` do servidor corrigido pelo desvio; serviço em primeiro plano e fila de posição; notificação local de oferta com o app em segundo plano; PIN com tratamento do `429`; navegação por link (decisão 10); 190 | Portão de tela; contador nunca passa do `expiresAt` do servidor (teste com desvio de ±30 s) | C0; C7; **F06** para o primeiro plano real | G |
| **C11** Favorito e avaliação | Vega A → Lyra A/B | Rotas de favorito, avaliação e preferências; tela de preferência do motorista; **preferência do PASSAGEIRO guardada na conta — "tentar meu favorito primeiro" (decisão M5-6, 01/12)** | Favorito sem corrida concluída → recusado; resposta sem disponibilidade (teste de contrato) | C5, C2 | M |
| **C12** SOS e compartilhar | Vega A → Lyra A/B | §8; link de viagem compartilhada (página pública mínima) | 190 abre sem rede (teste da porta de discagem); alerta chega ao painel; link expira no fim; **Órion** no link público | C4, C6 | M |
| **C13** Push remoto | Vulcano (credencial FCM no EAS) + Vega + Lyra | Push de oferta e de mudança de fase quando o app está fechado | Push chega com o app morto em Android real | **Dono** (Firebase), F06 | M |
| **C14** Teste de campo | Íris + dono (dois Android, Natal) | 10 corridas completas em homologação | Critério de posição (§11) + queda de 30 s em aparelho + relatório com fotos | C9, C10, H0, **F06** | M |
| **C15** Operação ao vivo no painel | Lyra C (`apps/admin/**`) | Lista/mapa de corridas ativas, linha do tempo de `trip_events`, cancelar `in_progress` (N18), conceder categoria, alertas SOS | Tela some para quem não tem `operacao`; ação no `audit_log` | C4, C6 | M |

### 12.1 Ordem e paralelismo

```
Onda 1 (já):  R0 ─┐   H0 ───────────────────────────────┐
              C0 ─┼─► C9/C10 contra o mock (Lyra A/B)     │
              C1 ─┴─► C2                                  │
Onda 2:       C3 ─► C4 ─┬─► C5 ──┐                        │
                        └─► C6 ──┼─► C8 (Íris, homologação) ◄┘
              C7 (Vega B, em paralelo desde o C0, integra no C6)
Onda 3:       C11, C12, C15 ─── C9/C10 trocam para http ─── C13 ─── C14 (campo, espera F06)
```

**Caminho crítico:** C1 → C3 → C4 → C5 → C8. A Vega volta a ser o gargalo (zona `apps/api/src`); por isso três
instâncias por zona (A servidor de corrida/despacho, B `packages/api-client`, C tempo real), com `app.ts` tocado só
pelo C4. **Órion revisa C4+C5+C6 num lote só** (identidade, visibilidade, PIN, socket) e C12 à parte; C7 entra no lote
se o tempo permitir (manuseio de token). O fechamento do M5 sem o campo é possível: C8 prova quatro dos seis critérios;
**C14 é o que fecha o marco** e espera o F06.

---

## 13. O que só o dono destrava

| # | O quê | Trava | Padrão seguro enquanto não responde |
|---|---|---|---|
| 1 | **F06** — conta Expo e primeiro build Android (já pedido) | C14 (campo), prova do serviço em primeiro plano no C10 | Tudo o mais anda; o marco não fecha |
| 2 | **Logística do campo:** dois Android (um Xiaomi/Samsung com economia agressiva), uma pessoa dirigindo como motorista de teste e outra como passageira, ~1 dia em Natal | C14 | — |
| ~~3~~ | **DECIDIDO 01/12: cria depois.** A C13 nasce com a porta de push pronta para o FCM; o dono liga quando criar o projeto. **O M5 fecha sem push remoto** (vira item do M7) — a oferta só chega com o motorista online e o app vivo | C13 | — |
| ~~4~~ | **DECIDIDO 01/12: WhatsApp e e-mail juntos**, mais o registro no painel. **Conferir antes de implementar:** WhatsApp automático exige a Cloud API da Meta (verificação da empresa, modelo aprovado, custo por mensagem) — não é o `wa.me` que o app já usa; a pessoa de Natal aceita receber alerta nesse número?; qual e-mail recebe. E-mail e painel funcionam no primeiro dia | C12 | — |
| 5 | **N20:** motorista que deixa 2 ofertas vencerem fica offline sozinho? | C5 | Ligado, com aviso no app |
| 6 | **Conforto:** carro Conforto também recebe VuumBora? E o critério do veículo Conforto | C5 | Sim recebe; Conforto só com marcação manual do admin |
| 7 | **Compartilhar viagem** entra no M5 ou vai para o M7? | C12 | Entra, por último (é critério do S4 nos entregáveis, não no aceite) |
| 8 | Parâmetros: oferta 15 s, busca 3 min, raio 3→10 km | nada | Os padrões; mudam sem deploy |

**Para o Atlas (técnicas, não do dono):** ratificar N12 (revisão do §13.2 do plano), N18 (saída admin de
`in_progress`) e N19 (distância não bloqueia).

## 14. Riscos

| Risco | Prob./Impacto | Mitigação |
|---|---|---|
| Android mata a captura (R1) | Alta / Alto | Serviço em primeiro plano + fila local; aparelho de economia agressiva no campo; **hipótese a provar no F06:** o serviço iniciado em primeiro plano dispensa a permissão de localização em segundo plano (o que simplifica a revisão do Google Play) — se não, a permissão entra e vira item do S7 |
| Limite de requisições da Matrix (de memória ~60/min — **conferir na documentação da Mapbox**) | Média / Médio | 1 chamada por rodada de despacho, cache de 20 s, teto de 800 ms, alternativa por haversine, % de alternativa no relatório |
| Ouvinte do `LISTEN` cai e avisos se perdem | Média / Médio | Reconexão do ouvinte + `resync` a todos os sockets; a verdade está no REST |
| Proxy corta socket ocioso | Média / Médio | Batimento de 20 s; R0 mede o corte real antes de tudo |
| Desvio do relógio do celular no contador da oferta | Alta / Baixo | `serverTime` no `auth.ok`; o servidor decide pelo relógio do banco |
| Token vence com o socket aberto | Certa / Baixo | Reautenticação no lugar, pelo voo único; `4401` como rede de segurança |
| Vega como gargalo | Alta / Médio | Três instâncias por zona; C9/C10 adiantados no mock |
| Carga em homologação no servidor da produção | Baixa / Médio | Carga é pequena (~15 req/s); rodar fora do horário de pico do site; limites de CPU no serviço de homologação |
| Tarifa de teste só em homologação | Certa / Baixo | O campo roda contra homologação (N17); nada de corrida real até o M6 |

## 15. Dívidas conscientes

Sem PostGIS (N7); sem Redis (N12, gatilho escrito); distância de chegada/conclusão sem bloquear (N19); sem taxa de
cancelamento (decisão 15); PIN em texto com vida curta (N16); motorista não bloqueia um passageiro específico (lacuna do
§6.3, pós-MVP); push remoto pode ficar para o M7 (§13, item 3); iPhone fica no M8i.
