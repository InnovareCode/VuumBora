---
name: project-contrato-corrida
description: Decisões de contrato da corrida tomadas na conferência da F08 (22/11/2026) — seq só de estado, porta ressincroniza, cancelamento por ator, projeção por perfil, cotação por categoria
metadata:
  type: project
---
Conferência da F08 (commit 292c230) deu AJUSTES; relatório em docs/contratos/conferencia-f08-nova.md. Decisões que tomei e que valem para S3/S4/S5:

- **`seq` conta só mudança de estado** (= trip_events) e vem no snapshot REST; posição carrega o seq vigente + `at`, sem incrementar. Refina a letra do anexo §5.5/§6.4 ("toda mensagem tem seq").
- **Quem ressincroniza é a porta** (assina/reconecta/buraco → REST → evento de estado), não cada tela. Torna o critério "rede cai 30 s" do S4 propriedade do adaptador.
- **Cancelamento decide por ator, inclusive "quem pode"**: motorista não cancela em requested/searching_driver (não tem posse). Guarda `isTripCancellable(status, actor)`.
- **Projeção por perfil** (PassengerTripSnapshot × DriverTripSnapshot): PIN de embarque (D-12) não pode chegar ao motorista.
- **Cotação por categoria** (um quoteId por item, como `fare_quotes`); categoria desligada não volta na cotação; `availability:'none'` aceita o pedido; trocar categoria = pedido novo (é o consentimento do §5.3, sem rota de "mudar categoria").
- **Portas de corrida não recebem accessToken**: o adaptador http é construído com a sessão.
- Lacuna minha no anexo §5.2: `in_progress` sem saída além de completed → corrida travada bloqueia o passageiro (active_trip_exists). Proposta: saída só admin/system.
- Favorito: canal lateral de TEMPO (aviso imediato quando offline × 15 s quando recusa revela disponibilidade).

- **Reconferência (c5f8fa0, fatia/f08-v2): AJUSTES R1–R8.** Regra fixada: motorista perde a atribuição SÓ na volta para searching_driver/requested; em cancelled/completed o que estava atribuído continua vendo o terminal (senão não sabe que o passageiro cancelou). Ordem em ação com código: 404 → 409 → 400 → 429. `toApproximatePlace` nunca cai no label/endereço. Dono decidiu 22/11: embarque na oferta só bairro; destino exato na oferta ficou como pergunta ao dono.
- **Reconferência 2 (985bc67): APROVADO.** R1–R8 provados; dono decidiu 22/11 que o DESTINO na oferta também é só bairro (RideOffer.destination = ApproximatePlace); distância/tempo do embarque arredondados (100 m / 1 min). Pendente fora da F08: NewRideOfferCard do app do motorista ainda recebe passengerName/pickupAddress — a tela M06 tem de mudar.
- **PP-12: reconferida em 8d57d40 → APROVADO** (P1–P4 provados; Range virou NumericRange). Antes, em 17c3907: AJUSTES P1–P4. Regras que firmei: histórico do motorista só com corridas que TERMINARAM com ele atribuído (mesma regra do R1); dinheiro no histórico só quando houve cobrança/ganho (fare só em completed = valor final; cancellationFee/payout opcionais, decisões 15 e 7); histórico do motorista sem nome do passageiro (M12 não usa; PP-14). Reautenticação com senha errada = **403 wrong_password**, nunca 401: o `session.run()` renova e repete em 401, e a espera progressiva de 1 s da API devolve 429 na repetição. Risco aberto: ganho exato + tarifa pública (decisão 7) pode desfazer a faixa de 1 km da viagem na oferta.
- Lição minha: ao pedir "para de entregar eventos depois do cancelamento" eu não separei QUEM cancelou, e a Vega seguiu a letra. Em contrato de visibilidade, escrever a matriz ator × estado, não uma frase.

**Why:** a UI da corrida vai ser construída em mock antes do S4; tudo que mudar de forma depois disso é retrabalho de tela.
**How to apply:** ao revisar contratos de corrida/S4, partir daqui; sonda que roda os mocks via `node_modules/.bin/tsx` num script no scratchpad (import por file:///) provou 5 defeitos que a leitura sozinha deixaria como suspeita. Para conferir commit de outra branch sem tocar a árvore: `git archive <sha> packages/... | tar -x` no scratchpad, e o pacote de domínio ligado por junção (não cópia) em node_modules, porque o Node não remove tipos de .ts que está dentro de node_modules. Ver [[project-sistema-real]] e [[project-plano-mestre]].
