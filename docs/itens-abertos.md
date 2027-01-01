# Itens abertos, na ordem de execução

Fila ordenada do projeto, montada pelo Atlas em 03/12/2026 a partir de uma varredura de **todos** os
documentos (`PROGRESSO.md` inteiro, os cinco planos, as decisões, as lacunas jurídicas, os vereditos
da Íris e um grep do código). São **~160 itens**. Cada um tem a fonte em `arquivo:linha`.

**Este arquivo é a fila; o [`PLANO.md`](PLANO.md) é o plano.** Lá estão os marcos, o estado e as suas
ações. Aqui está o detalhe, item por item, na ordem em que se executa.

**Como ler:** 🧑 = só o dono faz · ⚖️ = advogado ou contador · 🏢 = fornecedor · (sem marca) = equipe.
"Fecha" diz o que o bloco entrega. Um bloco só começa quando o de que ele depende acabou.

---

## Bloco 0 — Em voo agora

Nada aqui espera decisão. É o que está nas mãos da equipe neste momento.

| ID | O quê | Estado |
|---|---|---|
| PG-06 | Portão que recusa rota nova sem teste de integração pela porta da frente | Construído e provado (achou as 2 rotas sem teste). **Falta rodar a suíte real depois do meu conserto da guarda de homologação e commitar** |
| CFG-SQL | Migrações 0039 a 0044 da configuração pelo painel, com privilégio por coluna | Cronos rodando contra Postgres real |
| VER-01 | **Conferir os itens marcados "NÃO CONFIRMADO"** | ✅ **FEITO em 03/12.** Dos 19: **11 estavam fechados** e ninguém registrou, 6 seguem abertos (com a prova agora), 2 são indetermináveis a partir do código (PG-28 e PM-01). As 11 linhas falsas saíram da fila |
| ~~PAR-FAKE~~ | **Tirar o dado falso da Home do motorista** | ✅ **FEITO em 03/12.** Junto saiu "Taxa de aceitação" → "Tempo online hoje" (D-17/VI-04), medido de verdade no aparelho |
| VER-02 | Resolver 2 contradições entre documentos: o H0 (pilha de homologação) foi entregue ou é pendência do dono? o HTTPS do `painel.` está no ar ou autoassinado? | Só o dono confirma, olhando o Easypanel |

> **Já resolvido nesta varredura:** o `lacunas-que-faltam.md` afirmava que a exclusão de conta não
> existe. **Existe** (rota, serviço e telas nos dois apps) — corrigido em 03/12, porque isso iria para
> o advogado como informação falsa. O que falta é a regra jurídica.

---

## Bloco 1 — 🧑 Sua primeira hora: destrava o M2 quase inteiro

**O bloco mais importante do projeto.** São ~1 h suas e ele desbloqueia a prova em aparelho, o
cadastro real e metade dos critérios do M2. Enquanto não acontece, a equipe não tem como provar nada
em telefone, e o cadastro responde 503 por desenho.

| ID | O quê | Tempo seu | Fonte |
|---|---|---|---|
| PG-F05c-1 | 🧑 Gerar e colar os 3 segredos (`AUTH_PEPPER`, `AUTH_JWT_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY`) **e a senha do Postgres** | ~20 min | `f05c-o-que-falta-do-dono.md:10` |
| PG-F05c-2 | 🧑 No MESMO deploy: ativar o papel restrito do banco, trocar `DATABASE_URL`, pôr `RUN_MIGRATIONS_ON_BOOT=false` | ~10 min | `f05c-o-que-falta-do-dono.md:11` |
| CR-01 / DD-17 | 🧑 Criar a conta Expo (organização) e disparar o primeiro build Android | ~15 min | `cronograma.md:28` |
| DN-07 | 🧑 Confirmar `com.vuumbora.passenger` / `.driver` **antes** do build (trocar depois exige app novo na loja) | 1 min | `plano-mestre.md:264` |
| PG-F05c-4 | 🧑 Confirmar `BACKUP_PASSPHRASE` preenchida no serviço `vuumbora-backup` | 2 min | `f05c-o-que-falta-do-dono.md:13` |
| PG-F05c-3 | 🧑 Pedir `log_error_verbosity = terse` no Postgres de produção | 2 min | `f05c-o-que-falta-do-dono.md:12` |
| PG-28 / DD-20 | 🧑 HTTPS do `painel.` do Easypanel e firewall do painel. **Indeterminável a partir do código** — estado de TLS de servidor não mora no repositório; só você confirma olhando o Easypanel | ~10 min | `decisoes-do-dono.md:817` |
| PG-29 | 🧑 Desligar o Web Analytics da Cloudflare no `admin.` | 2 min | `PROGRESSO.md:427` |
| PG-08 / PG-09 | 🧑🏢 Conferir o auto-deploy do `vuumbora-backend` e o token sem permissão de commit status (404) | ~10 min | `PROGRESSO.md:108-113` |
| JU-21 | 🧑 Nome do provedor de SMTP, para a seção 5 da privacidade | 1 min | `lacunas-que-faltam.md:79` |
| PG-26 | 🧑 Bucket e serviço de backup externos, com restauração provada **depois** da publicação | fornecedor | `PROGRESSO.md:528-530` |
| PG-25 | 🧑 Monitor externo de disponibilidade (fora do servidor) | fornecedor | `PROGRESSO.md:530` |

**Fecha:** quase todos os 8 critérios do M2. Sobram os da equipe: PG-27 (`TRUST_PROXY` provado),
PG-12, PG-33, PG-34, PG-37, PG-38, e a prova em aparelho (Bloco 5).

---

## Bloco 2 — Configuração pelo painel, fases F0 a F2

Não espera decisão nenhuma. Desenho em [`arquitetura-configuracao-painel.md`](arquitetura-configuracao-painel.md).

| ID | O quê | Depende de |
|---|---|---|
| CFG-F0 | Extrair o step-up do serviço de SMTP para módulo comum; helper de auditoria que mascara segredo por construção | CFG-SQL |
| CFG-F1 | ✅ **FECHADO em 04/12.** Rotas em `438c852`; telas de Despacho (`7a149e8`) e Categorias. Papel, step-up e auditoria valem também pela tela | CFG-F0 |
| CFG-F2 | ✅ **FECHADO em 04/12** (`1c63c49`). Tela de Integrações, os dois botões de teste de conexão e o `GET /v1/admin/settings` agregado existem. O 409 de conflito e o 422 da licença só foram exercitados contra `fetch` falso, não contra a API de verdade | CFG-F0 |
| CFG-BOOT | ✅ **FECHADO em 04/12.** Cache-aside de 15 s em `geo-runtime.ts` e `document-storage-runtime.ts`: mudança pelo painel vale em até 15 s, sem reiniciar. **Exceção que continua aberta:** o processo de despacho lê o valor no boot e só troca ao reiniciar — está escrito na própria tela | CFG-F2 |
| CP1a | ✅ **RESPONDIDA em 03/12**: ligar e desligar categoria **fica no painel**, contra a recomendação do Atlas. A proteção do D-08/D-09 muda de camada: gatilho que exige liberação registrada por admin `dono` | em implementação |
| CP1 / CP2 | 🧑 Perfis `operacao` e `financeiro` podem editar/ver o **resto** da configuração? (recomendação na §7 do desenho) | — |

**Fecha:** mudar parâmetro de operação deixa de exigir deploy. Prepara o M6 inteiro.

---

## Bloco 3 — As pontas soltas do M5 que não dependem de ninguém

O núcleo da corrida fechou em 03/12. Isto é o que ficou declarado como dívida.

| ID | O quê | Fonte |
|---|---|---|
| PG-02 | Adaptador HTTP de `AdminTripPort` (só mock existe) | `PROGRESSO.md:62` |
| ~~PG-03 / CD-02~~ | Rota de **conceder categoria** ao motorista no servidor (adiada de propósito) | ✅ **FEITA em 03/12** (migração `0047`): `GET/POST /v1/admin/drivers/:id/categories[/:slug/grant\|revoke]`, papel `dono`/`operacao`, sem step-up (decisão de caso, não de configuração), revogável, idempotente por resultado — revogar nunca afeta corrida em andamento |
| ~~PG-07~~ | Tela de **alertas de SOS** no painel | ✅ **FEITA em 04/12** (`67301e5`): lista do mais recente ao mais antigo, com corrida, quem acionou e localização — "Sem localização" onde o alerta não tem ponto |
| ~~PG-04~~ / P5-12 | E-mail de aviso do SOS (D-15), e avaliar WhatsApp Cloud API × SMS | ✅ **D-15 FEITA em 03/12**: aviso por e-mail a `dono`/`operacao` via SMTP já existente, em segundo plano — falha de entrega nunca desfaz o alerta gravado. **Segue aberto:** avaliar WhatsApp Cloud API × SMS (P5-12, fora do escopo desta entrega) |
| PG-05 / JU-16 | **Agendar a retenção**: `trips:anonymize-addresses` e `quotes:purge` são script e nada os roda | `PROGRESSO.md:65` |
| PG-17 | Prova por mutação da fatia C5 (despacho) — a única sem | `PROGRESSO.md:277` |
| PG-18 | Prova da C7 (adaptadores HTTP) contra Postgres e API reais | `PROGRESSO.md:278` |
| PG-19 | 4 achados "importantes" do Órion sobre C5+C6, abertos | `PROGRESSO.md:279` |
| PG-23 | **RESOLVIDO** (conferido em 30/12): `deleteAccount` recusa com `active_trip` quando há corrida em andamento | `apps/api/src/services/identity-service.ts` |
| JU-26 | Bloqueio de novas corridas até o aceite dos textos: previsto e **não ligado** | `lacunas-que-faltam.md:89` |
| P5-03 a P5-07 | **Os 4 critérios de carga nunca medidos** (p95 < 2 s, queda de rede de 30 s, favorito que recusa, Motorista mulher sem vazamento) + o arnês de 1.000 pedidos em homologação | `veredito-iris-m5-carga.md` |
| PG-20 / PG-21 | A conferir na documentação: limite real da Matrix do Mapbox (~60/min, de memória) e o corte de conexão ociosa da Cloudflare (~100 s) sobre o WebSocket | `plano-m5.md:378-380` |
| P5-13 a P5-16 | Dívidas conscientes: sem Redis (gatilho escrito), conclusão longe do destino não bloqueia (a chegada passou a bloquear em 01/01/2027), PIN em texto no banco, motorista não bloqueia passageiro | `plano-m5.md:389-390` |
| ~~**A6**~~ | **MAPA REAL nas telas dos apps** | ✅ **FECHADA em 03-04/12.** Passageiro: Home, destino, categoria e corrida. Motorista: M07 e M09 (M06 e M08 seguem sem mapa por decisão de produto). Continua condicionada pela licença do Mapbox (M5-9b) e pelo token sem restrição (PM-07) |
| ~~**VT-01**~~ | **RESOLVIDO em 03/12/2026** (migração `0045` + `PinPicker`): `service_areas` ganhou `center_lat`/`center_lng` — o centro é DECLARADO, com CHECK que o prende dentro da caixa do polígono, e o app abre nele. Medido no navegador pelo fluxo real: o ponto nasce em −5,7945 / −35,2110 (centro de Natal, ruas do Alecrim/Centro na tela), não mais a 8,3 km em zona rural | `0045_add_service_area_center.sql`, `PinPicker.tsx` |
| ~~**VT-02**~~ | **RESOLVIDO em 03/12/2026** (Lyra + Atlas): Home e tela de categoria com mapa real. Dois defeitos achados medindo, não lendo: (1) a Home desenhava um mapa VAZIO (oceano em [0,0]) quando a localização era negada — hoje não cria mapa sem ponto; (2) na tela de categoria nada era desenhado sobre o mapa, porque o pedido chegava com o estilo ainda não pronto e nada reagendava, e porque o `mapboxgl.Marker` estourava dentro do `addTo`. Pontos viraram CAMADA `circle` (igual ao nativo) e o enquadramento respeita a altura real dos balões | `RideRouteMap.web.tsx`, `RouteMapBanner.tsx`, `HomeMapPreview.tsx` |
| **VT-03** | **RESOLVIDO em 30/12:** "Dinheiro" saiu das formas de pagamento de demonstração (decisão **P3**). Com a API real ele já não aparecia: só o pagamento de teste | `apps/passenger/src/data/mockPaymentMethods.ts` |
| **VT-04** | **APURADO em 03/12 (ver `docs/mapbox.md` §Telemetria), falta a DECISÃO do dono.** No web não existe chave para desligar o envio a `events.mapbox.com` (a opção que existiria é do GL JS v3; usamos 2.15 — tentei e não compila). No nativo existe `setTelemetryEnabled(false)`. Nenhuma fonte oficial lida proíbe desligar; os *Product Terms* (PDF de 20/10/2026) **não foram lidos**, o arquivo veio truncado. Obrigação real: em iOS/Android, sem o botão de informação do Mapbox, é preciso oferecer opt-out. **Resta:** declarar o envio na Política de Privacidade (dono + advogado) | Atlas apurou nas fontes oficiais, 03/12 |
| ~~**VT-05**~~ | ✅ **CONFERIDA em 04/12:** a prévia só monta com `?devCenario=aprovado` e "Ficar online" — por isso ninguém tinha visto. **Nenhum defeito nela** | Lyra, 04/12 |
| **A9** | ✅ **Conversa feita em 01/01/2027** (servidor 1.10.0, passageiro 0.7.0, motorista 0.12.0, só no ambiente de teste); falta só a ligação sem mostrar o número. Texto original: "contato mascarado" está no MVP desde o começo e nunca teve fatia. Chat de texto pelo WebSocket que já existe (a ligação mascarada vai para a trilha paralela, é serviço pago à parte) | `paridade-uber-99.md` §4 (A9); `plano-sistema.md` §2 |
| A3, A7, A8, A10 a A13 | As outras lacunas de paridade que são trabalho de equipe — ver `paridade-uber-99.md` §3 grupo (a) | `paridade-uber-99.md` §3 |
| ~~CD-01~~ | M13 "Dados pessoais" do motorista em demonstração | ✅ **FEITO em 04/12** (`8e7db5b`): lê `GET /v1/auth/me` com carregando, erro e sem rede. No caminho apareceu que o `packages/api-client` nunca espelhou o `birthDate` que a API já devolvia — corrigido. **Não provado:** data nula na tela (só no teste de parse) |
| ~~FT-05~~ | ✅ **RESOLVIDO em 30/12:** lista e detalhe do histórico do motorista leem o servidor; período e ordem usam o FIM da corrida. Aprovado pela Íris no navegador com API e banco reais. A mudança na API vale em produção só depois de publicada | `apps/driver/app/(app)/historico.tsx` |

**Fecha:** o M5 menos o teste de campo (Bloco 5).

---

## Bloco 4 — Fechar o M4 (geografia, categorias e preço)

A estrutura existe. Falta uma rota, a precisão dos endereços e **os seus números**.

| ID | O quê | Depende de |
|---|---|---|
| ~~M4-K0~~ | `POST /fare-tables` | ✅ **FEITO em 04/12** (`7301c9f`): as 5 rotas no ar (3 de tarifa + 2 de comissão), papel `dono`, step-up ao publicar, auditoria. 1048/1048 testes, portão de rota ok |
| CR-03 / DZ-06 | 🧑 **Decisão 7** | ✅ **RESPONDIDA em 04/12**: bandeirada R$ 5,00, R$ 2,00/km, R$ 0,40/min, mínima R$ 8,00 (`decisoes-do-dono.md`, seção "Decisão 7"). **Tarifa dinâmica NÃO entra** (não foi mencionada). Fica aberto: o valor da **Conforto** (o dono digita no painel) |
| DD-10 a DD-13 | 🧑 Os cortes da faixa de comissão: dias, corridas, nota; frequência de recálculo; se pode piorar e com quanto aviso; faixa do motorista novo. **A tela já existe e está vazia esperando** (04/12) | CR-03 |
| PG-53 | **NOVO (04/12):** o rótulo da taxa de cancelamento na tela diz "cobrada do passageiro quando ele cancela fora da janela de tolerância" — mas a **decisão 15** (janela sem custo, quem paga, quanto vai ao motorista) **ainda não foi tomada**. O texto descreve uma regra que não existe; revisar quando a decisão 15 chegar | DD-08 |
| ~~P34-02~~ | não havia página de tarifa no painel | ✅ **FEITO em 04/12** (`2cd35ca`): `FareTablesPage` (com simulador) e `PlatformFeesPage` (vazia). Medidas no navegador pelo Atlas: padding 40px, largura inteira, empilha em 390px. Suíte do painel 278 → 313 |
| CR-06 | 86 de 100 endereços de Natal resolvem (abaixo dos 90%) — plano alternativo em `area-de-servico-natal.md` §5 | — |
| PG-47 | PostGIS não está na imagem do banco; revisitar com medição (N7) | 🧑 imagem |
| PM-07 | 🧑 **Restringir o token do Mapbox** por app e domínio — pendente desde 18/11 | — |
| CR-21 | 🧑 Criar a chave secreta do Mapbox do servidor e o alerta de cobrança | — |
| CR-20 / DD-M5-9b | 🧑🏢 Termos do Mapbox: geocodificação permanente, acordo escrito, e se o app do motorista exige licença comercial | — |
| CR-22 | ⚖️ Atualizar a Política §2.4 e §5 (Mapbox nos EUA recebe texto e coordenadas) | CR-20 |
| DD-M5-10, b, c | 🧑⚖️ As 3 perguntas do M5-10 sobre guardar distância, auditoria de preço e se o preço conta como resultado do Mapbox | — |
| CR-19 | 🧑 Confirmar a área atendida (Natal, Parnamirim, São Gonçalo, Macaíba, Extremoz) e os textos das categorias | — |
| DZ-07 | Refazer a conta do PP-12 quando a tarifa sair (tarifa pública + ganho exato permitem estimar o km) | CR-03 |
| FT-01 / FT-03 | Rótulo do valor na oferta e comprovante detalhado dependem da decisão 7 | CR-03 |

**Fecha:** o M4 e, com o Bloco 6, **abrir o cadastro ao público**.

---

## Bloco 5 — 🧑 Prova em aparelho real (depende do Bloco 1)

**Hoje não existe uma única prova em telefone.** Tudo foi emulador, teste automatizado e API real.

| ID | O quê |
|---|---|
| PA-02 | B5: cadastro → código → login → app morto → 15 min em 2º plano → modo avião → sair → esqueci a senha, em Android real |
| P5-02 / CR-07 | 🧑 Teste de campo: 10 corridas em ruas de Natal, dois Android (um com economia de bateria agressiva), duas pessoas, ~1 dia |
| P5-08 | Critério "posição sem buraco > 30 s" nas 10 corridas |
| P5-17 / PG-22 | Risco R1: o Android mata a captura de localização? E o serviço em primeiro plano dispensa a permissão de 2º plano? |
| JU-17 | 🧑⚖️ Localização em segundo plano vai existir? Nenhum texto pode prometer antes |
| VI-03 / VI-07 / PA-08 | Onda 4 e onda 2 nunca verificadas em bundle de produção, WebKit, Firefox, aparelho real, fonte 200%, TalkBack/VoiceOver |
| PA-05 / DN-06 | 🧑 Tolerância a refresh perdido em rede móvel — decidir **com o dado** da B5 |

**Fecha:** o critério 8 do M2 e o teste de campo do M5. É o que transforma "funciona" em "funciona no telefone de uma pessoa real".

---

## Bloco 6 — Fechar o M3 e **abrir o cadastro ao público**

O código está na main e aprovado. O marco não fecha por **um fornecedor e três decisões**.

| ID | O quê | Quem |
|---|---|---|
| CR-02 / P34-01 | **Contratar o armazenamento no Brasil** (Magalu `br-se1` recomendada, ou AWS `sa-east-1`) e criar credencial por prefixo | 🧑 |
| CR-14 / JU-08 | **Procurar a STTU**: lista de documentos exigidos em Natal, com número e data da lei municipal | 🧑 |
| P34-04 | Risco: lista da STTU muito diferente da semente federal pode exigir tipo de arquivo novo | equipe |
| CR-15 / JU-07 | Aprovar o prazo de análise (48 h corridas no código × "2 dias úteis" no plano — divergem) | 🧑 |
| CR-16 | Aprovar os 11 motivos de recusa propostos e a idade máxima do veículo (10 anos, provisório) | 🧑 |
| CR-17 | Aprovar o teto de validade por documento (CNH 10 anos, CRLV 2 anos, antecedentes 1 ano) | 🧑 |
| PG-32 / DN-05 | **ABERTO, confirmado:** rodada 3d registra "PARCIAL, sem mudança" — os números de 22/11 (17%, 55% e 83% de recusa com 30, 60 e 100 origens) continuam válidos, e a decisão continua com você (DN-05). Reavaliar **antes de abrir ao público** | 🧑 |
| ~~PG-11~~ | `DocumentReviewDriverPage` nunca exercitada com motorista e documentos reais | ✅ **FEITA em 04/12 (QA da Íris, APROVADO).** Fluxo real sem atalho de seed: candidatura → aprovação → cadastro → e-mail de verificação capturado de SMTP falso de verdade → onboarding → upload de PNG e PDF reais → revisão pela UI do painel em navegador real (imagem aberta na tela, CRLV aprovado, CNH recusada), capturado em 1440 e 390 |
| PG-48 | **NOVO (04/12):** `DOCUMENT_STORAGE_DRIVER=local` guarda o arquivo só na MEMÓRIA do processo — reiniciar a API apaga os documentos já enviados. Serve para desenvolvimento, **nunca** para homologação com gente de fora enviando documento: quem for homologar precisa do armazenamento de verdade (CR-02) ou de um driver local que escreva em disco | equipe |
| PG-49 | **NOVO (04/12):** o `422 invalid_expires_on` usa a MESMA mensagem para três causas (campo vazio, data já passada, data além do teto do tipo). A Íris entrou com data válida de 2029 e não entendeu a recusa pela mensagem. Fica em `domain/document-review.ts::expiresOnProblem` + `ApproveDocumentDialog.tsx` | equipe |
| PG-35 | Contradição de copy na Home do motorista: "Cadastro em análise" × o compromisso público de 18/11 | equipe |
| PG-F05c-6 | ⚖️ Advogado revisa e aprova os 3 textos; depois a equipe publica | 🧑⚖️ |
| CR-03 | 🧑 **Decisão 7 publicada** — é o gate público do cadastro | 🧑 |
| P34-03 | ⚖️ Prazo de guarda do documento do motorista (hoje guarda enquanto a conta existir) | ⚖️ |

**Fecha:** o M3, e com ele **o compromisso público de 18/11** de abrir o cadastro de motoristas.

---

## Bloco 7 — M6: pagamentos e repasse

A estrutura (F3 e F4) **pode ser construída antes da escolha do gateway**, com adaptador FAKE. Só o
adaptador real (F5) espera.

| ID | O quê | Espera P1? |
|---|---|---|
| ~~CFG-F3~~ | Porta, vocabulário, registro, `gateway-config.ts`, **adaptador FAKE**, rotas e tela de Pagamentos | ✅ **FECHADO em 04/12.** Servidor em `86cab39` (sem migração nova: as tabelas já existiam na 0041), correção da guarda de ambiente em `e01c063`, tela no painel a seguir. Auditado pelo Órion: 0 crítico, 1 importante já corrigido. **Nenhuma cobrança real acontece** — só o FAKE existe, e a tela diz isso ao operador |
| PG-50 ✅ | **FECHADO em 04/12 (1e6fb08): o step-up passou para a frente de tudo, nas duas funções.** Achado do Órion: `saveProviderForAdmin` responde `provider_unknown` / `production_not_allowed_here` ANTES do step-up. Não grava nada sem step-up, mas uma sessão roubada (cookie+CSRF, sem senha nem TOTP) descobre se um provedor existe e se a instância é de produção sem gastar tentativa. Valor baixo hoje: só o FAKE existe | equipe |
| PG-51 ✅ | **FECHADO em 04/12 (1e6fb08): valida magnitude, não tamanho de texto, nos dois domínios.** Achado do Órion: `expectedConfigVersion` com 40 dígitos `9` passa o regex e o `BigInt()` mas estoura o `BIGINT` do Postgres — vira 500 em vez de 400 claro. Não burla concorrência. Vale para TODO `parseExpectedVersion` do painel, não só pagamentos | equipe |
| CFG-F4 | Comissão e taxa de cancelamento versionadas + `POST /fare-tables` (M4-K0) | Não (estrutura) |
| DZ-01 | 🧑🏢 **P1: qual gateway** — pedir proposta à Pagar.me (Flex) e comparar com Mercado Pago; Efí reserva | — |
| DZ-05 | 🧑 Reconferir os preços antes de assinar (a tabela é de 22/11) | DZ-01 |
| DZ-02 | 🧑 P2: quem paga a taxa do gateway (recomendação: a plataforma absorve) | — |
| DZ-04 | 🧑 P5: prazo de recebimento do cartão (14 dias a 4,49% × na hora, +0,5 ponto) | — |
| DZ-03 / CR-23 | ⚖️ P4: validação do contador (4 perguntas prontas no comparativo §8) | — |
| DD-04 | 🧑⚖️ Decisão 6: saque do motorista — frequência, taxa, valor mínimo, prazo | DZ-01 |
| DD-01 / DD-02 / DD-03 | 🧑 Carteira com saldo, transferência entre usuários, indique-e-ganhe com crédito (recomendação: não fazer nenhum dos três) | — |
| DD-08 / CR-15x | 🧑 **Decisão 15**: janela sem custo, multa com motorista a caminho, quanto vai ao motorista | — |
| JU-01 a JU-05 | 🧑⚖️ Quanto a plataforma retém; quando o passageiro é cobrado; prazo de repasse; cobrança com motorista a caminho; penalidades de cancelamento | — |
| CFG-F5 | Adaptador do gateway escolhido, `driver_payment_accounts`, motorista como recebedor | **Sim** |
| CR-08 | M6 propriamente: ledger, webhook idempotente, 200 corridas em sandbox fechando ao centavo | Sim |
| PG-16 | Distância auto-declarada pelo aparelho passa a valer dinheiro no repasse variável (D-23) | Sim |
| FT-04 / CD-03 | Aba "Ganhos" escondida até a M11; corrida sem cobrança responde 503 fora da homologação | Sim |

---

## Bloco 8 — M7: operação no painel

| ID | O quê | Quem |
|---|---|---|
| CR-09 | Toda ação de escrita com teste que confere a linha no `audit_log`; roteiro executado por quem não construiu o painel | equipe |
| JU-09 | 🧑 Canal de denúncia, prazo de resposta e efeito, para os dois lados | 🧑 |
| JU-10 / JU-11 | 🧑 Prazo de resposta do suporte; quem atende e se há contrato | 🧑 |
| P5-01 / PA-03 | 🧑 Push remoto: o dono cria o projeto Firebase (o M5 fecha sem push, e isso vira item do M7) | 🧑 |
| ~~A-BLOQ~~ | **Bloquear passageiro**: não existia rota nem tela. Paridade com as duas | ✅ **FECHADO em 04/12.** Servidor (migração 0048): `POST /v1/admin/passengers/:id/block` e `/unblock`, papel `dono`/`operacao`, sem step-up (decisão de caso), reversível, e **bloquear cancela a corrida não terminal do passageiro na mesma transação** e revoga todas as sessões. Tela: dois diálogos no detalhe da corrida, porque **não existe lista de passageiros no painel** — é o único lugar de onde a equipe já sai com o ID em mãos. Se um dia for preciso achar passageiro problemático FORA de uma corrida dele, essa busca precisa ser desenhada |
| PG-55 | **NOVO (04/12), achado na A2:** a rota de casos de risco aceita `dono` e `operacao` (§A6 do desenho), mas suspender motorista passa pelo gatilho `drivers_suspender_role` (0024/0025), que no BANCO só aceita `dono` e `revisor_documentos`. Na prática, `operacao` nunca consegue resolver um caso de motorista com suspensão — recebe um `403 driver_suspend_role_required` limpo. **Decisão do dono:** aceitar assim, abrir `revisor_documentos` na rota, ou rever quem pode suspender. Entregue com a limitação explícita, não escondida | dono |
| PG-56 | **NOVO (04/12), decisão de escopo tomada na L3:** a correção de dados pelo painel serve só a sujeito `account`. `driver_application` e `waitlist` recebem `type_not_applicable` — a base disso é o próprio catálogo de erros do desenho (§B7, "ex.: correção de candidatura"), não um limite técnico: `driver_applications` tem `name` e `phone` e poderia ser corrigida; `waitlist_signups` não tem o que corrigir. **Decisão do dono:** aceitar account-only, ou estender para candidatura | dono |
| PG-57 | **NOVO (04/12), vindo da tela de regras (A3):** o step-up das regras do antifraude é **condicional** — só o servidor sabe se a mudança exige senha e código, e avisa com `409 step_up_required`. No painel esse 409 cai no tratamento genérico de conflito, sem código próprio: se a rota mudar o formato do erro, a tela para de pedir o step-up **em silêncio**, sem teste vermelho. Vale um teste de contrato ligando os dois lados | equipe |
| PG-54 | **NOVO (04/12):** o alerta diário de prazo da fila LGPD roda uma vez no boot do trabalhador e não guarda "já avisei hoje" — cada deploy manda o aviso de novo. Mesmo padrão de `document-expiry`, então é consistente; vale rever se o dono reclamar de e-mail repetido | equipe |
| PG-52 ✅ | **FECHADO em 04/12 (migração 0049).** Assimetria registrada de propósito — o motorista tem `drivers_suspension_complete` no schema, o passageiro NÃO tem o equivalente. O valor `blocked` é reservado desde a 0010 e 6 testes de 4 arquivos já o simulam por SQL direto sem metadado de moderação; e bloqueio automático por antifraude (futuro) não teria autor humano para `blocked_by`. A consistência fica só no serviço. **Levar ao Órion na próxima auditoria** | equipe |
| DD-18 | 🧑 Avaliação mútua ou canal de denúncia sem nota (hoje só o passageiro avalia) | 🧑 |

---

## Bloco 9 — ⚖️ M8: segurança, LGPD e prontidão legal

**O bloco mais dependente de terceiros do projeto.** Dez perguntas são do advogado, e nenhuma a
equipe pode responder.

| ID | O quê |
|---|---|
| AD-01 a AD-10 | ⚖️ Razão social e endereço; enquadramento como intermediária (Lei 12.587/2012, arts. 11-A e 11-B) e natureza da relação com o motorista; obrigações tributárias e previdenciárias; responsabilidade civil, limitação e foro; conteúdo das avaliações no Marco Civil; base legal do aceite e teste de balanceamento; transferência internacional (art. 33 da LGPD) e aviso à ANPD; comunicação de incidente; aviso de cookies no site; contratos com operadores |
| **J1 a J6** | ⚖️ **Perguntas de marca e concorrência** (novas, 03/12): chamar a categoria de **"Conforto"** ao lado do "Comfort" da Uber; publicidade comparativa; usar azul e amarelo ao lado da 99; registro no INPI; patentes; gravação de áudio. Detalhe em `paridade-uber-99.md` §1 |
| CR-24 / D-11 | 🧑⚖️ **Seguro APP**: a plataforma contrata ou exige do motorista — obrigatório antes do beta |
| CR-26 | ⚖️ Checklist legal assinado |
| CR-25 | 🧑 Conta de empresa no Google Play |
| JU-12 / JU-14 / JU-18 / JU-19 / JU-27 | 🧑⚖️ Prazos de guarda: histórico depois do encerramento, candidatura e trilha de auditoria, `access_log` (90 dias no código × 6 meses no plano), IP em claro, hash do IP de aceite (DN-03) |
| JU-13 | Regra jurídica da exclusão de conta: o que apaga, o que anonimiza, o que a lei obriga a guardar |
| JU-23 | 🧑 Encarregado (DPO): nome ou função e contato |
| JU-25 | 🧑⚖️ Versão de publicação dos textos, onde ficam as antigas e por quanto tempo |
| CR-10 | Órion sem crítico nem alto; retenção apagando de verdade em homologação; build aceito no teste interno do Google Play |
| CR-18 | 🧑⚖️ Motorista excluído que se recadastra reaproveita a candidatura? lista de impedidos e por quanto tempo (decisão 16) |
| CR-28 / CR-29 | ⚖️ Parecer jurídico para **ligar** Motorista mulher, Pet e Entrega (hoje ocultas, por desenho) + a pré-condição técnica de privacidade |
| DD-16 | 🧑⚖️ Razão social completa (LTDA/ME/EIRELI) para o aviso legal |
| JU-20 | 🧑 O servidor e a conta do Easypanel são da Innovare Code ou da pessoa do dono (lista de operadores) |

---

## Bloco 10 — 🧑 M8i: o bloco iOS

**O maior risco não estimável do projeto (R-01).** Zero prova de iOS é possível hoje.

| ID | O quê |
|---|---|
| CR-27 | 🧑 Conta Apple Developer (o D-U-N-S leva dias) |
| PA-01 | Primeiro build em iPhone (development build EAS com UDID) |
| CR-11 | Localização em segundo plano no iPhone com o critério do M5; push com APNs; TestFlight |

---

## Bloco 11 — M9 e M10: beta e lançamento

| ID | O quê |
|---|---|
| CR-12 | Beta fechado em Natal: ≥ 300 corridas pagas, conciliação 100% diária, ≥ 99% de sessões sem travar |
| PA-04 | Prontidão de loja: textos de permissão, vídeo da localização em 2º plano, formulário de segurança de dados, rótulos de privacidade, classificação etária, capturas |
| CR-13 | Lançamento: aprovado nas duas lojas; RPO ≤ 15 min provado com restauração |
| PM-05 | 🧑 Risco R-06: site, API, banco e painel na mesma máquina — segundo servidor só no M10 |

---

## Trilha paralela — site, UI e processo (sem marco)

Não bloqueia marco nenhum e não deve atrasar os blocos acima. Entra quando houver folga.

| ID | O quê |
|---|---|
| PG-40 | Linha do tempo do "ONDE ESTAMOS" é estática abaixo de 900 px |
| PG-41 | `carrossel-repasse-rapido.jpg` com texto cortado na borda — recortar de `Imagens_Site/` |
| PG-42 | 🧑 Cartão de *motorista favorito* na seção de categorias e ícones dos cartões, pedidos pelo dono e não feitos |
| PG-43 | Imagem Docker do site nunca construída localmente (não há Docker na máquina) |
| PG-44 | Site nunca aberto em Android/iOS real, leitor de tela, Safari ou Firefox |
| PG-45 | Dedup por e-mail e normalização de telefone provados só contra Postgres local |
| PG-10 | 🧑 Recuo do `h1` entre breakpoints (~55 px no desktop por causa do selo) |
| PG-13 / PG-14 | 4 CSS Modules restantes; a barra do admin repete o título do `PageHeader` |
| VI-01 | P09 a 320 px sem rede: o banner empurra "Ligar 190" para baixo da dobra |
| VI-02 | Contêineres de rolagem focáveis sem anel de foco (P07, P07c, P08, M06), vindo do `AppShell` — a **investigação elemento a elemento foi feita** (VI-06 fechou: 0 em 36 combinações nos apps e 32 no admin, com a sonda consertada antes); sobra confirmar se este resíduo persiste |
| FT-06 | A sonda do portão conta o `NetworkBanner` no limite de amarelo; a Íris desconta à mão |
| FT-07 | **ABERTO, confirmado:** a linha de base é de 22/11 e a condição de promoção já foi cumprida. ⚠️ `tools/qualidade-tela/.baseline` é **ignorado pelo Git**, então este item nunca terá "commit que prova" — ou o manifesto passa a ser versionado, ou o estado tem de ser registrado num veredito |
| PM-04 | Risco R-09: `packages/ui` é zona de travamento e a Lyra cobre três apps + o design system |
| PG-39 | Processo: a regra de zonas foi quebrada pelo Atlas (Íris mutando `apps/api` com o Vega escrevendo) — reforçar |
| PG-36 | Backlog Q6: outliers de 231 a 289 ms no `/healthz`, causa não provada |
| PG-46 / DD-15 | 🧑⚖️ Nascido em 29/02 e unicidade do e-mail por tipo de conta (DN-04) |
| DD-05 / DD-07 | 🧑 Login com Google e Apple (fora do MVP); agendamento de corrida (pós-lançamento) |
| DD-09 | 🧑🏢 Mascarar o número nas ligações (serviço à parte, custo por chamada) |
| DD-06 / FT-02 | 🧑 Decisão 10: navegação por app externo (Waze/Maps) ou própria |
| DD-14 | 🧑 O passageiro também entra por e-mail e senha, ou só o motorista? |
| DD-19 | 🧑 Mostrar o destino antes do aceite muda o comportamento: taxa mínima de aceitação, prioridade na fila, ou aceitar o efeito |
| DD-M5-10b | 🧑 Trocar a conta exata de auditoria de preço por conferência de consistência? |
| P5-09 / P5-10 / P5-11 | 🧑 Motorista que deixa 2 ofertas vencerem fica offline sozinho? Conforto também recebe VuumBora e qual o critério do veículo? Parâmetros de despacho nos padrões até ajustar |
| JU-06 / JU-15 / JU-22 / JU-24 | 🧑 Confirmar como regra o que o código já faz no cancelamento; posição do motorista fora da corrida; Google Fonts no site; consentimento separado para marketing |
| PM-06 | 🧑 Risco R-07: Mapbox sem token restrito, gateway, lojas, advogado e contador fora da conta de infra |
| CR-30 / CR-31 | 🧑 Orçamento mensal de infra por fase (D-01) e prazo para beta e lançamento (D-02) |
| PM-01 | Estado do CI em `818d655` e `c6bacca`: **indeterminável a partir do código** (mora no GitHub Actions). Agravante: PG-08/PG-09 — o token não escreve commit status, dá 404 |
| PM-03 | 🧑 Estado real do Easypanel só conhecido por leitura de documento |
| PG-12 | Diálogos da tela de Segurança (`StepUpDialog`, `EnableTwoFactorDialog`, `CodeConfirmDialog`) não abertos na rodada de layout |
| PA-06 | **ABERTO, confirmado:** `authErrors.ts:65-83` não conhece `server_busy`, então cai no genérico "Serviço indisponível" — e o cliente **descarta o `retryAfterSeconds`** que o servidor manda |
| PAR-NC | **Reconferir as 9 células `(NC)`** do mapa de paridade com navegador real (o site da 99 deu 429 e páginas da Uber deram 406). **Nada marcado (NC) pode ir para material público** — afirmar o que o concorrente faz sem conferir é risco de publicidade comparativa indevida |
| PAR-LIG | Ligação mascarada passageiro ↔ motorista (serviço pago à parte, custo por chamada) — ver DD-09 |
| PAR-LOJA | Vulcano: conferir no texto da política das lojas a regra sobre citar marca de terceiro na ficha do app |
| PG-15 | 🧑 Metade da exposição ao Mapbox de pé: `fare_quotes` guarda distância e duração da Directions |

---

## O que ficou **fechado** e ainda constava como aberto

A varredura achou itens declarados abertos que entregas posteriores fecharam sem atualizar o
documento de origem. Ficam listados para ninguém reabrir: avaliação, favorito, SOS e link de corrida
compartilhada (fechados em C11+C12, `c153a1e`); a segunda transição do aceite; o portão de qualidade
no painel admin (`9944928`, 30/11); `me()` com e-mail e telefone, PP-8 e os tamanhos de `Avatar`;
favicon do painel; Órion 3b M-3 e B-9 (`0fe8883`); backlog Q1 a Q4 da Íris; o cancelamento depois do
aceite; a etapa 1 do cronograma; e as decisões já tomadas (cidade = Natal, fontes, permissões por
setor, formas de pagamento, M5-3 a M5-9a).

**Conferência de 03/12 (VER-01), 11 outros fechados sem registro:** `aria-selected` nas abas
(PG-24, `c87ac9b`); HSTS no nginx do painel e do site (PG-30, `588e9bc`/`60a98a6`); usuário SMTP fora
da auditoria (PG-31, `16c147a`); versões dos Termos no cadastro (PG-33, `0cc39aa`); `SessionManager`
olhando `code` e `kind` em vez de status (PG-34, `0cc39aa`); os três validadores falha-fechado do
painel (PG-37, `bfba646`); renovação de token em voo único (PG-38, `0ce3dd4`); veredito próprio da
candidatura (PM-02, passada 9 da Íris); Termos e Política logado (PA-07, `719dc52`); Shift+Tab do
`ConfirmDialog` (VI-05, onda 2); e o anel de foco elemento a elemento (VI-06, `c87ac9b`+`88607b1`).
**VI-04** ("Tempo online" no lugar de "Taxa de aceitação") está na árvore de trabalho da Lyra e só
conta como fechado depois do commit.

**Lição de processo:** item fechado precisa ser marcado como fechado **no documento onde foi
declarado aberto**, não só no diário. Foi isso que fez a fila parecer maior do que é — 11 das ~160
linhas eram trabalho já entregue.
