---
name: project-saidas-cotacao-mapbox
description: Saídas S0-S4 para fare_quotes.distance_m/duration_s guardados contra a §2.10.1 da Mapbox (02/12/2026); decisão do dono em aberto; 4 leitores da coluna e o que cada saída quebra
metadata:
  type: project
---
02/12/2026: desenhei as saídas para a metade "cotação" do travamento Mapbox, porque a corrida já tinha saído na M5-9. O documento fica em docs/privado/saidas-cotacao-mapbox.md, que é privado porque o repositório é público.
- S0: negociar com a Mapbox, de preferência junto com a licença de veículo do Achado 2.
- S1: motor OSRM/OSM próprio, o que tira o trânsito ao vivo do preço.
- S2: guardar só o preço e anular distance/duration, com o histórico passando a ler a distância medida.
- S3: guardar só enquanto a corrida está viva.
- S4: pedir de novo sob demanda, só como complemento.
- A equipe não escolheu nenhuma.

Fatos que não se veem no código à primeira vista:
- A coluna tem **4 leitores**: os dois históricos, a oferta ao motorista (`offer-service` `toTripRange`) e a plausibilidade do rastro planejada pelo Órion. Esses dois últimos o levantamento do Atlas não pegou.
- O HMAC da cotação não cobre a distância.
- A "auditoria de preço" não existe como código. É só a capacidade de refazer a conta por SQL.
- O perfil `driving-traffic` impede reproduzir a cotação pedindo a rota de novo.
- Exposição residual em S2 e S3: o preço é derivado da distância. Com `per_minute_cents = 0` e sem mínimo, a distância sai exata do preço. Essa leitura é do advogado.
- A S3 só reduz o volume: a cláusula não tem prazo.

**Why:** o dono decide entre contrato e engenharia. Recomendar uma saída fora da hora poderia levá-lo a escolher sem a resposta do advogado e da Mapbox.
**How to apply:** quando o dono decidir, fatiar a partir da seção 2 do documento. Sempre que alguém propuser anular `fare_quotes.distance_m`, conferir os 4 leitores. Achado lateral a conferir com o Cronos: `fare_quotes` guarda origem e destino para sempre, e a 0031 não anonimiza lá. Ver [[project-oferta-na-cotacao]] e [[project-contrato-corrida]].
