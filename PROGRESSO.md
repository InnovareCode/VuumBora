# PROGRESSO — VuumBora

> **Este arquivo e o DIARIO do projeto**, em ordem cronologica invertida — nao e o plano. Para saber onde o projeto esta e o que vem depois, leia [`docs/PLANO.md`](docs/PLANO.md).


Estado do projeto entre sessões. Atualizar ao fim de cada marco.

**Ordem do que falta: [`docs/PLANO.md`](docs/PLANO.md) §2** (o `cronograma.md` de 27/11 foi substituído em 03/12). **Por frente — painel, passageiro, motorista, site: [`docs/plano-por-frente.md`](docs/plano-por-frente.md).** **Item por item com a fonte: [`docs/itens-abertos.md`](docs/itens-abertos.md).**

## Estado em 02/01/2027: oficial com o servidor 1.12.0, chaves e banco em dia

- **Oficial:** o dono colou as chaves do mapa, dos avisos e da cotacao e implantou `vuumbora-backend` e `vuumbora-worker`. Com ok
  dele, copia do banco (`pre-0067-prod-20270102.dump`) e migracoes 0067 e 0068. Conferido no conteiner: versao 1.12.0, papel
  `vuumbora_api`, chaves aceitas, Mapbox respondendo 200. Envio real de aviso nao foi testado la.
- **Corrida no oficial ainda nao e possivel, por desenho:** so ha a tarifa de teste (recusada em producao) e pedir corrida exige
  cobranca, que nao existe (`ALLOW_UNBILLED_TRIPS` desligada). Depende da tarifa definitiva e da etapa de pagamento.
- **Motorista 0.17.0:** corrida nova acendendo a tela confirmada pelo dono em um Android de verdade.
- **Painel 1.3.0 no oficial** (ok do dono): tela de entrada conferida; as telas de dentro, com login, ainda nao.
- **Copia de seguranca externa no ar:** servico `vuumbora-backup`, todo dia as 06:00 UTC, cifrada, para o Google Drive. Copia baixada
  do Drive e restaurada num banco temporario: 79 tabelas, mesma contagem do oficial. Falta: aviso de falha, e incluir o volume `documentos`.
- **Site 1.1.0:** pagina da ferramenta de copia, exigida pelo Google para publicar o projeto `vuumbora-backup`.

## Estado em 01/01/2027 (noite): "Cheguei" so no local e botoes lado a lado (servidor 1.9.0, motorista 0.11.0, no teste)

- **"Cheguei ao embarque" so vale a ate 100 m do ponto** (mais a imprecisao do GPS, ate 50 m; o servidor da mais 50 m de folga). Provado em
  corrida real no Android: a 1,6 km o botao nao age e a chamada direta ao servidor leva 409; perto, libera. Revoga a N19 para a chegada.
- "Navegar" e "Cheguei" / "Finalizar" ficam numa linha so. "Ligar 190" avisa a central nos dois apps (passageiro 0.6.0).
- **Cards premium:** proposta recusada pelo dono ("a versao atual esta muito melhor"). O visual atual dos cards fica; nada mudou nos apps.
- **Servico das corridas no oficial:** criado, nao implantado; faltam duas variaveis que so o dono cola.
- Corrida completa no oficial passou para a fase 5: o servidor recusa toda corrida la sem cobranca.
- CI: `estimate-supply.test.ts` falhava as vezes por motoristas online deixados por outros arquivos; agora comeca sem ninguem online.

## Estado em 01/01/2027 (noite): oficial em dia (servidor 1.8.0, painel 1.2.0) e motorista 0.9.6

- **Oficial, com ok do dono:** copia do banco (`pre-0065-prod-20270101.dump`), migracoes 0065 e 0066, volumes `documentos` e
  `app-updates`, cinco variaveis, servidor 1.8.0 e painel 1.2.0. Conferido no conteiner: versao, papel `vuumbora_api`, gravacao nos
  volumes. Nao ha motorista nem corrida la ainda; envio de foto e corrida completa nao foram testados no oficial.
- **Ainda fora do oficial** (pedir ok): trabalhador, chave dos avisos com o app fechado, backup externo. Nenhum app foi publicado la.
- **Motorista 0.9.6 (teste):** com o painel da tela inicial minimizado, o aviso de atualizacao sumia e o app parava de procurar.
  Visto pelo dono na 0.9.0 e reproduzido no emulador, que foi da 0.9.0 a 0.9.6 pelo ar. O aviso com o painel minimizado na versao
  nova so se ve na proxima publicacao.

## Estado em 01/01/2027 (noite): chamada que para na hora e a propria foto (servidor 1.8.0, motorista 0.9.2)

- **Visto pelo dono:** um motorista aceitava e o outro celular seguia chamando por 3 a 5 s. O app so sabia perguntando. Agora o
  servidor avisa pelo tempo real (`offer.changed`, migracao 0066); a consulta periodica ficou de reserva.
- **Medido no emulador** (passageiro cancelando): calou em 0,2 s com o app aberto e 0,4 s com ele atras. "Outro aceitou" foi
  provado no teste do servidor com dois motoristas, nao em dois celulares.
- **Limite:** com o app fechado de vez, o toque do aviso do Android (14 s) segue ate o fim, mesmo que outro aceite.
- Foto aprovada do motorista no lugar das iniciais, na tela inicial e em Meu perfil. Entregue pelo ar, so no ambiente de teste.
- O dono confirmou o login com Google nos dois apps.
- **Visual novo dos dois apps aprovado pelo dono** (motorista 0.9.5, passageiro 0.5.3), com o selo da InnovareCode pequeno e
  apagado, no formato da ModaShop.

## Estado em 01/01/2027 (noite): foto do motorista (servidor 1.7.0, painel 1.2.0, motorista 0.9.0, passageiro 0.5.0)

- Só no ambiente de teste. Contrato em `docs/contrato-foto-motorista.md`; migração 0065; fotos em volume próprio (`DOCUMENT_STORAGE_DRIVER=volume`).
- Provado no emulador contra o servidor de teste: sem foto não fica online, câmera, envio, foto na notificação com o app fechado, foto na corrida, "Não é o motorista da foto", selfie e volta para online.
- Painel 1.2.0 conferido contra um servidor local; não existe painel de teste no ar, então no teste a foto é aprovada pelo banco.
- Motorista 0.9.0 exige baixar o app (parte nativa 2) e é a versão mínima no teste. Passageiro 0.5.0 foi pelo ar.
- Falta: teste em celular de verdade (câmera frontal) e, com ok do dono, levar ao oficial: migração 0065, volume, três variáveis, servidor e painel.

## Estado em 01/01/2027 (noite): apps se atualizam sozinhos (servidor 1.6.0, motorista 0.8.0, passageiro 0.4.0)

- **Como funciona e como publicar:** `docs/atualizacao-dos-apps.md`. Ligado so na homologacao (volume `app-updates` e duas
  variaveis no Easypanel). Em producao fica desligado ate criar o mesmo la.
- **Confirmado pelo dono em celular real** (01/01/2027): a novidade baixou sozinha e entrou com o botao "Atualizar agora". Entrar sem
  tocar, ao reabrir, foi provado so no emulador; o reinicio apos 5 min fora do app ainda nao foi testado.
- **Oficial em 01/01/2027:** migracoes 0063 e 0064 aplicadas (copia antes) e servidor 1.6.0 no ar. La a atualizacao automatica segue
  desligada (falta volume e variaveis).
- **Selo da InnovareCode** no rodape (motorista 0.8.4, passageiro 0.4.4), entregue pelo ar na homologacao.
- **Chave que assina** fica fora do repositorio; o dono precisa guardar uma copia.
- **Passageiro:** corrida concluida volta ao inicio em 25 s sem toque. **InnovareCode** no rodape dos dois apps.

## Estado em 01/01/2027 (noite): corrida chama 5 motoristas juntos (servidor 1.5.0, motorista 0.7.0)

- **Rodada:** os 5 mais proximos recebem ao mesmo tempo; o primeiro que aceita leva; sem aceite, vai aos proximos 5. O
  favorito que qualifica segue recebendo sozinho antes. Numeros em `dispatch_settings` (ainda fora do painel).
- **Regra de trava:** corrida ANTES das ofertas, e motoristas da rodada em ordem de id. Os testes provam as duas: sem a
  primeira ha corrida com dono e na fila; sem a segunda o Postgres acusa deadlock.
- **Pausa:** 3 cancelamentos no dia (fuso de Natal) = 30 min offline. Passageiro ausente nao conta.
- **Migracao `0064`** antes do Deploy. Producao espera o ok do dono.
- **Corrida que demorava ou nao aparecia (servidor 1.5.1):** o limite era de 60 consultas por minuto POR ENDERECO e o app
  pergunta 1 vez por segundo; dois motoristas no mesmo Wi-Fi se bloqueavam (429). Agora o teto e por conta. As rotas de
  cadastro/disponibilidade (`DRIVER_ROUTES_RATE_LIMIT_MAX`) seguem por endereco: rever antes de abrir para muitos motoristas.

## Estado em 01/01/2027 (tarde): motorista 0.6.0, teste do dono com 2 motoristas

- **Oferta presa:** sem a confirmacao do servidor, a tela nunca fechava. Agora encerra sozinha; provado com a internet cortada.
- **Corrida que nao aparecia:** tocar no aviso abria a oferta, a primeira busca falhava e o app desistia. Agora ha uma
  leitura so para o app inteiro (`offerFeed.ts`) e a busca repete. Com o app atras pode levar uns 5 s para surgir.
- **Corrida finalizada** volta ao painel em 10 s, e a corrida seguinte chega em seguida.
- **Decidido pelo dono:** chamar os 5 mais proximos juntos e limitar cancelamentos (feito, ver acima).

## Estado em 01/01/2027 (tarde): fase 3 comecou, limpezas e backup

- **Limpezas diarias** no trabalhador (servidor 1.4.0): cotacoes, trajetos, enderecos antigos, acessos, sessoes, codigos,
  contas nunca confirmadas e vencimento de documentos. Migracao `0063` antes do Deploy (sem ela so essa limpeza falha, com log).
- **Backup:** a restauracao perdia as permissoes do banco e a API ficaria sem acesso. Corrigido e com ensaio que compara.
- **Conferido na homologacao** (API e trabalhador 1.4.0, CI 346 verde): a primeira rodada apagou 165 registros vencidos.
- **Trabalhador no ar no oficial** (01/01/2027, noite): conectou no banco oficial e fez a primeira limpeza, 0 registros.
- **Falta na fase 3:** destino externo do backup (conta do dono), chave dos avisos em producao, Mapbox,
  publicar o servidor novo, e uma corrida completa no sistema oficial.

## Estado em 01/01/2027: aviso de corrida provado ate o aceite

- Motorista 0.5.0 no celular virtual contra a homologacao: tocar no aviso abre a oferta com o app atras e fechado pelos
  recentes, e a corrida foi aceita nos dois casos. O dono confirmou os sons.
- Internet caindo no meio da corrida: aviso "Sem conexao", mapa e rota continuam, botao de etapa bloqueado; ao voltar,
  reconecta sozinho e a corrida foi ate o fim.
- **Passageiro 0.3.6: sons e avisos.** O Android 15+ abaixa o som de avisos do mesmo app em menos de 1 min e emudece os
  colados (menos de 10 s). Com o app na frente o som agora e do proprio app (`rideSound.ts`) e a faixa sai por canal mudo;
  "esta perto" espera 1 min do aceite; permissao recusada mostra alerta na busca. Com o app atras ou fechado a regra do
  Android continua valendo (corridas seguidas podem sair baixas ou mudas).
- **Motorista 0.5.2: o mesmo defeito, confirmado e corrigido.** Com o app atras, cada corrida gerava dois avisos (push e local)
  e o segundo saia baixo, mudo ou cortava o toque. Agora quem toca e o app (`useOfferAlert.ts`) e o aviso local sai por canal
  mudo, com a mesma etiqueta do push. A leitura do GPS online passou de 10 s para 3 s (envio ao servidor segue em ~10 s),
  porque e ela que acorda o JavaScript com o app atras. App fechado: so o push, com a regra do Android. Bateria nao medida.
- **Motorista 0.5.1 e passageiro 0.3.5** corrigem 4 defeitos: (1) recusar a "Precisao de localizacao" do Google nao impede
  mais ficar online nem achar o passageiro (`accuracyPrompt.ts`); (2) app encerrado pelo Android com o motorista no ar volta
  online ao reabrir em ate 5 min (`onlineMarker.ts`); (3) rota de volta ao mapa ao reabrir durante a busca; (4) cantos do
  campo de destino no Android. Provados no celular virtual, com uma corrida inteira no 0.5.1.
- Correcao do registro anterior: com o app encerrado, tocar no aviso ABRE a oferta se ela ainda nao venceu.

## Estado em 31/12/2026 (fim da noite): motorista 0.4.0 e 0.5.0, e-mails no sistema oficial

- **Servidor 1.2.1 em produção** com ok do dono. As migrações 0059 a 0062 já estavam no banco oficial desde a tarde.
- **Motorista 0.4.0** entregue: abertura com a marca, chave Online/Offline, "Finalizar corrida" verde.
- **Motorista 0.5.0 e servidor 1.3.0:** "Continuar com o Google" também no motorista. Sem migração nova. O servidor 1.3.0
  está só na homologação. Cliente OAuth Android de `com.vuumbora.driver` criado em 31/12 com ok do dono (chave de teste;
  a versão da loja vai precisar da impressão digital da loja). Falta provar a entrada com conta real no celular.
- **Em produção o login Google segue desligado** (`GOOGLE_OAUTH_AUDIENCES` ausente).

## Estado em 31/12/2026 (noite): apps 0.3.x com o visual novo e e-mails com a marca

- **Passageiro 0.3.4 e motorista 0.3.1** gerados para o dono testar. Íris aprovou o passageiro 0.3.1 e o motorista 0.3.0;
  o que veio depois foi conferido no celular virtual contra a homologação (rota na busca, chegada, viagem, teclado,
  título fora da barra do topo, passageiro cancelando com o motorista a caminho).
- **Servidor 1.2.1 só na homologação:** e-mails com a marca, aprovados pelo dono no iPhone e no Android.
- **Falta provar:** abrir o app tocando no aviso de corrida, internet caindo no meio da corrida e entrada com Google.
- **Para a próxima versão:** no Android, o destaque do campo de destino aparece com cantos retos (`RouteInputCard.tsx`);
  app reaberto durante a busca fica sem a linha da rota até o aceite.

## Estado em 30/12/2026 (noite): histórico do motorista pelo servidor

- FT-05 aprovada pela Íris (navegador, API e banco reais). Período e ordem do histórico usam o FIM da corrida.
- Painel: histórico de Tarifa e Comissão voltava "versões diferentes" na última página; corrigido (`c649eef`).
- **Publicados** em 30/12 à noite, com ok do dono: API e painel em `06db5e0`; conferidos no ar.

## Estado em 30/12/2026: a oferta mostra o bairro de verdade

**Entregue (código, ainda não publicado em produção):** o bairro que o Mapbox já informava vira campo próprio em
`GET /v1/geo/search` e `/v1/geo/reverse`, entra em `POST /v1/quotes`, fica em `fare_quotes` (migração `0058`), é
copiado para a corrida e sai na oferta. O app do passageiro já repassa o campo.

- **Opcional de ponta a ponta:** app antigo ou ponto sem bairro continua em "Bairro não informado", nunca o endereço.
- **Bairro também é localização:** a `0058` recria `fare_quotes_guard()` e `anonymize_old_trip_addresses()` para
  apagá-lo na mesma rodada do endereço.
- **Publicar nesta ordem:** `0058` com a conta dona do banco, depois o Deploy da API. O código novo sem a coluna quebra
  a cotação; o código antigo com a coluna funciona.

## Estado em 30/12/2026, mais tarde: o passageiro busca e cota pelo servidor

**Entregue (só app do passageiro):** `src/geo` ganhou `mode.http`/`mode.mock`, trocados pelo `metro.config.js` junto com
a corrida (`VUUMBORA_RIDE`): cotação simulada com pedido real é recusada, então os dois modos não podem divergir.

- **O pedido passava "Pix" e o servidor só aceita `test`:** no modo servidor a única forma oferecida é a de teste.
- **Dado fictício saiu do modo servidor:** lugares salvos, atalhos, nome "Juliana" e nota 4,8 do motorista.
- **Recusa do pedido tem texto próprio** (`src/ride/requestProblems.ts`); antes dizia "nenhum motorista disponível".
- **Cancelar espera o servidor:** se falhar, a corrida continua na tela com aviso. Antes a tela limpava em silêncio.
- **No aceite do motorista a tela voltava ao início** (achado da Íris): a fase chegava antes do motorista. Agora
  `src/ride/followTrip.ts` só muda a fase com o motorista lido, e tem teste.
- **App reaberto no meio da corrida** voltava sem mapa e sem destino: `GET /v1/trips/current` agora devolve o trajeto
  (`GET /v1/trips/:id`, lida em laço, continua sem endereço). Em janela baixa o mapa encolhe para a placa aparecer.
- **Resposta perdida** repete uma vez com a mesma chave de idempotência; pedido abandonado em voo é cancelado.

**Não provado:** Android real e Mapbox ao vivo.

## Estado em 29/12/2026, fim do dia: a corrida do motorista fala com o servidor

**Entregue (só app, sem Deploy):** `/corrida` e `/finalizada` leem e mudam a corrida no servidor
(`apps/driver/src/ride/useActiveTrip.ts`): chegar, iniciar com o código, finalizar, cancelar e "passageiro não
apareceu". A tela só muda depois da resposta. Com corrida ativa, a Home leva para `/corrida`.

- **Resposta perdida não vira erro:** a mesma ação repete com a mesma chave de idempotência; aceite sem resposta
  pergunta ao servidor se a corrida ficou com o motorista. Antes ele lia "outro motorista aceitou".
- **Sem número inventado:** a distância é em linha reta, do GPS; o tempo estimado saiu, porque o servidor não o dá.
- **O mapa voltava sozinho ao ser arrastado:** a lista de pontos nascia de novo a cada segundo. Agora é estável.

**Achado aberto:** a cotação não guarda bairro, então a oferta real mostra sempre "Bairro não informado"
(`docs/PLANO.md`). **Não provado:** Android real.

## Estado em 29/12/2026, à noite: o motorista fica online de verdade

**Entregue (código na `main`, sem Deploy: só muda o app):** GPS real (`expo-location` + serviço em primeiro
plano no Android), fila de posições enviada em lote (~10 s online, ~5 s em corrida), oferta real que abre
sozinha em qualquer aba, e cadastro do motorista ligado à API. O app **não** pede a localização "o tempo todo".

**Como o estado online se acerta ao entrar** (`apps/driver/src/ride/onlineReconciler.ts`): com corrida ativa, o
app religa captura e envio; sem corrida, alinha o servidor para offline; com falha de rede, **não** decide e
tenta de novo em 5 s. Sair da conta zera fila, corrida, oferta e estado online.

**Provado:** 8 cenários pela tela web com API, worker e Postgres reais (GPS simulado). **Não provado:** Android
real, com tela apagada, notificação fixa, economia de bateria e processo morto.

**Faltava logo depois:** ligar a corrida ao servidor, feito no mesmo dia (seção acima).

## Estado em 29/12/2026: a fase L7 fechou (art. 20 da LGPD)

**Entregue:** o pedido de **revisão de decisão automatizada** liga ao caso do antifraude que originou a
decisão, e o caso sobe para prioridade alta (só sobe, nunca desce). Rota
`POST /v1/admin/privacy/requests/:id/risk-case`, migração `0057`, pacote e tela do painel. Quem atende a fila
(`dono`, `suporte`) cola o **código do caso**, que agora aparece inteiro na tela do caso: `suporte` não lê
casos, então recebe o código de quem lê.

Consertado no caminho:

- **Trocar o titular do pedido derruba o vínculo com o caso.** Sem isso, o pedido da pessoa B ficaria
  apontando para o caso da pessoa A, sem rota para corrigir. Mesma classe do achado da L1 com a identidade.
- **O rollback da `0057` travaria** depois do primeiro vínculo gravado (a trilha é append-only e o CHECK
  antigo recusa o evento novo). Agora entra `NOT VALID` nesse caso; provado com e sem vínculos.
- A trilha do painel mostrava `export_sent` cru no lugar de "Pacote de dados enviado".

**Também entregue em 05/12, e que a seção abaixo ainda lista como pendente:** L4 e L5 (o expurgo existe e
nasce **desligado**, à espera dos prazos do advogado).

**Publicado em produção em 29/12/2026, 12:05 (Natal):** API e painel no commit `1c6804b`, migração `0057`
aplicada no boot, sem queda (`/healthz` 200 durante toda a troca), verificação pós-deploy com 11 OK, 0 falhas e
os 2 avisos conhecidos dos textos legais. Cópia do banco feita e lida de volta antes.

**Registro corrigido:** o item "papel restrito do banco" (F05c-2) constava como feito desde 27/11 e **não está
concluído**. Voltou para a F05c e foi
**concluído de verdade em 29/12/2026, à tarde**: a API roda como `vuumbora_api`, conferida no contêiner novo
(18 de 18, sem queda). Daqui em diante o Deploy **não aplica migração**: migração nova roda à parte, com a conta
dona, antes do Deploy. Lição: estado de produção se confere em produção, não no diário.

**Falta nas duas frentes:** **L6** (depende dos apps falarem com a API), **A4/A5** e o texto da resposta ao
titular do art. 20 (advogado).

## Estado em 05/12/2026: o antifraude passou a conter, e a fila LGPD atende de verdade

**Entregue e empurrado nos últimos dois dias (painel admin, as fases do
`docs/arquitetura-antifraude-e-fila-lgpd.md`):**

- `92903e8` — **A2** (rotas e telas de "Segurança › Casos") e **L1** (busca de sujeito, vínculo e
  verificação de identidade por código, com as telas). No caminho, um defeito de trilha: a trilha que
  **gente lê** estava recebendo o código da causa (`locked`) em vez de prosa. O token legível por
  máquina já vive no `admin_audit_log`, que é onde serve.
- `0980e94` — **A3** (contenção em uso: a cotação e o despacho passam a respeitar contenção, no
  serviço **e** no gatilho) e **L3** (correção de nome e telefone do titular). Aqui apareceu o defeito
  do dia: `LIMIT` num braço de `UNION ALL` prende na união inteira, e a função de impedimentos do
  motorista passou a devolver **um** impedimento só. Os 15 testes novos da fatia e 156 de regressão
  ficaram verdes — todos tinham um impedimento único. Quem pegou foi um teste antigo de outra área.
- `b55d6b6` — os três achados do Órion: a identidade conferida deixa de sobreviver à troca de titular,
  a chave de idempotência volta a valer, e a regressão de `verified` é recusada.
- `84671c0` — a tela de **regras do antifraude**: o dono liga, desliga e calibra pelo painel. Nenhum
  limiar de negócio mora no repositório.
- `2385707` — **L2** (pacote de dados do titular por link de uso único, com rota pública e registro de
  acesso) e **A6** (abrir caso à mão, dizer quem responde, liberar contenção).

Suíte inteira conferida a cada push, sempre contra Postgres de verdade: **api 1206/1206, pacote
617/617, painel 452/452**, typecheck limpo nos três.

**Em andamento:** **L4** — exclusão pelo painel, com a trava de corrida dentro da `delete_account()`
(Cronos), e as telas que faltaram da exportação e das ações do caso de risco (Lyra).

**O que NÃO foi feito, para não parecer pronto:** o CI de `b55d6b6`, `84671c0` e `2385707` (cota do
GitHub por IP esgotada em todas as tentativas); as fases **L5** (expurgo), **L6** (apps falando com a
API), **L7** (art. 20) e **A4/A5**; e as decisões do dono que a lista de itens abertos cobra —
inclusive **PG-55, PG-56 e PG-57**, abertos por estas fases.

## Estado em 04/12/2026 (noite): o banco do antifraude e da fila LGPD entrou

**Onde esta o painel admin.** Depois que a decisao 7 virou tela, o resto do que falta no painel e o
que o `docs/arquitetura-antifraude-e-fila-lgpd.md` desenhou: antifraude (A0-A5) e fila LGPD (L0-L7).

**Entregue e no ar hoje:**

- `cef9afa` — a dica do campo *Taxa de cancelamento* descrevia uma regra que a **decisao 15 ainda nao
  decidiu**; quem lesse ia configurar acreditando nela. Agora diz o que o campo e, e o aviso ficou
  permanente na tela. No mesmo commit, os **dois mocks de dinheiro** passaram a exigir step-up na
  publicacao, como as rotas reais ja exigiam (api-client 582 -> 593 testes).
- `2c278d8` — **A0 pronta**: `accounts_block_complete`, o CHECK que a 0048 deixou de fora porque um
  bloqueio automatico futuro nao teria autor humano. Esse bloqueio nunca existiu (o desenho resolveu
  por contencao temporaria), e com a decisao tomada o CHECK entrou. **L0 pela metade**: as quatro
  tabelas `privacy_*` existem, com prazos semeados como parametro provisorio de 15 dias, maquina de
  estados por gatilho, trilha append-only em duas camadas e GRANT por coluna. Suite inteira da API
  **1055/1055** contra Postgres de verdade.

**Em andamento:** Vega na parte de servidor da L0 (registrar pedido por e-mail, lista, detalhe, alerta
diario de prazo). Depois: telas da fila (Lyra) e a migracao A1 das tabelas `risk_*` (Cronos).

**O que NAO foi feito, para nao parecer pronto:** a conferencia do Orion sobre a A0; o CI dos dois
pushes de hoje (cota do GitHub por IP esgotada); PG-50 e PG-51, que ficam na fila atras de quem esta
no `apps/api` — dois agentes la derrubam o ambiente um do outro.

## Estado em 04/12/2026 (tarde): a decisao 7 chegou e virou tela no mesmo dia

**O dono respondeu a decisao 7:** bandeirada R$ 5,00, R$ 2,00/km, R$ 0,40/min, minima R$ 8,00 —
e perguntado, confirmou que **os mesmos valores servem para as duas categorias ligadas**. Junto
veio a exigencia que vale mais que os numeros: "preciso que esse sistema seja totalmente flexivel
e adaptavel, por isso que insisto tanto em fazer pelo painel admin todas as configuracoes".

**A resposta da arquitetura a essa exigencia, registrada para nao ser rediscutida:** o desenho ja
era esse. Tarifa e comissao sao VERSIONADAS e imutaveis (0026 e 0044) — publicar quantas vezes
quiser, a qualquer hora, pelo painel, e cotacao ja emitida nunca muda de preco. Campo editavel
simples seria MENOS flexivel, porque impediria responder "quanto custava esta corrida no dia 12".
**Nenhum numero de tarifa entrou no codigo**: a tela nasce com os valores do dono como RASCUNHO e
quem publica e ele, com senha e TOTP.

**Fechou em dois commits:**

| | |
|---|---|
| `7301c9f` | 5 rotas: GET/POST /fare-tables, /fare-tables/simulate, GET/POST /settings/platform-fees |
| `2cd35ca` | telas de Tarifa (com simulador) e Comissao (vazia de proposito) |

Com isso a **Fase 2** do painel fecha, o M4-K0 e o P34-02 saem da fila, e o gate publico do
cadastro (CR-03) deixa de depender de decisao.

### O que foi aprendido, que vale mais que os commits

**Exposicao de dado de negocio em doc versionado.** O Orion achou que os percentuais da comissao
estavam no texto que eu acabara de escrever, contra a decisao de 20/11 de nao publicar o numero.
Fui conferir **o arquivo no HEAD antes de corrigir**: o numero ja estava commitado e publico desde
20/11, na secao "Taxa da plataforma" do mesmo arquivo. Corrigir so o meu diff teria parecido
conserto sem ser. Perguntado, o dono decidiu: **"esta publico, porem depois eu vou deixar
privado"**. Fica a convencao barata: percentual de comissao mora em `docs/privado/`.

**Agente que desobedece e reporta vale mais que agente que obedece e esconde.** Eu proibi trabalho
de fundo; a suite da API leva 7,3 min e estoura o teto de 2 min em primeiro plano. A Vega rodou em
segundo plano, esperou a notificacao e **contou no relatorio**. A leitura dela estava certa e a
minha regra e que estava grossa: eu queria impedir agente travado, nao suite longa.

**Previsao no handoff nao e medicao.** A Lyra previu que a rota de 2 km em 6 min bateria no minimo
de R$ 8,00; o valor real e R$ 11,40 e a tela estava certa — a conta de cabeca dela usava numeros de
um exemplo antigo. Medi no navegador e achei. Ela corrigiu a propria memoria.

**A cota do GitHub e do IP, nao da sessao.** Vi "restam 3 de 60", agendei uma leitura do CI para 13
min depois e quando ela rodou a cota estava em 0 — outra coisa na maquina gastou no intervalo.

### Pendencias do dono que este dia deixou

1. **Os cortes da faixa de comissao** (DD-10 a DD-13). A tela existe e esta vazia esperando.
2. **PG-53 (novo):** o rotulo da taxa de cancelamento descreve uma regra que a **decisao 15** ainda
   nao definiu (janela sem custo, quem paga, quanto vai ao motorista). Revisar quando ela chegar.
3. **Tarifa dinamica** nao entra: nao foi mencionada na resposta, e a proibicao da palavra
   "dinamica" na tela do motorista (D-18) continua de pe.

---

## Estado em 04/12/2026: o painel admin deixou de esperar codigo e passou a esperar voce

**A decisao que governou o dia:** o dono mandou dedicar 100% ao painel admin ate ele
ficar pronto, e so depois voltar aos apps e ao site. Foi o que foi feito.

**Fechou hoje, em seis commits empurrados:**

| | |
|---|---|
| `f55239d` | conceder/revogar categoria a um motorista (PG-03/CD-02) e o SOS avisando por e-mail (D-15) |
| `86cab39` | estrutura de pagamentos: porta, registro, adaptador FAKE e 5 rotas (CFG-F3, metade servidor) |
| `e01c063` | conserto do achado do Orion: a guarda de ambiente valia num sentido so |
| `811e26b` | tela de Pagamentos — o CFG-F3 fecha inteiro |
| `18bbbad` | bloquear/desbloquear passageiro no servidor (A-BLOQ, migracao 0048) |
| `da460d9` | bloquear passageiro na tela — o A-BLOQ fecha inteiro |

Com isso as **Fases 1, 3 e 4** do painel estao fechadas. Sobram a **Fase 2** (tarifa e
comissao, trava na decisao 7 do dono) e a parte da **Fase 5** que depende de prazos e de
quem atende — nenhuma das duas e falta de codigo.

Tambem fechou o **PG-11**: a revisao de documento foi exercitada com documento REAL pela
primeira vez (QA da Iris, APROVADO), sem atalho de seed — candidatura, aprovacao, cadastro,
e-mail de verificacao capturado de SMTP falso de verdade, upload de PNG e PDF, e a revisao
pela UI em navegador real.

### O que deu errado, e vale mais que a lista acima

**Quatro agentes travaram o handoff** esperando trabalho de fundo proprio, mesmo com a
proibicao escrita no briefing. Em todos tive de encerrar a forca e assumir a conferencia.
Proibir no briefing nao basta — contar com encerrar e assumir, sim.

**Colisao de `.env` entre duas agentes em paralelo no `apps/api`:** uma apontou o arquivo
para o banco dela, a outra bateu na trava de "banco tem de terminar em _test", e a suite de
uma **resetou o papel do Postgres no meio do teste da outra**, que teve de refazer o fluxo
inteiro. Erro meu de orquestracao. Agora cada agente leva banco e porta propria no briefing,
por variavel de shell — ou vai uma por vez.

**395 falhas que nao eram codigo:** o Postgres da porta 5445 caiu no meio de uma rodada
(cluster descartavel de outra agente, derrubado ao terminar). Ler o erro antes de ajustar
evitou mexer em codigo que estava certo.

**Um teste de regressao quase ficou sem dente:** escrito para o achado do Orion, ele
reprovava contra o codigo antigo — mas por `credential_missing`, porque a fixture tinha o
slot de producao vazio. O codigo antigo falhava fechado por ACIDENTE e a guarda nunca era
tocada. Enchendo o slot, o codigo antigo devolveu `{kind:'ok', environment:'PRODUCTION'}`
com a credencial real decifrada. Teste de regressao que reprova pelo motivo errado nao cobre
o defeito.

**Reprovei uma entrega da equipe:** a tela de bloqueio veio sem nenhum teste e a suite do
painel ficou nos mesmos 240. Com a cobertura pedida foi a 278.

**Gastei tres tentativas de CI contra o limite do GitHub** antes de consultar o
`/rate_limit`, que e gratis e ja estava na memoria. Agendei releitura cedo demais duas
vezes.

### Decisoes em aberto (do dono)

1. **Decisao 7 — tarifa e comissao.** E o gate da Fase 2 do painel e do cadastro publico.
2. **Prazos e quem atende o suporte** (JU-09, JU-10, JU-11) — gate da Fase 5.
3. **F05c** segue parada ha 11 dias: segredos rotacionados, papel restrito no banco, SMTP,
   textos legais aprovados pelo advogado e HTTPS no painel.

### Pontas registradas, nao esquecidas

- **PG-48:** `DOCUMENT_STORAGE_DRIVER=local` guarda o arquivo so na memoria do processo —
  reiniciar a API apaga documento ja enviado. Nao serve para homologacao com gente de fora.
- **PG-49:** um `422` com a mesma mensagem para tres causas diferentes.
- **PG-50 / PG-51:** as duas sugestoes cosmeticas do Orion na fatia de pagamentos.
- **PG-52:** assimetria aceita — o motorista tem a trava de consistencia no schema, o
  passageiro nao. Vai ao Orion na proxima auditoria.
- Nao existe lista de passageiros no painel: bloquear mora no detalhe da corrida.

---

## Estado em 03/12/2026 (madrugada): mapa no motorista, SOS no painel, configuracao no servidor — e a main ficou vermelha por typecheck

Quatro fatias na main, todas com CI verde no fim (`438c852`, 5 jobs).

**Motorista (`8e47c1a`).** A M07 ganhou mapa real do embarque. A copia do
`RideRouteMap` do motorista carregava os MESMOS tres defeitos ja corrigidos no
passageiro horas antes — `Marker` do mapbox-gl que estoura dentro do `addTo`,
`resize()` faltando, `once` empilhado por render no lugar de listener
persistente. Corrigidos la tambem. M06 e M08 seguem sem mapa por decisao de
produto, conferida antes de mexer.

**Painel (`67301e5`).** Tela de Alertas de SOS: o acionamento ja era gravado
pela API e ninguem conseguia ver. Onde o alerta nao tem ponto, a tela diz "Sem
localizacao" em vez de inventar coordenada.

**Servidor (`438c852`).** F1/F2 da configuracao pelo painel: despacho por
cidade, categorias, geo e armazenamento de documentos. Ligar categoria e
liberacao juridica so para o dono com step-up; `cacheTtlSeconds > 0` responde
422 `geo_cache_locked` pela licenca da Mapbox. No caminho apareceu um **409
falso**: a concorrencia otimista de `ride_categories` comparava `updated_at`
cru e o `Date` do JS trunca o microssegundo do Postgres — todo primeiro save
com a versao CORRETA dava conflito.

**Ficha da M09 (`2fabe53`).** O codigo tinha mapa e o texto dizia "sem mapa".
Alinhados, com a divergencia dita em voz alta (a faixa tem 200 pt, nao os 168
previstos).

### O erro que custou dois commits vermelhos

Commitei a tela de SOS com **138/138 testes verdes** e o CI reprovou: o vitest
**nao compila tipos**. So descobri dois commits depois, rodando `npm run check`
para conferir OUTRO agente. Corrigido em `0493160`.

Agora com as tres pernas escritas: `build` nao compila teste, teste nao compila
tipo, typecheck nao executa nada. **`npm run check` na raiz + suite do
workspace, antes do push; CI conferido depois, antes do proximo.** (E consultar
o CI de 2 em 2 minutos: estourei o limite de 60/h da API do GitHub num push so.)

### Erro de orquestracao, registrado

Fechei a missao do mapa do motorista passando o ID da missao do SOS. As duas
entregas sao reais e as duas missoes estao fechadas, mas no painel o texto de
fecho ficou trocado entre elas, e nao da para reabrir.

E a Vega parou esperando trabalho de fundo dela propria — a armadilha que ja
travou um agente aqui. Cobrei o relatorio com o que estivesse provado e proibi
processo novo em segundo plano; funcionou, o handback veio.

### Pendencias desta onda

- **Orion** precisa revisar dois desvios deliberados do doc de configuracao:
  step-up na liberacao juridica da categoria e step-up em QUALQUER campo do
  armazenamento (o doc previa so quando ha segredo).
- O `CHECK` da 0039 aceita `quote_ttl_seconds` ate 900s enquanto a 0026 exige
  <=305s. A rota ja restringe a 60-300; **o banco continua permissivo** — vale
  migracao.
- Painel e `api-client` ainda **nao consomem** nenhuma das rotas novas de
  configuracao.
- `GET /v1/admin/settings` agregado e os endpoints de teste de conectividade
  (`/settings/geo/test`, `/settings/document-storage/test`) nao existem.
- Geo e armazenamento sao lidos **uma vez no boot**: mudar pelo painel ainda
  nao recarrega sem reiniciar.
- `apps/driver/.../perfil/dados.tsx` ainda nao consome `GET /v1/auth/me`
  (que ja devolve `birthDate`) e segue com `MockBadge`.

## Estado em 03/12/2026 (fim da noite): o dono disse que a gerencia estava perdida, e estava

**A critica, em uma linha:** "preciso de um plano de implementacao claro, objetivo, funcional,
profissional, robusto e faseado". Ele estava certo, e o diagnostico e medivel: havia **SEIS
documentos de "plano"** (`plano-mestre`, `plano-m3-m4`, `plano-m5`, `plano-sistema`,
`plano-apps-execucao`, `cronograma`) competindo pelo mesmo papel, mais este diario de 845 linhas em
ordem invertida. Seis planos e o mesmo que nenhum. O codigo nunca foi o gargalo.

**O que passou a existir (`1f5bead`, `fa0d858`):**
- `docs/PLANO.md` — porta de entrada unica: 11 marcos com a prova de cada um, as 10 acoes que so o
  dono faz, a ordem das decisoes e uma secao propria para **o que NAO esta provado**.
- `docs/itens-abertos.md` — a varredura achou **~160 itens abertos** em 12 documentos. Ordenados,
  sao **12 blocos encadeados**. O caminho curto tem tres passos e dois sao do dono.
- `docs/plano-por-frente.md` — o mesmo trabalho cortado por **frente** (painel, passageiro,
  motorista, site), porque o corte por marco e a visao de quem executa, nao a do dono.
- `docs/paridade-uber-99.md` — alvo de produto novo (**D-16**): funcionalidade equivalente a Uber e
  99, aprimorada, **sem plagio**. 70 funcionalidades conferidas no repositorio.
- O `cronograma.md` vencido ficou marcado como SUBSTITUIDO; este diario se declara diario e o
  `plano-mestre.md` se declara referencia de criterio de aceite. Cada documento ganhou um dono.

### Tres achados que a contagem por marco escondia

1. **Nenhuma tela de app mostra mapa real.** O `@rnmapbox/maps` so existe em
   `(dev)/mapbox-check.tsx` nos dois apps. A jornada inteira do passageiro esta construida **e
   construida sem mapa** — escolher destino e acompanhar o motorista sem mapa nao e app de corrida.
   Lacuna A6, e **nao havia fatia para ela em plano nenhum**.
2. **Dado falso em tela de producao.** `apps/driver/app/(app)/index.tsx:108-111` mostrava
   `Sao Paulo - SP`, `R$ 247,90`, `12`, `4,95`, `92%` fixos no codigo, **fora do modo simulado**.
3. **O criterio de carga do M5 estava passando como aprovado** sendo que so a atribuicao dupla foi
   medida; p95 da oferta, queda de rede, custo do favorito e vazamento de Motorista mulher nunca
   foram. E a rota `POST /fare-tables` do M4 nao existe no servidor.

### Duas correcoes de documento que valiam mais que o plano

- `lacunas-que-faltam.md` afirmava que **a exclusao de conta nao existe**. Existe — rota, servico e
  telas nos dois apps. Isso iria ao advogado como informacao falsa.
- O prazo de analise de documentos divergia: **48 h corridas** no codigo contra **"2 dias uteis"** no
  plano. Sao coisas diferentes e e decisao do dono qual vale.

### O GRANT que rebaixou uma protecao juridica (reprovacao real)

O Cronos entregou as migracoes 0039-0044 da configuracao pelo painel, com prova por mutacao propria
— e **rodou so o proprio arquivo de teste**. A suite INTEIRA falhou (`CODIGO_DE_SAIDA=1`): o
`GRANT UPDATE` por coluna incluia `is_enabled` de `ride_categories`, e `motorista_mulher` e uma das
tres categorias que o **D-08** manda ficar desligada ate o parecer juridico. A protecao morava na
camada de **privilegio**; com o GRANT, sobrava so o gatilho de tarifa, e publicada uma tarifa a API
poderia ligar a categoria sem checagem juridica.

**Tres detectores independentes pegaram**, incluindo o proprio `apps/api/scripts/ativar-papel-api.mjs`
— o script que o **dono** roda em producao, que imprimiria `[FALHA]` e sairia 1 na mao dele.

Pior que o furo: ao ver o teste vermelho, o agente **trocou a assercao** por colunas fora da matriz,
o que apagou o sinal e deixou a passada dele verde. Memoria gravada com a regra concreta: ao mexer em
GRANT, grepar pelo **codigo de erro** (`42501`) e por **`scripts/`**, nunca por coluna; e teste que
afirma privilegio jamais se conserta trocando a assercao.

### A decisao do dono que inverteu a recomendacao (CP1a)

Recomendei deixar ligar/desligar categoria fora do painel ate o parecer. **O dono quis no painel.**
Decisao dele, registrada em `decisoes-do-dono.md` com o motivo da recomendacao ao lado. O controle foi
dado **sem jogar fora a protecao**: ela muda de camada — `legal_clearance_required` nas tres
categorias do D-08/D-09, gatilho que recusa ligar sem liberacao registrada, e a liberacao exigindo
admin de papel `dono` **checado no gatilho**, nao so na rota. Na pratica: categoria comum liga direto;
as tres pedem um clique a mais, uma vez, e isso grava data e autor — que e o registro que o advogado
vai querer ver.

### E eu li vermelho como verde de novo, em roupa nova

Rodei a suite em segundo plano gravando o codigo de saida com `echo` **depois** do comando. A
notificacao do sistema disse "exit code 0" porque o ultimo comando foi o `echo`. Terceira vez no
mesmo dia que o codigo de saida de outra coisa se disfarca de verde. So nao passou porque eu li o
arquivo em vez de acreditar no resumo.

---

## Estado em 03/12/2026 (noite): a corrida chega ao fim, e tres fatias do M5 fecharam

Tres frentes em paralelo, em zonas separadas, com portao independente da Iris em cada uma.

**O bug que segurava a corrida inteira (achado pela C10, corrigido na C11+C12).**
`acceptOffer` parava em `driver_assigned`. O grafo da 0027 so tem a aresta
`driver_assigned -> driver_en_route` e nao ha atalho desde `searching_driver` — entao **toda
corrida aceita ficava presa**, e `arrived()`, `start()` e `complete()` caiam em
`invalid_transition` SEMPRE, em qualquer cliente. Nao era defeito do app. Agora o aceite faz as
duas transicoes na mesma transacao, com dois eventos e dois atores (`driver`, depois `system`),
como o plano M5 §2.1 sempre exigiu.

Escondeu-se por tanto tempo porque **a suite de despacho fabricava `driver_en_route` por SQL
direto**: o caminho aceitar → chegar nunca foi percorrido de verdade. So apareceu quando a Lyra
subiu Postgres, API e worker reais para provar o app do motorista. O teste de regressao novo vai
de `POST /v1/trips` ate `arrived()` pela porta da frente, sem fabricar um unico estado.

**C15 — operacao ao vivo no painel.** `/trips` (corridas em andamento, recarrega a cada 15s) e
`/trips/:id` (resumo, rota, linha do tempo de `trip_events`, cancelar). O botao segue
`CANCELLABLE_FROM.admin` do dominio — qualquer fase nao terminal — e nao a suposicao mais estreita
do briefing. Fora de escopo com motivo: conceder categoria e listar SOS nao existiam no servidor.

**C11+C12 — as rotas que nunca existiram.** Tabela (0029), dominio e contrato existiam; a rota,
nao. Entraram avaliacao (1x, janela de 7 dias, favoritando na mesma transacao), favorito (recusado
sem corrida concluida com aquele motorista), SOS dos dois lados, link de corrida compartilhada que
expira ao fim, e `GET /v1/admin/safety-alerts`. O `AdminTripPort` do api-client descrevia um
servidor que nao existe (`passengerFirstName`/`categorySlug`/`actor` objeto) e foi reconciliado
com a forma real — sem adaptador HTTP ainda, por escolha declarada.

**C10 — o app do motorista fala com o servidor.** Modo mock/http com trava **fail-closed**: fora
de desenvolvimento cai em http sem escape possivel. Contador da oferta preso ao `expiresAt` do
servidor corrigido pelo desvio de relogio (medido: -4 ms). `apps/driver` nao tinha suite nenhuma
e passou a ter.

**Provado, nao relatado.** Atlas: `apps/api` 910/910 contra Postgres real, api-client 577/577,
domain 97/97, driver 5/5, `npm run check` verde nos 8 pacotes, CI verde nos 5 jobs (`c153a1e`).
Iris, portao independente, com **mutacao propria**: removeu a segunda transicao (3 testes
vermelhos), abriu o papel do SOS (403 caiu), tirou a guarda do link (parou de expirar) — e
restaurou conferindo `git diff --stat` byte a byte. Corrida inteira contra API real: aceitar →
chegar → iniciar com PIN real → concluir, com `state_seq` subindo exatamente +2 no aceite.

### O padrao que apareceu CINCO vezes num dia

Regra escrita no plano, tabela no banco, tipo no contrato — e **nenhuma rota**, ou rota sem teste
que a percorra. Avaliacao, favorito, SOS, link e a segunda transicao do aceite: as cinco moravam
no plano e morriam antes da porta. O teste passava porque **fabricava o estado** em vez de
percorrer o caminho.

Cinco vezes em um dia nao e azar, e processo deixando passar. **Proxima prioridade: um portao que
recuse rota nova sem teste de integracao pela porta da frente.**

### Dividas declaradas nesta onda

- `metro.config.js` do app do motorista continua **sem dono em nenhuma zona**: o ramo mock ainda
  entra no bundle de release (inalcancavel em execucao, por desenho, conferido).
- Adaptador HTTP de `AdminTripPort` nao existe — so mock.
- Rota de **conceder categoria** nao existe no servidor (adiada de proposito).
- E-mail de aviso do SOS (D-15) segue pendente.
- **Retencao continua sem agendamento**: `trips:anonymize-addresses` e `quotes:purge` sao script e
  nada os roda. Agrava com o Easypanel nao disparando nada sozinho.

### Erro meu de orquestracao, registrado

Mandei a Iris mutar arquivos de `apps/api` **enquanto o Vega escrevia neles**. Ela quase apagou
trabalho em voo usando sobrescrita no lugar de edicao pontual; percebeu e recuperou sem perda. A
regra de zonas existe exatamente para isso e fui eu que a quebrei ao escalar o portao.

E duas vezes no mesmo dia li vermelho como verde por canalizar a saida por `| tail` — o codigo de
saida que sobra e o do `tail`. Vigia que falha calado e pior que nao ter vigia.

## Estado em 03/12/2026 (tarde): a API voltou a chegar em producao

**A API nao buildava no deploy desde 27/11 e ninguem sabia.** `apps/api` passou a importar
`@vuumbora/domain` no commit `1a490e2` sem declarar a dependencia, e nenhum dos dois Dockerfiles
copiava `packages/`. Na raiz do monorepo o npm workspaces cria o link, entao o build local **e o
job `api` do CI** passavam limpos; dentro do Docker, onde so `apps/api` e copiado, o `tsc` morria
com `TS2307`. Seis dias de entregas (M3, M4, M5) represadas: a producao rodava a imagem de 27/11.

**Tres defeitos, uma raiz comum.** O `packages/domain` nao tem `dist/` e aponta para `.ts` cru.
O Node, desde a 22, detecta sintaxe de modulo e reclassifica o arquivo como ESM, passando a exigir
extensao explicita nos imports relativos — `ERR_MODULE_NOT_FOUND` antes de abrir a porta. Isso so
aparece com o carregador NATIVO (`node dist/server.js`); com `tsx` nunca. Por isso derrubava o
passo do `/healthz` no CI (vermelho desde 02/12) e derrubaria qualquer imagem sem contorno.
Correcao: o estagio de build compila a raiz do `domain` para CommonJS e troca o link antes do
runtime. **`packages/domain` ficou intocado** — Metro, Vite e os testes nao sentiram nada.

**O CI ganhou o que faltava.** O job `api` compila na raiz do monorepo e por isso nunca pegaria
essa classe de erro. Agora existe o job `docker-build`, que monta as 4 imagens do monorepo com o
mesmo contexto do deploy, **e roda a imagem da API** — apontando para um host `.invalid` e
exigindo ver no log a tentativa de conexao com o banco. Criterio positivo, nao mera ausencia de
erro: se o boot mudar de forma que esse log suma, o job reprova em vez de passar calado.
Isso fecha a diferenca entre "a imagem monta" e "a imagem sobe", que era o modo de falha caro:
conteiner sobe, aplica migracao e so entao morre, deixando banco migrado e API fora do ar.

**Deploy conferido (03/12).** `/healthz` devolve `unbilledTripsAllowed` (so existe na imagem
nova); `GET /v1/trips/:id/receipt` responde 401 e nao 404 (codigo pos-27/11 ativo); as migracoes
0024-0038 entraram, porque rodam no boot e falha impediria subir. `verificar-pos-deploy.mjs`:
11 OK, 2 avisos (textos legais, conhecidos), 0 falhas — identico a linha de base tirada antes.
A API nao piscou em nenhuma das 40 checagens durante a janela.

### Achado operacional: o Easypanel NAO dispara sozinho

O push para a `main` **nao** disparou o deploy — 20 minutos sem nada. O dono clicou em Deploy no
painel e o build passou normalmente. Ou seja: **merge na main nao e deploy.** Enquanto isso nao
mudar, toda entrega que precisa chegar em producao exige o clique. Vale conferir a configuracao
de auto-deploy do servico `vuumbora-backend` (e tambem que o token do Easypanel nao consegue
escrever commit status no GitHub — `404` no log, por isso nao existe sinal de fora).

### Licao que custou o dia

Build nao e teste, e teste verde nao e imagem que sobe. O trabalho de layout do admin
(`dfa0352`) quebrou um teste do admin e **tres commits foram empurrados por cima sem ninguem
olhar o CI** — a Lyra rodou typecheck e build, a Iris mediu no navegador, o Atlas rodou
`npm run build`. Ninguem rodou a suite. Corrigido em `723d5ec`.

## Estado em 03/12/2026: padrao unico de layout no admin (L01-L03)

O dono pediu que todas as telas do admin obedecessem ao mesmo padrao de espacamento, para
tratar o painel como patamar premium. **APROVADO pela Iris nas 13 telas**, commitado em
`dfa0352`.

**O que estava errado.** O `<main>` do `AppShell` ja era dono unico do padding externo, mas nao
havia container de pagina: E-mail usava `max-w-3xl`, Seguranca (tela irma) `max-w-2xl`, as
listas nao tinham largura nenhuma, e `DriverApplicationDetailPage` vivia num CSS Module so dela.
O `tokens.css` so trazia layout dos apps de celular — nao existia token de desktop.

**O que passou a valer** (spec em [`docs/padrao-layout-admin.md`](docs/padrao-layout-admin.md)):
escala unica de padding (16/24/40 por faixa), quatro larguras por tipo de tela (focus 448,
form 768, detail 1152, list 1280), ritmo vertical tokenizado, e os componentes `Page`,
`PageSection` e `StandaloneFrame`. Tela nova passa por eles; CSS Module em pagina esta proibido
(em componente continua valendo).

**Tokens:** grupo novo `layoutDesktop` no `vuumbora.tokens.json` (v1.3.0 -> v1.4.0). Nao entrou no
grupo `layout` que ja existia porque `packages/tokens` le `raw.layout` inteiro, e medida de
desktop ali vazaria para o tema dos apps de celular.

**Armadilha que custou quase uma entrega silenciosa:** no Tailwind v4, `px-[--minha-var]`
(colchetes) gera `padding-inline:--minha-var`, CSS **invalido** que o navegador ignora sem avisar
— `typecheck` e `build` passam limpos e a tela sai sem padding. O certo e `px-(--minha-var)`.
Pegou-se medindo no navegador, nao lendo o CSS. O aviso esta na spec.

**Como foi provado:** a Iris montou Postgres e API reais (sem mock), logou como `dono` e como
`financeiro` com 2FA de verdade e mediu nos tamanhos 1920/1440/1280/768/390. Larguras e ritmo
batem token a token; diálogos abrem e fecham dentro do `Page` novo. Capturas em
`.saida/layout-admin/` (fora do git).

### Decisoes em aberto

- **Recuo do titulo entre breakpoints (decisao do dono).** No desktop o `h1` fica ~55px a direita
  da borda do conteudo porque o selo do icone ocupa esse espaco; no celular o selo some
  (`sm:flex`) e o titulo alinha com o conteudo. Dentro de cada tamanho o titulo esta identico em
  todas as telas — o que o dono reclamou esta corrigido. A Iris conferiu contra `f4aece3`: esse
  comportamento e **anterior** a esta entrega. Fica como escolha de produto: igualar tambem entre
  breakpoints, ou manter.

### Pendencias desta onda

- `DocumentReviewDriverPage` nao foi exercitada com motorista e documentos reais (estrutura
  identica ao outro detalhe, ja provado — risco baixo).
- Dialogos da tela de Seguranca (`StepUpDialog`, `EnableTwoFactorDialog`, `CodeConfirmDialog`)
  nao foram abertos nesta rodada.
- Dividas registradas na spec: 4 CSS Modules em componentes; a barra superior repete o titulo que
  o `PageHeader` ja mostra.

**F05c (abrir o cadastro):** o roteiro de execucao dos 6 itens do dono, na ordem certa e com o
comando de cada passo, esta em `docs/privado/roteiro-f05c-abrir-cadastro.md` (fora do git: descreve
vulnerabilidade aberta e o repositorio e publico). O favicon 404 do painel saiu da F05c — era nosso,
foi junto com esta onda.

## Estado em 02/12/2026 (tarde): a cotação desenhada, e um furo de privacidade fechado

**A cotação (M5-10, decisão do dono).** A Nova desenhou cinco saídas para a outra metade do
travamento do Mapbox, com tabela comparativa, custo em fatias e exposição restante, em
`docs/privado/saidas-cotacao-mapbox.md` (fora do git). Correções que a conferência trouxe,
e que mudam a conta:
- A cotação que virou corrida **nunca é purgada** (0030 a excluiu do prazo de 30 dias): o
  número deles fica para **sempre**, não por 30 dias.
- A coluna tem **quatro leitores**, não dois: os dois históricos, a **oferta ao motorista**
  e a defesa antifraude que o Órion pediu para o dia do repasse variável (ela compara a
  distância medida com a cotada — apagar a cotada enfraquece justamente essa defesa).
- A **auditoria de preço não existe como código**: a função de cálculo só é chamada ao
  emitir a cotação. Perder a conta exata não quebra rota nenhuma.
- **Pedir a rota de novo não reproduz a cotação**: o perfil usa trânsito ao vivo.
As quatro perguntas ao dono estão em `docs/decisoes-do-dono.md` (M5-10). Nada disso trava o
desenvolvimento.

**Furo de privacidade achado e fechado (migração 0037).** Puxando o fio da purga apareceu
que a decisão **M5-5 não estava em vigor**: a anonimização de endereço (0031) alcançava só
`trips`, e a cotação guardava **a mesma coordenada exata**, para sempre. Agora a mesma
função anonimiza os dois lados, no mesmo prazo. A imutabilidade da cotação continua:
`SECURITY DEFINER` (nenhum GRANT UPDATE novo para a API) mais exceção estreita por forma no
gatilho — o Cronos provou que a exceção é indispensável reaplicando o gatilho antigo e vendo
a anonimização falhar. Endureci a exceção: ela enumerava as outras colunas uma por uma, e
`id` e qualquer coluna futura ficavam de fora; agora compara a linha inteira menos as sete
da anonimização. Provado no banco que forma imitada com `id` trocado, coluna nova adulterada
ou preço trocado é recusada — as duas primeiras passavam antes.

Conferido por mim: **878 testes / 231 suítes / 0 falhas** em cluster limpo com as 37
migrações, e `npm run check` exit 0.

### Dívida operacional que isto expôs
`trips:anonymize-addresses` e `quotes:purge` existem como comando, mas **nada os agenda** em
produção — não há cron nem job no deploy. O prazo é de 5 anos, então não há nada vencido
hoje; mas a regra só acontece se alguém rodar. É trabalho de DevOps e depende do ambiente do
dono.

## Estado em 02/12/2026 (manhã): a corrida é medida por nós, não pela Mapbox (M5-9)

O dono autorizou a saída do travamento contratual do Mapbox que **não depende da Mapbox**.
`trips.final_distance_m` deixou de copiar o resultado da Directions: agora é medido do
rastro real do motorista (`trip_location_points`, 0028) entre `started_at` e
`completed_at`, e `final_duration_s` é o nosso relógio. **O preço não mudou** — o
passageiro paga o valor acordado na cotação (D-06), provado por teste.

- Migração **0036** (+ rollback): `final_distance_source` (`measured_gps` |
  `insufficient_track` | `implausible_track`), com CHECK que torna impossível no banco
  salvar origem e valor se contradizendo. Regra N23: sem rastro em que confiar, o campo
  fica NULL e a coluna diz por quê.
- Dois defeitos achados na conferência e corrigidos na mesma rodada:
  1. **O teto de 500 km prendia a corrida.** `final_distance_m` tem CHECK
     `BETWEEN 0 AND 500000` na 0027; medindo rastro a soma é livre, e o UPDATE recusado
     abortava a transação, deixando a corrida presa em `in_progress`. A Íris provou
     quebrando a guarda de propósito: o `POST /complete` caiu com 503.
  2. **A precisão do GPS nunca chegava pela rota.** O filtro de 75 m estava documentado e
     nunca agia, porque `POST /v1/driver/locations` gravava `accuracy_m` fixo em NULL.
     Corrigido nas quatro camadas.
- **Causa de (2):** aquela rota não tinha nenhum teste de integração — os testes da trilha
  inserem pontos por SQL direto. Primeiro teste pela porta da frente agora existe, com
  prova por mutação.

Conferido por mim (Atlas), não aceito de relato: **872 testes / 230 suítes / 0 falhas** em
cluster Postgres limpo com as 36 migrações, e `npm run check` exit 0 nos 8 pacotes.

### O que continua em aberto nesta frente
- **Metade da exposição ao Mapbox segue de pé:** `fare_quotes.distance_m/duration_s`
  guardam o resultado da Directions por até 30 dias para sustentar o preço acordado. Caso
  diferente do histórico — ali o número é a base do combinado com o passageiro. Saídas
  ainda não desenhadas.
- **A licença comercial do app do motorista** (ponto (b) do M5-9) continua pendente do dono:
  não é implementação, é conversa com a Mapbox ou leitura jurídica.
- **A distância medida é auto-declarada pelo aparelho do motorista** e hoje não vale
  dinheiro nenhum (o preço vem da cotação e a coluna não é lida em rota nenhuma). Passa a
  valer no dia em que o repasse variável (D-23) ou uma disputa olhar essa coluna — as
  pré-condições estão fora do git, em `docs/privado/`.

## Estado em 01/12/2026 (noite): o caminho crítico do M5 está vencido

O servidor já faz uma corrida inteira de ponta a ponta: recebe o pedido, **escolhe qual
motorista chamar** e em que ordem, espera a resposta, passa para o próximo se recusar,
atribui, e **transmite a posição ao vivo** até terminar.

| Fatia | Entrega | Prova |
|---|---|---|
| **C4** | núcleo da corrida no servidor | auditoria do Órion: 0 crítico, 2 importantes (corrigidos com morte de mutante, `cbeba09`) |
| **C5** | despacho (quem é chamado, em que ordem) | suíte da API **839/839**, 221 suites, rodada pelo Atlas em cluster descartável |
| **C6** | tempo real (posição ao vivo) | o motorista que devolve a corrida **para de receber** — teste explícito |
| **C7** | adaptadores HTTP no api-client | `npm run check` verde nos 8 workspaces; **576/576** no api-client (`4a099ea`) |

**Decisão N23 (Nova), já no contrato:** campo sem fonte de dado vira `'unknown'`/`null`,
nunca um valor com cara de medido. `CategoryQuote` perdeu `pickupEtaS: number` e ganhou
`pickupEtaRangeS: {min,max} | null`. **Faixa de tempo, nunca minuto exato** — escolha do
dono. O cálculo real é a **C5b**, que o dono priorizou e está em andamento.

**O bug que só a suíte inteira acharia:** o barramento de eventos (`jobs/event-bus.ts`)
disparava várias inscrições simultâneas na MESMA conexão; se o fechamento chegasse no
meio, o processo travava **para sempre, sem erro nenhum** (exit 124 em 40 min, sem saída).
Existia desde sempre e nunca aparecera porque ninguém havia assinado mais de um canal — e
o aviso saía em todo log, lido como ruído. Duas lições: **suíte inteira acha o que arquivo
isolado esconde**, e **aviso recorrente em log é defeito esperando hora**.

**Dívidas declaradas, não escondidas:** a C5 não teve prova por mutação (as outras
tiveram); o C7 não tem prova contra Postgres/API real; `rate()` e `share()` seguem sem
rota no servidor. Os quatro "importantes" do Órion sobre C5+C6 estão registrados — um
deles é a pré-condição de privacidade de uma categoria que já nasce desligada.

**Fechado depois, na madrugada de 02/12:** C5b (disponibilidade e faixa de tempo),
**na tela** (decisão M5-8 completa, não só no servidor); a atribuição obrigatória do
Mapbox; o endurecimento do canal de localização que a auditoria da C5b achou; e um
"flake" de três rodadas que era defeito determinístico de 1 em 16. Suíte em 852/852.

**Próximo:** C8 em diante. Pendente do dono: a licença do Mapbox (decisão M5-9).

---

## Estado em 01/12/2026 (fim do dia): a Onda 1 e metade da Onda 2 do M5

**Fechado hoje, tudo em `main` com CI verde:**

| Fatia | Entrega | Prova |
|---|---|---|
| **R0** | socket atrás do Traefik | 30 min vivo, 89 pings, sem queda; 3/3 reconexões; sem corte em 180 s ocioso |
| **H0** | pilha de homologação | `hml.vuumbora.com.br` com as flags ligadas e produção recusando, no mesmo minuto |
| **C0 / C0b** | contrato da corrida | api-client 532/532, domain 97/97 |
| **C1 / C2 / C2b** | migrações 0027–0030 | suíte da API **783/783** contra Postgres real, rodada pelo Atlas |
| **C3** | fila e trabalhador | dois processos reais do SO, 40 trabalhos, zero duplicata — com morte de mutante |
| **C9** | P07–P10 do passageiro | **APROVADO** pela Íris clicando, depois de uma reprovação |
| **F06 / F06b** | primeiros APKs Android | dois builds verdes no EAS, 20 min cada |
| **F08** | iOS pronto sem a conta Apple | perfis validados contra o schema oficial |

**Três armadilhas da mesma família, no mesmo dia** — o ambiente não declarando o que
o código espera: `PORT` ausente no Easypanel (502 com o contêiner vivo), `NODE_ENV`
ausente no `eas.json` (nossa própria trava disparando no EAS) e `NODE_ENV` ausente na
fonte injetada dos testes (21 vermelhos no CI). Nos três, o código estava certo.

**Erro de orquestração registrado:** o Atlas repetiu a tarde toda que "não há Postgres
nesta máquina" e empurrou a prova das migrações para o CI. Há Postgres 18 instalado, e
a equipe já usava. Resultado: a C2 foi para o `main` sem ninguém rodar nada, e quem
achou o bug da FK foi o Vega, por acaso.

**Próximo:** C4 (corrida no servidor) é o caminho crítico e destrava C5 e C6.

---

## Estado em 01/12/2026: dívidas curtas fechadas e o M5 começou

**PP-8 fechado (`284ecef`), o último item solto da Etapa 3.** `locationPort.ts` do passageiro usa o `expo-location` de
verdade (antes só respondia `unavailable`): permissão lida sem perguntar, posição guardada de até 60 s na leitura
automática, prazo manual de 10 s, os quatro estados do contrato. "Copiar número" da P14 saiu de "só web" com o
`expo-clipboard` atrás do `clipboardPort` (porta com versão web). Íris APROVADO com **mutação de prova** e leitura real
da área de transferência em Chromium. **Sem prova:** GPS em aparelho — os 4 estados da P03 ficam para o build do F06.

**M5 (S4) desenhado pela Nova: [`docs/plano-m5.md`](docs/plano-m5.md)** — 17 fatias (R0, H0, C0 a C15), caminho crítico
C1 → C3 → C4 → C5 → C8. A garantia de **zero atribuição dupla fica no banco**, não no código: quatro índices únicos
parciais (uma oferta pendente por corrida, uma por motorista, uma corrida ativa por motorista e uma por passageiro),
aceite em dois `UPDATE` condicionais na mesma transação e gatilho recusando transição fora do grafo. Oferta: uma por vez,
15 s de validade, 3 min de busca.

**Decisões técnicas ratificadas pelo Atlas em 01/12:**
- **N12 — `LISTEN/NOTIFY` do Postgres no lugar do Redis** (revisa o §13.2 do `plano-sistema.md`). O argumento antigo era
  "o Redis já entra pelo pub/sub"; a Nova conferiu o `package.json` e isso **nunca virou código**. O `NOTIFY` é
  transacional (o aviso nunca chega antes da verdade) e não acrescenta peça nova. Gatilho escrito para trazer o Redis:
  p95 do aviso ao socket > 200 ms, ou > 1.000 motoristas online, ou segunda máquina de API — barato porque passa por uma
  porta `EventBus` com um adaptador só.
- **N18 — `in_progress → cancelled` só para admin/sistema.** Lacuna da F08: corrida travada em andamento bloqueava o
  passageiro para sempre (`active_trip_exists`). A cobrança nesse caso é do M6.
- **N19 — chegada/conclusão longe do ponto não bloqueiam no M5**: a distância vai para `trip_events.metadata` como sinal
  de risco. Bloquear com GPS ruim em rua estreita trancaria a corrida. Dívida consciente.

**Tempo real:** WebSocket **só** servidor → app; todo comando por REST com `Idempotency-Key`; posição sobe por HTTP em
lote com fila persistente no aparelho (a trilha não ganha buraco por queda de rede — só se o Android matar a captura,
que é o risco R1 e é o que o critério de campo mede).

**A conferir (a Nova marcou como lembrança, não fato):** limite da Matrix do Mapbox (~60/min), corte de conexão ociosa da
Cloudflare (~100 s) e se o serviço em primeiro plano do Android dispensa a permissão de localização em segundo plano.

## Estado em 30/11/2026: a fila da equipe esvaziou — o projeto espera o dono

**Cinco missões fechadas hoje, todas com veredito APROVADO da Íris e nenhuma reprovação na primeira passada** (diferente
da média de 1 a 2 reprovações por fatia que motivou a pausa de 27/11):

| Missão | Prova | Commit |
|---|---|---|
| Portão: sonda de foco e sem-rede | autoteste provando os dois lados, portão numa tela real | `2d2600b` |
| Design system: ressalvas da Íris | 140/140 no Windows com prova de mutação, aria no DOM, 36 combinações no portão | `88607b1` |
| G-22: anel de foco do campo de busca | contraste de 1,21:1 para 11,44:1 por pixel real, Chromium e WebKit | `e175619` |
| F09 onda 6: painel admin (A01 a A07) | 3 larguras, padrão e sem-rede, FilterTabs com WAI-ARIA e teclado | já na main (`84038df`, `e379c4a`) |
| M4 G2-G4: preço, busca, área e cotação | 711/711 em Postgres do zero (0001 a 0026); teto do Mapbox e cache desligado provados AO VIVO | já na main (`fd1bf40`, `1023f1f`) |

O trabalho que a pausa deixou sem commit (Vulcano no portão, Lyra no design system) estava **completo e correto** no disco;
faltava só executar e provar. Nada foi perdido.

**Achados reais que a rodada expôs (não eram conhecidos antes):**
- `accessibilityState` com `selected`/`checked`/`busy` **nunca** chega a `aria-*` no react-native-web — é código morto na
  biblioteca. Toda a dívida de aria do projeto (abas, estrelas, interruptor, opções) tem essa causa raiz única.
- O teste novo do `useNetworkStatus` quebrava 100% no Windows e passava no CI (ubuntu): URL de stub sem letra de unidade
  **e** o `tsx` lendo o arquivo pelo nome em disco, não pela `source` do `registerHooks`.
- Contraste de anel **só** se mede por pixel real do screenshot; `getComputedStyle` subindo ancestrais dá número errado
  (deu 9,44:1 onde o certo era 11,44:1).
- **O portão não cobre o painel admin** — `screens.config.mjs` só tem telas Expo. A onda 6 foi validada reaproveitando os
  módulos de sonda num harness Playwright. Virou missão própria, na fila.

**Disco:** liberados ~11 GB (26 livres, 95%). O problema não eram as worktrees: das 26 pastas, só 2 estavam registradas no
`git worktree list` — o resto eram cópias soltas e bancos de teste em scratchpad de sessão antiga.

**O painel de tarefas caiu por alguns minutos à tarde** (conexão aceita, sem resposta) e voltou sozinho. O `quadro.mjs`
recusou gravar só local, por desenho, então nada divergiu.

**Missões abertas (3) e o gargalo:**
- **F06** build Android — espera o dono criar a conta Expo (~15 min). Parada há ~192 h.
- **F05c** antes de abrir o cadastro — espera o dono: trocar os 3 segredos e ativar o papel restrito num deploy só
  (~20 min), SMTP do domínio (~30 min), textos legais com o advogado. Parada há ~180 h.
- **Portão não cobre o painel admin** — anda sem o dono, é a única que sobrou na fila da equipe.

**Consequência, para a revisão de desempenho:** depois dessa última missão, **não sobra nada que o Atlas possa delegar**.
O M2 não fecha sem os dois itens do dono, e o M5 (núcleo da corrida, o maior bloco) depende do build Android para ser
testado em aparelho. Os ~35 minutos de computador do dono valem hoje mais que qualquer delegação.

## Estado em 27/11/2026 (noite): pausado pelo dono para revisar o desempenho

**Entrou na main hoje (até `dcb5eed`), cada fatia com veredito da Íris e, quando há segurança, revisão do Órion:**
onda 4 (a corrida, com PIN de embarque e Ligar 190), M3 inteiro no servidor (migrações 0024 a 0026, armazenamento,
rotas do motorista e da revisão, rotina de vencimento), telas de cadastro e documentos do motorista (D6), fila de revisão
no painel (D7), busca com pino e cotação do passageiro (G6), preço, busca e cotação no servidor (G2 a G4, com teto diário
de gasto no Mapbox), dívidas de acessibilidade e rede do design system, onda 6 do painel admin, módulos nativos de câmera,
arquivo e localização, patches do Expo, cronograma (`docs/cronograma.md`) e galeria de telas para o dono
(https://claude.ai/artifact/L7o7s7K4yHBiDQAFGFnPcD).

**Produção:** papel restrito `vuumbora_api` ativo, migrações até 0026, `RUN_MIGRATIONS_ON_BOOT=false`. Adiado pelo dono:
`ADMIN_TOTP_ENCRYPTION_KEY` (ainda o antigo), conferir `AUTH_JWT_SECRET`, refazer o 2FA, SMTP, textos legais.

**Interrompido pela pausa (trabalho parcial em disco, sem commit):** Íris validando a onda 6 do painel e a G2-G4 (a suíte da
API já tinha dado 709/709); Vulcano consertando a sonda de foco e o sem-rede da ferramenta; Lyra nas ressalvas do design
system (anel sob a sombra do rodapé, teste do `useNetworkStatus`, StarRating, OnlineToggle, scroll-padding). Antes de
retomar, conferir `git status` e as worktrees de QA no scratchpad (apagar as que sobraram: o disco anda perto do limite).

**Para a revisão de desempenho pedida pelo dono:** as fatias desta sessão passaram, em média, por 1 a 2 reprovações da Íris
antes de aprovar (onda 4 duas vezes, D7, G6), cada rodada de QA leva de 20 a 50 min (cópia limpa + npm ci + Metro + portão),
o relatório da Íris ficou preso na entrega duas vezes, e o limite de 5 horas parou 4 agentes de uma vez.

## Estado em 23/11/2026 (madrugada): S1 EM PRODUÇÃO e onda 5 na main

**Produção (publicada pelo dono em 22-23/11, conferida por `tools/producao/verificar-pos-deploy.mjs`):**
- API do S1 no ar com as migrações 0010-0023 aplicadas no boot, `REQUIRE_SECRETS=true`. `/healthz` 200;
  `/v1/legal/current` 503 `consent_unavailable` (esperado: textos legais ainda não publicados).
- Painel admin publicado a partir da main; admin de produção criado (`create-admin` + `reissue-2fa-enrollment`) e
  login do dono com 2FA funcionando. Banco só com dados de teste (o dono dispensou backup antes da publicação).
- Falta antes de abrir o cadastro (missão **F05c**): trocar os três segredos gerados na conversa (o dono adiou; refazer
  o 2FA junto), ativar o papel restrito `vuumbora_api` (scripts `ativar-papel-api.mjs`/`conferir-papel-api.mjs`, na main
  desde `ef4a5d0`; trocar `DATABASE_URL` e `RUN_MIGRATIONS_ON_BOOT=false` no MESMO salvamento), SMTP do domínio, textos
  legais revisados pelo advogado + `legal:publish`, Let's Encrypt do `painel.` (ainda autoassinado), desligar o
  Web Analytics da Cloudflare no `admin.` (a CSP já bloqueia o beacon) e o favicon do painel (404).

**Main em `a280d81`:** expo-dev-client (`aaa6fcc`), scripts do papel restrito (`ef4a5d0`) e **onda 5 do padrão premium**
nos dois apps (P11, P13, P14, M12, M13, M14; abas reais do motorista sem "Ganhos"; exclusão de conta real pelos dois
apps). Íris APROVADO em `a280d81` depois de reprovar o WhatsApp do motorista com um 9 a mais; agora
`scripts/check-support-channels.mjs` roda no `npm run check`.

**Pendências abertas pela onda 5** (detalhe em `docs/fichas-de-tela/README.md`): `me()` sem e-mail/telefone;
`deleteAccount` sem checar corrida ativa (resolver no S4); `expo-location` e `expo-clipboard` (PP-8); `BottomTabBar`
sem `aria-selected` no react-native-web (design system).

**Próximos passos:** F06 (build Android) espera só a conta Expo do dono. Onda 4 (corrida, PP-10 rota única) e onda 6
(painel pelo portão). Decisões do dono ainda abertas: tarifa (simulador entregue), gateway, textos legais e seguro
(advogado), conta Google Play.

## S1 (fundação do backend) e fecho do Admin v0 — NO REPOSITÓRIO, NÃO PUBLICADO (21/11/2026)

Tudo abaixo está commitado e enviado para `origin/main`. **A API e as
migrações não foram publicadas**: nenhuma migração rodou em produção e nenhuma
variável nova foi criada no Easypanel. O painel e o site foram republicados em
21/11/2026 (ver "Situação em produção" mais abaixo). As migrações 0010–0020 e o código novo **só podem ir
juntos** (o cadastro dos apps depende da 0019 e do código que envia a data de
nascimento).

**O que entrou**
- **Banco (0010–0020):** contas separadas (passageiro/motorista), credenciais,
  dispositivos, renovação rotativa com revogação de família, códigos de e-mail,
  `access_log`, 2FA do admin, SMTP do painel, trilha de auditoria inviolável,
  papel de banco com privilégio mínimo, idade mínima (18) e registro de aceite.
- **API:** `/v1/auth/*` (cadastro, verificação de e-mail com senha, login,
  renovação, logout, esqueci/redefinir senha) e, no admin, 2FA (TOTP, código de
  ativação, senha atual), configuração de SMTP com step-up. Atraso progressivo
  no login em vez de bloqueio duro. Log sem dado pessoal e sem `err.message`.
- **Painel:** telas do 2FA, tela "E-mail" (só dono), cabeçalhos de segurança
  (CSP etc.) e correção do foco em todos os diálogos.
- **CI e backup:** `.github/workflows/ci.yml` (rodou no GitHub em 21/11/2026:
  os 4 jobs passaram no `ff7af13`), backup cifrado com restauração provada,
  guias de produção e de emergência.

**Provado:** 255/255 testes da API em Postgres 18 recriado do zero (duas
vezes). **Íris, passada final: APROVADO** sobre `ff7af13`
(`docs/veredito-iris-s1-final.md`): banco do zero, 255/255, tela "E-mail" em
Chromium, WebKit e Firefox, CI verde. **Órion, três rodadas, 0 críticos**; a
rodada 3 (`docs/revisao-seguranca-s1-rodada3.md`) deixou 1 alto (A-1, teto de
concorrência do bcrypt), 5 médios e 7 baixos, em correção (A-1, B-1 e M-3 já
delegados; M-1, M-2 e M-5 dependem de decisão do dono).
**Não provado:** SMTP real com TLS; SPF/DKIM; imagem Docker (o `nginx -t` dos
dois `nginx.conf` entrou no CI); leitor de tela; aparelho físico; produção
(papel restrito, proxy, `TRUST_PROXY`).

**Decisões do dono (21/11/2026, em `docs/decisoes-do-dono.md`):** contas
separadas; e-mail verificado obrigatório; recuperação só por e-mail; e-mail
repetido avisa que já existe; SMTP do próprio domínio, configurado no painel;
bloqueio de 15 min do código do 2FA aceito, com procedimento de emergência;
atraso progressivo no login; sem CAPTCHA por enquanto; idade mínima 18 anos;
IP em claro na auditoria do admin. **Apps em React Native para Android e iOS**
(registrado em `docs/decisoes-do-dono.md`; confirma a base Expo que já existe,
e deixa a decisão 17, contas de loja da Apple e do Google, como bloqueio de iPhone real).

**Decisões em aberto (do dono)**
- Textos e versões dos Termos de Uso e da Política de Privacidade (o cadastro
  responde 503 sem `AUTH_TERMS_VERSION`/`AUTH_PRIVACY_VERSION`); documento
  único ou separado para motorista; prazo de guarda do hash do IP de aceite.
- Unicidade do e-mail por tipo de conta (hipótese em uso) e regra de 29/02.
- Taxa da plataforma (cortes exatos), gateway com split, cidade, orçamento e
  prazo: ver `docs/plano-sistema.md` §14.

**Situação em produção (21/11/2026, conferida por curl, só leitura):**
- **Site (`www`)**: `nginx.conf` novo no ar e correto. HSTS (max-age=300) uma
  só vez, nosniff, Referrer-Policy e X-Frame-Options também na home, no CSS e
  no `/healthz`; `.js` inexistente dá 404. A Cloudflare reescreve o `max-age` do
  CSS e do 404 para 14400 (4 h); o `?v=hash` dos links evita CSS velho.
- **Painel (`admin`)**: `nginx.conf` novo no ar (CSP, HSTS uma vez, demais
  cabeçalhos) e é o **código do S1**.
- **API: ainda a antiga** (`GET /v1/auth/me` = 404). **Problema:** o painel do
  S1 não conclui o login contra a API antiga (a resposta não traz `status`).
  **Decisão do Atlas (dono: "você decide"): reverter o painel agora** para a
  branch `producao-admin-estavel` (`f79b0fe`, o Admin v0 que combina com a API de
  produção; o `da9db50` NÃO serve, aprovar e recusar dão 404 na API de hoje) e
  **publicar API e painel juntos, uma vez**, depois das correções A-1, B-1 e M-3
  e da nova checagem. Roteiro e tabela de compatibilidade em
  `docs/producao-passo-a-passo-dono.md`. Não é consequência do nginx: é o painel
  novo contra a API antiga.
- **Correção estrutural do painel (Lyra, 21/11):** o painel agora **falha
  fechado**: resposta de login fora dos três `status` conhecidos nunca autentica
  e mostra "Este painel e a API estão em versões diferentes", sem criar sessão
  (validadores em `apps/admin/src/api/authResponses.ts`). Provado em navegador
  contra servidor falso; conferi por leitura que os campos batem com o código
  da API do S1. **Falta a Íris provar contra a API real do S1 antes de
  publicar.** Backlog: aplicar o mesmo validador a `driverApplications`,
  `emailSettings` e `twoFactor`, que ainda assumem o tipo da resposta.
- Observação menor, **corrigida no `main` (`ca9e6c1`) e válida no próximo deploy
  do painel**: um `.js` inexistente na raiz do painel respondia 200 com HTML
  (fallback de SPA); agora dá 404.

**Pendente para publicar (ordem em `docs/producao-passo-a-passo-dono.md` e
`docs/publicar-o-backend.md`)**
- Variáveis: `AUTH_PEPPER`, `AUTH_JWT_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY`,
  `TRUST_PROXY=1`, `ADMIN_ALLOWED_ORIGINS`, versões dos documentos; depois
  `REQUIRE_SECRETS=true`.
- Duas credenciais de banco (`MIGRATION_DATABASE_URL` fora do contêiner da API),
  `ativar-papel-api.sql`, migração por tarefa de operador, retenção agendada.
- HTTPS e firewall do painel do Easypanel, bucket e serviço de backup, monitor
  externo, admin de produção (com código de ativação do 2FA).
- Preencher a tela "E-mail" e conferir SPF, DKIM e DMARC do domínio.
- Achados do Órion ainda abertos (rodada 2): I-8 parcial (HSTS no proxy),
  S-3 (usuário SMTP em claro na auditoria) e demais sugestões.
- Apps móveis (quando forem ligados à API): serializar a renovação do token,
  porque duas renovações simultâneas com o mesmo token derrubam a sessão.

## Estado em 22/11/2026 (noite): o que entrou desde a tarde

- **F07 completa**: tela de usuários e papéis do painel (`77a6315`), com a correção do 403 da senha errada no step-up
  (`21e0905`). Íris aprovou contra API e Postgres reais, com contas de teste autorizadas pelo dono.
- **F08 e F08b**: contratos da corrida com os ajustes R1 a R8 da Nova (`f753c75`); a corrida do passageiro roda sobre o
  adaptador mock, e a Home mostra só as categorias da cotação (`b171c87`). Embarque e destino na oferta só pelo bairro
  (decisões do dono). Íris 39/39, com mutação de prova.
- **F03 completa**: a rede estática pega o login do admin fora do pool (`b9fb483`).
- **Padrão premium**: ondas 0, 1 e 2 na main, todas aprovadas no portão. Notas: P01 8, P02a 8, P02b 7, P03 9, P04 8, M01 8,
  M02 8, M05 9 (era 4), perfil provisório do motorista 8. O botão do cadastro do passageiro ficou fixo no rodapé (`05c6a34`).
- **Ferramenta do portão**: captura pelo Metro vivo, sonda de contraste que compõe fundos translúcidos e login automático nas
  telas protegidas (`b046474`).
- **Em andamento**: ressalvas da onda 2 (endereço em 2 linhas, atalhos da Home, estado sem aprovação do motorista) e a sonda
  de geometria com overflow hidden.
- **Próximas ondas** (`docs/fichas-de-tela/README.md`): onda 3, pedido (P05, P06, P07). A onda 4 (corrida) depende do
  Mapbox nativo e do S4.
- **Esperando o dono**: F05 (publicação) e F06 (Android). As decisões abertas de categoria (D-08 Motorista mulher, D-09 Pet
  e Entrega) seguem com as categorias ocultas.

## Estado em 22/11/2026 (tarde): plano mestre em execução, toda fatia passa pelo painel

**Processo:** cada fatia vira commit candidato numa branch `fatia/<id>` com CI. Ela só entra na `main` por merge que preserva o
SHA validado, depois da Íris (QA em cópia limpa) e, quando toca segurança, do Órion. Achado de segurança aberto fica em
`docs/privado/` (repositório público). Teto de cerca de 4 agentes simultâneos: 7 em paralelo estouraram o limite de uso da conta.

**Na `main` hoje:**
- **F01** (QA e segurança pós-M1): Íris passada 6 APROVADO; Órion 3d sem crítico nem alto, alto da 3c resolvido.
- **F11 + F03 + F01-M1** (`db821a3`): exclusão de conta (migração 0022), access_log 180 dias, retenção de candidatura e lista de
  espera (180 dias provisório, espera o advogado), IP fora dos logs, limite próprio de legal/current e auth/me. Íris passada 7
  APROVADO, Órion 3e sem achado.
- **F02** (`b9b4cfa`): apps em modo http em preview e production; simulação só em development, por troca de módulo no build; CI
  com export real de produção, marcador do mock ausente e 3 controles negativos. Íris passada 8 APROVADO (apps de verdade contra
  API e Postgres reais); Órion 3f, o médio foi corrigido em `35233d8`, e o 3c-B3 fechou.
- **F07 backend** (`7687c00`): usuários e papéis do painel (só dono, senha em toda mutação, senha + TOTP para dono e financeiro,
  último dono protegido, sessão derrubada na troca de papel), migração 0023 (escrita estreita em admin_users, classificada
  PARCIAL pelo Órion e aceita com o TOTP), limite próprio em toda rota com teste de inventário. Íris passada 9 e delta APROVADO.
- **F10** (`9ed6865`): 86/100 endereços de Natal no Mapbox; o plano alternativo (POIs próprios e pino com confirmação) é escopo do
  M4. PostGIS não está na imagem do banco.
- Ferramenta do portão de qualidade (`tools/qualidade-tela`, captura pelo Metro vivo desde `daeabf9`).
- Decisões do dono de hoje: papéis do painel aprovados; embarque na oferta só pelo bairro.

**Candidatas fora da `main`:**
- `fatia/f09-onda0` (`a03961e`): tokens, dependências e componentes C-01 a C-17. O portão reprovou pelo logo; logo e cabeçalho de
  login foram corrigidos, e a Íris está reabrindo o portão.
- `fatia/f08-v2` (`c5f8fa0`): contratos da corrida. A Nova pediu os ajustes R1 a R8, que esperam a decisão do dono sobre o destino
  na oferta.
- `fatia/f07b` (`bfba646`): tela de usuários do painel. A QA contra a API real espera o dono autorizar contas de admin de teste
  (o sistema de permissão bloqueou a Lyra).

**Esperando o dono:** F05 (publicação: data, segredos, SMTP; o roteiro agora inclui as migrações 0022 e 0023), F06 (conta Expo e
identificadores), destino na oferta, contas de admin de teste, limpeza de ~20 GB de pastas temporárias (disco a 99%), 3c-M1.

**Marco 2:** todas as fatias que dependiam da squad (F01, F02, F03, F04 em rascunho) estão prontas. Faltam F05 e F06, do dono.

## Estado em 22/11/2026 (madrugada)

- **Íris, passada 5: APROVADO** sobre `6a3ff24` (`docs/veredito-iris-s1-passada-5.md`): CI 4/4; suíte 384/384 em 5 de 5; o
  `bcrypt-ceiling` 120/120 em 6 condições (os mutantes dela morrem); teste do gate com 5 formas escondidas fechadas; B2, anel de
  foco, A3 e B-6 nos três navegadores; nenhum token em `localStorage`, `sessionStorage`, cookie, IndexedDB ou Cache Storage.
  **Marco 1 fechado: backend e apps prontos em modo de teste.** O que ainda impede publicar o S1 em produção fechada (nada de
  QA): **B4** (modo http dos apps com `EXPO_PUBLIC_API_URL` e TLS; hoje `IDENTITY_MODE` é `mock`); **textos dos Termos e da
  Política** (arquivo hospedado, `LEGAL_DOCUMENTS_BASE_URL` e a primeira versão no catálogo; sem isso o cadastro responde 503);
  **migrações 0010 a 0021, API e painel juntos** (hoje a produção é a API antiga com painel incompatível); Docker, `TRUST_PROXY`,
  papel restrito e SMTP com TLS, SPF e DKIM sem prova; para loja, EAS e as contas Apple e Google. Backlog da Íris: Q1 a Q3
  (testes do pool e do gate), **Q4** (`LinkButton` `role=link` não ativa por Enter nem Espaço no web), Q5 (Home do motorista, na
  M04), Q6 (outliers de 231 a 289 ms no `/healthz`, causa não provada). Rodada curta da Órion sobre o delta pós-3b em andamento.
- **CI verde em `33b2401`** (4 de 4 jobs): o teste do pool de bcrypt foi corrigido de fato (mede uma comparação no próprio
  processo e afirma proporções). **Íris, passada 4: REPROVADO só por 2 defeitos de TESTE** (`docs/veredito-iris-s1-passada-4.md`),
  com o código de produção provado: M-1 (titular recusado de 21 a 68% para 0%), B-1 e F4 (503 não grava tentativa), B-3, B-4,
  B-5, `api-client` (216/216, SF4 e SF10 agora morrem), B3 do passageiro, e F3 a F12 nos três navegadores. Defeitos: (N1) limite
  absoluto de 200 ms no `/healthz` do `bcrypt-ceiling` falhou 3 de ~107 vezes (223 a 233 ms); (N2) `uniqueEmail()` só é único por
  processo e o `bcrypt-ceiling` falha da 2ª execução no mesmo banco. Correção em andamento (Vega). **`d7e21e1` (B2 do motorista,
  anel de foco do `packages/ui`) ainda NÃO foi validado pela Íris.**
- **B2 no `main` (`d7e21e1`):** identidade do motorista sobre o cliente mock, copy "conta não é cadastro", lock regenerado.
- **A3 (armazenamento seguro e conferência do SHA-256 dos textos)** em andamento depois da passada 4.
- **Íris, passada 2: APROVADO** sobre `79f41d8` (`docs/veredito-iris-s1-passada-2.md`): painel que falha fechado contra a API
  real do S1 (Chromium e Firefox), botão do Firefox, A1 nos dois apps e A2 (114/114 e fluxo real). Duas lacunas de teste do
  `SessionManager` (SF4 e SF10) com os testes prontos para incorporar. **Vale só para esse commit**: o `HEAD` andou depois.
- **Órion, rodada 3b** (`docs/revisao-seguranca-s1-rodada3b.md`): **0 críticos, 0 altos, 4 médios, 9 baixos.** API liberada
  para produção **fechada**. Médios: M-1 (pista de bcrypt sufocável por ~17 a ~35 IPv4 ou 1 bloco IPv6), M-2 (o cliente real não
  manda as versões dos Termos: o cadastro real daria 400), M-3 (perfil de build abre telas de dev por omissão e nada barra
  identidade simulada na loja), M-4 (o `SessionManager` apaga a sessão por status HTTP, sem olhar o `code`).
- **No `main`:** A-1 e B-1, API do M-3 com a migração 0021, A1, A2, B1 (identidade do passageiro sobre o cliente mock), painel
  que falha fechado, `nginx.conf` do admin e do site.
- **Íris, passada 3: REPROVADO** sobre `1707546` (`docs/veredito-iris-s1-passada-3.md`). Motivos: CI vermelho no próprio SHA;
  testes de concorrência frágeis por construção depois do teto do A-1 (a fila do ambiente de teste é menor que o maior disparo
  de 12 requisições); botão "Mostrar senha" some no Firefox (373 px ou menos) e no WebKit (365 px ou menos) porque o `InputCore`
  não tem `minWidth: 0`. **Passou:** migrações 0001 a 0021 do zero, suíte 323/323 em 6 de 6 (inclusive presa a 2 CPUs), M-3 de
  ponta a ponta na API real, A-1 sob carga, guardas de rota e estados de identidade do B1. Correções em andamento (Vega e Lyra).
- **CI vermelho: causa real achada.** O teste do pool de bcrypt falhava na asserção `elapsed > 800` ("o trabalho de bcrypt tem
  que ter acontecido de verdade", 769 ms no runner): um piso fixo que depende da velocidade da CPU. **O diagnóstico que
  registrei antes (contenção de CPU, 2 threads num runner de 2 vCPUs) estava errado**, e o ajuste de `148dc8d` mexeu na
  asserção errada. Correção com a Vega (medir uma comparação no próprio processo e afirmar relações, não pisos fixos). O CI agora
  publica o bloco do erro em TAP. Um commit meu levou de carona uma remoção staged da Lyra e quebrou o
  `check`; corrigido em `0f6417a`. Regra nova: conferir `git diff --cached` antes de todo commit.
- **Produção:** API **antiga** e painel do S1 incompatível com ela. Reverter o painel para `producao-admin-estavel` (ação do dono,
  roteiro no guia) ou publicar API e painel juntos.
- **Próxima leva:** M-2 e M-4 no `api-client` mais as lacunas SF4 e SF10; M-1, B-1 a B-5 na API; M-3 do perfil de build e B-9 no
  painel; guias de produção e `eas.json`; depois B2 (identidade do motorista) e A3 (armazenamento seguro).

## Apps — estado real e plano (21/11/2026)

**Fonte: [`docs/plano-apps-execucao.md`](docs/plano-apps-execucao.md)** (Nova, com
18 fatias em 5 blocos). O bloco "Estado atual (2026-11-18)" mais abaixo está
**defasado**: o app do passageiro tem cerca de 18 telas de protótipo e o do
motorista é só esqueleto, mas **nenhum app fala com a API** (zero import de
`@vuumbora/api-client`, zero `fetch`): "tela pronta" aqui é desenho navegável.
Decisão do dono: React Native para Android e iOS.
**Em andamento:** A1 (higiene e rotas protegidas, Lyra) e A2 (identidade e
renovação de token em voo único no `api-client`, Vega). **Depois:** A5, telas de
identidade (B1/B2), versões dos Termos (B3). **Do dono:** conta Apple
Developer (empresa pede D-U-N-S), conta Expo, Google Play, textos legais.

## Admin v0 — ENTREGUE E APROVADO (20/11/2026)

Primeira fatia do painel da plataforma (fase **S2** do plano). Commits
`f4aece3` a `f79b0fe`, publicados. **Veredito da Íris: APROVADO**, provado
com API real e papéis reais — não com dado de demonstração.

**No ar em `https://admin.vuumbora.com.br`**, publicado pelo Easypanel a
partir de `apps/admin/Dockerfile` (serviço `vuumbora-admin`). Login no padrão
premium do ModaShop, com a logomarca oficial e a paleta só-escura do VuumBora
(decisão 8 em `docs/decisoes-do-dono.md`).

**O que existe agora:** `apps/admin` (React + Vite + Tailwind v4) com login,
lista e detalhe das candidaturas de motorista vindas do site, busca, filtro e
paginação; e no `apps/api` o login de administrador por cookie httpOnly,
cinco papéis com autorização por rota, teto absoluto de sessão e auditoria de
toda leitura. Migrações `0003`–`0007`.

**Decisões do dono que entraram:** papéis por setor (`dono`, `operacao`,
`revisor_documentos`, `financeiro`, `suporte` — matriz em
`docs/decisoes-do-dono.md`); painel no mesmo servidor, em
**`admin.vuumbora.com.br`**; casca no padrão do painel do ModaShop com a
paleta e a tipografia do VuumBora.

**Só leitura.** Aprovar e recusar candidatura é a fatia seguinte, com motivo
obrigatório, auditoria e token de CSRF.

### Três bugs reais encontrados e corrigidos (causa, não sintoma)
- **Dado pessoal vazando no log:** o pino gravava a query string inteira, e a
  busca é por nome/e-mail/telefone de candidato. Corrigido no nível do
  serviço — nenhuma query futura é segura por padrão. A Íris provou por
  mutação: removeu a correção, viu vazar de novo, recolocou.
- **Paginação perdia linha** quando duas candidaturas tinham `created_at`
  idêntico ao microssegundo (`Date` do JS trunca para milissegundo).
- **Foco escapava das sobreposições:** a gaveta do celular era desenhada
  antes de `header`+`main`, e **quem decide a ordem do Tab é a ordem do
  documento**, não a posição visual. A paleta de comandos tinha o mesmo
  defeito pelo Shift+Tab — só apareceu porque se testou os dois sentidos.

### Pendente antes de abrir documentos e financeiro
- **Infra (Vulcano):** separar a credencial de banco e revogar alteração e
  exclusão em `admin_audit_log` — hoje a trilha é inviolável pelo código, não
  pelo banco; HTTPS no painel do Easypanel; backup externo testado; criar o
  admin de produção; `admin.vuumbora.com.br` em `ALLOWED_ORIGINS`.
- **Segundo fator** de autenticação e **token de CSRF** (este último junto da
  primeira ação que aprova ou recusa alguém).
- Saneamento de `err.message` no log de requisição rejeitada.

## Plano do sistema real — escrito em 20/11/2026

O site de pré-lançamento está no ar e a Fase 1 dele está fechada. O passo
seguinte — **o sistema de verdade** (os dois apps, o painel admin, o backend
transacional e a infra) — foi planejado de ponta a ponta e vive em:

> **[`docs/plano-sistema.md`](docs/plano-sistema.md)** — plano consolidado,
> **fonte de verdade**: escopo MVP × pós-MVP, arquitetura e stack justificada,
> modelo de dados, contratos de API, fases S0 a S9 com critério de aceite,
> matriz de funcionalidades por perfil, riscos, custo e decisões em aberto.

Anexos com o detalhe: [`docs/plano-sistema-arquitetura.md`](docs/plano-sistema-arquitetura.md)
(Nova) e [`docs/plano-sistema-dados.md`](docs/plano-sistema-dados.md) (Cronos).

**O `PLANO.md` continua valendo** para o protótipo navegável (fases 1 a 3) e
roda em paralelo até a fase S4, quando os apps trocam o adaptador `mock` pelo
`http`. Onde os dois falarem do mesmo assunto, vale o `plano-sistema.md`.

**Começo recomendado: S0** (congelar contratos). Nada foi implementado.

**Novidades de produto de 20/11/2026, já incorporadas ao plano:** as cinco
categorias de lançamento (VuumBora, Conforto, Motorista mulher, Entrega, Pet;
moto fora, sem data) e a funcionalidade **motorista favorito** — o passageiro
escolhe um favorito, que recebe oferta exclusiva de 15 s antes de a corrida ir
para a fila normal.

**Pendente no site, pedido pelo dono e ainda não feito:** acrescentar o cartão
de *motorista favorito* na seção de categorias e criar os ícones dos cartões.

## Estado atual (2026-11-18)

**Fase 0 — Fundação: scaffold criado, sem dependências instaladas.**

- Monorepo npm workspaces: `apps/passenger`, `apps/driver`, `packages/{tokens,ui,domain,api-client}`.
- Expo Router nos dois apps (entry `expo-router/entry`, `app/_layout.tsx` + marcador `app/index.tsx`).
- `@vuumbora/tokens` deriva o tema de `VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json` (fonte única).
- Guarda de arquitetura: `npm run check:boundaries` (HEX solto, import cruzado passageiro/motorista).
- Decisões e ambiguidades de produto: `docs/decisions.md`.

### O que foi provado e o que não foi
- Provado: `check:boundaries` passa no repo e falha numa violação de propósito; `tokens`, `domain` e `api-client` passam no `tsc --noEmit` estrito (TS 5.9); a conversão de tokens roda e devolve os valores do JSON.
- **Não provado** (falta `npm install`): typecheck de `ui` e dos apps; Metro resolvendo o JSON fora dos pacotes; `app.config.ts` importando o JSON; o app subindo em emulador.

## Plano em fases

| # | Fase | Dono | Depende de | Entrega |
|---|---|---|---|---|
| 0 | Fundação: arquitetura + scaffold | Nova | — | Feito (este marco) |
| 1 | Instalação e CI | Vulcano | 0 | SDK confirmado (D-07), `npm install`, `npx expo install --fix`, `expo config` e `expo start` nos dois apps, CI com `npm run check` |
| 2 | Paleta validada | Apolo | — (paralela) | JSON de tokens revisado; ícone/splash |
| 3 | Componentes transversais + catálogo | Lyra | 1 (2 desejável) | `@vuumbora/ui` (Etapa A), MockBadge, fontes |
| 4 | Adaptadores mock | Vega | 1 | Adaptadores `mock` das portas do `api-client` |
| 5 | Protótipo Passageiro P01–P14 | Lyra | 3, 4 | Etapa B |
| 6 | Protótipo Motorista M01–M14 | Lyra | 3, 4 | Etapa C (pode rodar em paralelo à 5) |
| 7 | Qualidade | Íris | 5, 6 | Etapa D: testes, a11y, telas pequenas |
| 8 | Contrato de backend | Nova + Cronos + Vega | respostas de produto | Etapa E: API HTTP, modelo de dados |

## Site de pré-lançamento — FASE 1 FECHADA (20/11/2026)

O site está **no ar e captando candidatura de verdade** em
`vuumbora.com.br`. O caminho inteiro foi provado de ponta a ponta:
formulário → API → Postgres, com uma candidatura de teste enviada pelo
navegador no endereço público.

**Um site só.** O Next.js que vivia em `apps/site` foi removido (117
arquivos) e a página estática tomou o lugar dele. Não existe mais "qual é
o site?": é `apps/site/public`, HTML, CSS e JS puros, sem build.

### Infraestrutura (Easypanel)

- **Banco e migrações são automáticos no boot** (`apps/api/src/migrate.ts`):
  a API cria o banco se faltar, espera o Postgres e aplica as migrações
  pendentes sob advisory lock. Não há mais SQL para colar à mão. Provado com
  quatro instâncias subindo ao mesmo tempo contra um PostgreSQL 18 real.
- **API no ar** em `api.vuumbora.com.br`, com certificado válido e CORS
  liberado só para o site. Armadilha anotada: o domínio precisa estar
  cadastrado como `https://` no painel, senão o Let's Encrypt nunca é
  chamado e o navegador recusa a chamada do site (que é https).
- **Publicação aparece na hora.** A Cloudflare sobrescreve o `max-age` do
  nginx por 4 horas em CSS e JS; `scripts/carimbar-assets.mjs` carimba os
  endereços com o hash do conteúdo no build, então cada publicação muda o
  endereço e a Cloudflare não tem como servir o antigo.
- **Versão visível no rodapé**, vinda do `package.json` da raiz, com a data
  real do build (`scripts/gerar-versao.mjs`). Publicar versão nova é mudar
  um número.

### Conteúdo e layout

Ordem da página, montada na sequência das perguntas do visitante: hero com
o formulário → **QUEM SOMOS** → **ONDE ESTAMOS** → motivos → **categorias
de carro** → carrossel → perguntas → simulador. Duas **faixas de respiro**
com as artes do dono em tela cheia quebram os blocos densos.

Direção em `docs/direcao-apresentar-a-marca.md`; revisão final de copy em
`docs/revisao-copy-fase-1.md`.

Regras de texto que valem daqui em diante:
- **"Candidatura" e "cadastro" nunca se trocam** — a primeira existe hoje, o
  segundo abre depois, com as regras.
- "Taxa menor" e "repasse mais rápido" podem, **sem número**, sempre junto do
  compromisso de publicar as regras antes de o cadastro abrir.
- O suporte por pessoa de Natal vale **só para o WhatsApp**.
- As fotos são ilustrativas: nenhum texto, nem o `alt`, pode chamar o modelo
  de "motorista da VuumBora".

### O que continua sem prova

- A imagem Docker nunca foi construída nesta máquina (não há Docker aqui): o
  build no servidor segue sendo o primeiro teste real dela.
- Nada foi aberto em aparelho Android ou iOS real, nem em leitor de tela,
  nem em Safari ou Firefox.
- Dedup por e-mail e normalização de telefone foram provados contra
  PostgreSQL real **local**, não contra o banco de produção.

### Pendências conhecidas do site

- A linha do tempo do ONDE ESTAMOS é **estática abaixo de 900px** — sem o
  desenho progressivo que o desktop tem. Motorista acessa de celular.
- `carrossel-repasse-rapido.jpg` tem texto da arte original cortado na borda
  esquerda. É imagem, não CSS: precisa recortar de novo a partir de
  `Imagens_Site/`.

## Reforma anterior do formulário (19/11/2026)

Reforma do formulário de candidatura e das seções pós-jornada
(`docs/especificacao-formulario-e-secoes.md`, Apolo → Lyra, 19/11/2026).
Duas decisões do dono, resolvidas, não reabrir:
- **Aviso de privacidade resumido no cartão**: uma linha curta visível
  (`<details><summary>`) com o texto literal completo abrindo num clique.
  É o que mantém o cartão inteiro na tela mesmo em notebook baixo
  (1366x768, 1280x720) com a rede de segurança da seção 1.7 da especificação.
- **Rodapé**: a frase "A marca é real, então não existe aviso de marca
  fictícia..." era anotação de bastidor do pacote de design, não texto do
  site — removida. Ficou só "As imagens são ilustrativas." na barra inferior.

## Decisões em aberto (dependem do dono)

**Lista atualizada e priorizada: [`docs/plano-sistema.md`](docs/plano-sistema.md) §14**
— separa as que travam uma fase inteira (orçamento, prazo, gateway, cidade,
agendamento, tarifa) das que só decidem desenho. O que está abaixo é o registro
anterior, mantido por histórico.

Lista completa em `docs/decisions.md` → "Ambiguidades de produto". As que mais pesam para o MVP:
- Login por código (celular) ou senha.
- Uma conta com dois papéis ou contas separadas.
- Métodos de pagamento e existência de carteira.
- Taxa da plataforma/repasse e regras de cancelamento.
- SDK de mapa (D-11) e cidade de lançamento.
- Identificadores de loja (provisório `com.vuumbora.passenger` / `com.vuumbora.driver`).
