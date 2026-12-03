# As decisões que destravam o resto

Montado pelo Atlas em 03/12/2026, a pedido do dono.

**Por que esta lista existe:** lendo as 11 frentes do `docs/juridico/lacunas-que-faltam.md`,
quase todas as travas de publicação são **a mesma decisão aparecendo em lugares diferentes**:
preço, taxa, repasse e provedor de pagamento. Resolver esse nó fecha os textos jurídicos,
destrava o cadastro de motoristas (M3) e deixa o M6 começar.

**O que já está pronto e você talvez não saiba:** a equipe devia te entregar os números antes
de você decidir, e entregou — em 22/11. Está tudo em
[`docs/decisao-gateway-pagamento.md`](decisao-gateway-pagamento.md) (418 linhas, com preço de
tabela pública de cada empresa, consultados na data e com "(não confirmado)" escrito onde a
fonte não dizia) e no **simulador de tarifa** em `tools/simulador-tarifa/index.html`, que abre
no navegador sem instalar nada.

> ⚠️ Os preços dos gateways são de **22/11/2026**. Passaram 11 dias; antes de assinar, conferir.

---

## 1. Pagamento — 5 decisões, 4 com recomendação pronta

| # | Decisão | Recomendação da Nova | Estado |
|---|---|---|---|
| P1 | **Qual gateway** | Mercado Pago como padrão, depois de pedir proposta à Pagar.me (plano Flex) e comparar. Efí como reserva | 🔴 **sua**, depende de pedir as propostas |
| P2 | **Quem paga a taxa do gateway** | **A plataforma absorve** — permite publicar a regra simples "você recebe X% do valor da corrida" | 🔴 **sua**, decisão direta |
| P3 | **Corrida em dinheiro no lançamento** | Não no lançamento | ✅ **RESPONDIDA em 03/12** — você tirou o dinheiro, igual à recomendação |
| P4 | **Validação do contador** | 4 perguntas prontas, listadas na seção 8 do documento | 🔴 **sua**, é conversa com o contador |
| P5 | **Prazo de recebimento do cartão** | Receber em 14 dias (4,49%) se o caixa permitir; na hora custa 0,5 ponto a mais | 🔴 **sua**, depende do seu caixa |

**O que o documento já resolveu e você não precisa decidir:**

- **O percentual variável por corrida não elimina ninguém.** Todos os candidatos aceitam receber
  o valor do motorista em cada cobrança. A faixa de 20 a 25% fica inteiramente na nossa mão.
- **No Pix, a forma de cobrar pesa mais que o percentual.** Taxa fixa por Pix é cara numa corrida
  de R$ 15 a 30: R$ 2,15 por Pix leva **49% da nossa comissão** numa corrida de R$ 22. Cobrança
  percentual (0,99%) leva **5%**.
- **Asaas, Stripe e Woovi não servem** para este perfil — motivos na seção 7.

---

## 2. Tarifa (decisão 7) — abrir o simulador e escolher os números

Faltam: **bandeira, preço por km, preço por minuto, corrida mínima**, se haverá **tarifa
dinâmica**, e os **cortes da faixa de 20 a 25%** da taxa (decisão 3).

O simulador existe para você mexer nos números e ver a corrida ficar cara ou barata na hora, em
vez de decidir no escuro. Abra `tools/simulador-tarifa/index.html` no navegador.

**Lembrete da Nova (PP-12):** com a tarifa pública e o ganho exato aparecendo na oferta, dá para
alguém calcular o preço do km de trás para frente. Vale refazer essa conta quando a tarifa sair.

---

## 3. O que cada decisão destrava

| Decisão | Destrava |
|---|---|
| Taxa e repasse (7 e 3) | Os textos jurídicos; **o cadastro de motoristas** (compromisso público de 18/11); a tarifa do M4 |
| Gateway (P1) | O motorista virar recebedor no **M3**; o **M6** inteiro (pagamentos) |
| Quem paga a taxa (P2) | A redação da regra publicada ao motorista |
| Contador (P4) | O modelo fiscal, antes de faturar o primeiro real |

---

## 4. O que NÃO depende destas decisões

Para não misturar: **seguro** (D-11, com o corretor), **verificação de documentos** (decisão 9),
**exclusão de conta e prazos de guarda**, **licença do Mapbox** (M5-9 e M5-10), **conta Apple** e
**Firebase** são travas próprias, listadas em `docs/juridico/lacunas-que-faltam.md` e
`docs/decisoes-do-dono.md`. Decidir pagamento não resolve nenhuma delas.
