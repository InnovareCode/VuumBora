# Paridade com Uber e 99 — o mapa

Nova, 03/12/2026. Pedido do dono de 03/12/2026: **funcionalidade praticamente equivalente à Uber e à 99, aprimorada, e
sem plágio.** Este documento é um **mapa** para o Atlas ordenar dentro do plano; ele **não reabre marcos** nem reescreve
`docs/plano-mestre.md`. Onde um item não tem lugar no plano, eu **proponho** onde encaixar e digo que é proposta.

**Hipóteses (as mesmas do plano mestre):** MVP, uma cidade (Natal), teto de ~1.000 corridas/dia, squad pequena, sem prazo.
Paridade aqui é **paridade de lançamento numa cidade**, não o catálogo mundial das duas: a Uber tem bicicleta, patinete,
veículo autônomo e tuk-tuk no mesmo carrossel [U4]; nada disso entra na conta.

**Como foi conferido.** A coluna "VuumBora hoje" saiu de leitura do repositório em 03/12/2026 (`main` em `8124e03` mais a
árvore de trabalho), com o caminho citado. As colunas Uber e 99 saíram das páginas oficiais e das fichas nas lojas (lista
na §5). Onde a fonte não abriu, a célula diz **(NC)** = *não conferido nesta pesquisa*: é conhecimento geral, pode estar
desatualizado, e não deve ser usado em material público.

**Tamanho:** P (dias), M (1–2 semanas), G (2–4 semanas), na escala do plano. Não é prazo.

---

## 1. A fronteira do plágio (o que a equipe pode e não pode fazer)

**Regra de bolso:** copiar *o que o produto faz* é livre; copiar *como ele se apresenta* não é. Funcionalidade, fluxo e
modelo de negócio não têm dono. Nome, marca, arte e texto têm.

**Livre — pode fazer sem perguntar a ninguém:**

- A funcionalidade e o fluxo: pedir corrida, ver o preço antes, despacho, código de embarque, compartilhar viagem, botão
  do 190, avaliar, motorista ver o ganho antes de aceitar.
- O modelo de negócio: taxa sobre a corrida, categorias por nível de carro, repasse ao motorista, suporte.
- Padrões de interface que são da plataforma, não de uma empresa: mapa com pino, folha que sobe de baixo, estrelas de 1 a
  5, botão grande de confirmar, contador regressivo da oferta.

**Não se copia — nunca:**

- **Nomes e marcas** deles, nem a *forma* dos nomes: nada que comece com "U-", "Uber" ou "99", nada no padrão "Vuum + palavra
  inglesa curta" que imite "UberX/99Pop" (ex.: "VuumPop", "Vuum One", "V-Código"). Os nossos recursos têm nome descritivo
  em português, que é o que o projeto já faz ("Motorista mulher", "código de embarque").
- **Logo, ícone característico, ilustração, foto, animação e som** deles. Exemplo concreto: o "escudo azul sobre o mapa"
  que abre a Central de Segurança da Uber [U1] é elemento de identidade dela — a nossa entrada de segurança tem outro
  ícone e outra posição.
- **Arte de tela:** composição, proporções e hierarquia copiadas de um print. Inspiração em texto ("o passageiro vê o carro
  chegando") é livre; decalque não.
- **Texto:** copy de tela, FAQ, e-mail, termos de uso, política de privacidade. Nem "adaptado trocando palavras".
- **Paleta-assinatura:** o preto-e-branco da Uber e o amarelo dominante da 99. A nossa regra já protege isso — o amarelo
  VuumBora é só destaque e CTA, nunca fundo de tela (`docs/identidade-visual.md:6`). **Não afrouxar essa regra.**
- **Dado e código deles:** não raspar preço do app deles, não fazer engenharia reversa do APK, não usar API não pública.

**O que isso proíbe no dia a dia (frases que se aplicam sem pensar):**

1. **Print de concorrente não entra em ficha de tela, Figma nem briefing de agente.** A referência entra como frase do que
   o usuário precisa ver ou fazer. Quem desenha, desenha a partir do nosso design system (`packages/ui`, tokens do JSON).
2. **Nome novo de recurso ou categoria passa por três perguntas** antes do commit: começa com U/Uber/99? imita a forma de um
   nome deles? alguém confundiria com o deles? Se qualquer resposta for "sim", troque.
3. **Copy nasce do zero, em português, com a nossa voz** (`docs/revisao-copy-fase-1.md`). Proibido abrir o app deles para
   "ver como eles escreveram" na hora de escrever o nosso.
4. **Ícone só da biblioteca que já usamos (`lucide-react-native`) ou da arte própria do Apolo.** Nunca baixar ícone,
   ilustração ou som de concorrente, nem "parecido" de banco de imagens que reproduza o deles.
5. **Material público (site, loja, anúncio, post) não cita Uber nem 99 por nome** até o advogado responder a pergunta J2
   abaixo. "Taxa menor" e "atendimento local" continuam valendo como comparativo sem nome (regra já vigente).
6. **Ficha das lojas sem marca de terceiro** no título, descrição ou palavra-chave. As lojas tratam isso como violação de
   política de metadados; vale mesmo que a lei permitisse. *(Regra das lojas; Vulcano confere no texto da política antes
   da primeira publicação.)*
7. **Pesquisa de mercado = usar o app deles como usuário e anotar comportamento.** Nada de baixar o pacote para abrir.

**Perguntas para o advogado (não decidimos isto sozinhos):**

- **J1.** "Conforto" (nossa categoria) ao lado de "Comfort" (Uber [U2]) e "Motorista mulher" ao lado das categorias
  femininas deles: termo descritivo em português basta, ou convém outro nome?
- **J2.** Publicidade comparativa citando Uber ou 99 pelo nome (regras do CONAR e da Lei de Propriedade Industrial): pode,
  em que condições?
- **J3.** Conjunto-imagem: a combinação azul-noturno + amarelo de destaque tem risco de confusão com a 99?
- **J4.** Registro no INPI da marca VuumBora e dos nomes de recurso que formos tornar públicos — o que vale registrar antes
  do lançamento.
- **J5.** Existe patente válida no Brasil sobre algum fluxo que vamos implementar (código de embarque, despacho, preço
  antecipado)? Funcionalidade é livre **em regra**; patente é a exceção, e só busca no INPI responde.
- **J6.** Gravação de áudio na corrida (grupo b): base legal na LGPD, aviso, retenção e quem pode ouvir.

---

## 2. Tabela de funcionalidades

Legenda da coluna "hoje": **existe** = há rota e tela ligadas; **parcial** = existe um pedaço (banco, rota ou tela) mas
não o todo; **não existe**. "Essencial" = sem isso não dá para lançar e competir em Natal.

### 2.1 Passageiro

| Funcionalidade | Uber | 99 | VuumBora hoje | Onde está ou falta | Essencial? | Tam. |
|---|---|---|---|---|---|---|
| Conta, login e recuperação de senha | sim | sim | existe | `apps/api/src/routes/auth-route.ts`, `auth-recovery-route.ts`; telas `apps/passenger/app/(auth)/` (decisão 4: e-mail + senha) | sim | — |
| Login com Google/Apple | sim (NC) | sim (NC) | não existe | decisão 8 adiada; pós-MVP em `docs/plano-sistema.md` §2 | não | M |
| Busca de endereço e pino no mapa | sim | sim | existe | `GET /v1/geo/search`, `/v1/geo/reverse`; `apps/passenger/src/components/destination/PinPicker.tsx` | sim | — |
| **Mapa real** (ruas de verdade, carro se aproximando) | sim [U2] | sim | **parcial** | Mapa é fundo ilustrativo: `PinPicker.tsx:59` ("até o Mapbox nativo"), `HomeMapPreview.tsx` usa `MapPreviewBackground`; `@rnmapbox/maps` só nas telas `(dev)/mapbox-check` | sim | G |
| Preço antes de pedir | sim [U2] | sim | existe | `POST /v1/quotes`, `GET /v1/quotes/:id`; `fare_quotes` (0026) | sim | — |
| Escolher categoria | sim [U2] | sim [N1] | existe | `GET /v1/categories`; `ride_categories` (0026, 0040); tela `categoria.tsx` | sim | — |
| Pedido e despacho | sim | sim | existe | `POST /v1/trips`; `apps/api/src/dispatch/` | sim | — |
| Ver motorista, carro, placa e nota | sim [U1] | sim [N1] | existe | `packages/api-client/src/passenger/types.ts:87-99` | sim | — |
| Ver total de corridas e tempo de casa do motorista | (NC) | sim [N1] | não existe | dado existe no banco; não vai na projeção do passageiro | não | P |
| Acompanhar fases da corrida ao vivo | sim | sim | existe | `GET /v1/realtime` (WebSocket), `GET /v1/trips/current`; C9 aprovado (`PROGRESSO.md:305`) | sim | — |
| Código de embarque (PIN) | sim, "U-Código" [U1] | (NC) | existe, **em todas as categorias** (D-12) | `trip_pickup_codes` (0027:394); some ao iniciar | sim | — |
| Cancelar | sim | sim | existe | `POST /v1/trips/:id/cancel` | sim | — |
| Taxa de cancelamento e de espera | sim (NC) | sim (NC) | não existe | decisão 15 aberta; `payout` de cancelada omitido de propósito (`packages/api-client/src/driver/types.ts:194-198`) | sim | M |
| Avaliar o motorista | sim [U1] | sim | existe | `POST /v1/trips/:id/rating`; `trip_ratings` (0029) | sim | — |
| Motorista favorito | (NC: não vi nas fontes) | (NC: não vi) | existe | `GET/PUT/DELETE /v1/favorite-driver`; `passenger_favorite_drivers` (0029) | não (é diferencial) | — |
| Histórico e recibo | sim | sim | existe | `GET /v1/trips`, `/v1/trips/:id/receipt`; telas `historico*.tsx` | sim | — |
| Pagar com Pix e cartão | sim | sim [N1] | **não existe** | só a tabela de configuração do gateway (`0041_create_payment_gateway_settings.sql`, não versionada); D-03a: Pix e cartão, sem dinheiro | sim | G |
| Dinheiro em espécie | sim (NC) | sim (NC) | não existe, **por decisão** | D-03a (`docs/decisoes-do-dono.md:1072`) | não | — |
| Contato com o motorista na corrida (chat ou ligação) | sim, chat + ligação sem expor número [U1] | sim (NC) | **não existe** | "contato mascarado" está no MVP de `docs/plano-sistema.md` §2, mas **não há fatia no M5** | sim | M |
| Notificação com o app fechado (push) | sim | sim | **não existe** | nenhum `expo-notifications` em `apps/*/package.json`; fatia C13 do M5 | sim | M |
| Suporte dentro do app | sim, 24 h [U1] | sim, 24 h [N1] | **parcial** | `apps/passenger/app/(app)/ajuda.tsx` aponta WhatsApp; número oficial pendente (decisão 11); sem "relatar problema desta corrida" | sim | P |
| Compartilhar a viagem | sim [U1][U2] | sim (NC) | existe | `POST /v1/trips/:id/share`, `GET /v1/share/:token` | sim | — |
| Emergência (190) | sim [U1] | sim (NC) | existe | `POST /v1/trips/:id/sos`; `trip_safety_alerts` (0029) | sim | — |
| Excluir conta | sim | sim | existe | `POST /v1/auth/delete-account`; `excluir-conta.tsx` | sim (exigência das lojas) | — |
| Agendar corrida | sim, até 90 dias [U2] | (NC) | não existe | decisão 14, adiada | não | G |
| Várias paradas | sim, "Hourly" [U4] (NC no Brasil) | (NC) | não existe | não há paradas em `trips` (0027) | não | G |
| Gorjeta | sim (NC) | (NC) | não existe | depende do M6 | não | P |
| Dividir o valor / viagem em grupo | sim [U2] | (NC) | não existe | — | não | M |
| Pedir para outra pessoa | sim, "U-Convidado" [U1] | (NC) | não existe | — | não | M |
| Cupom, promoção, assinatura | sim, "Uber One" [U2] | sim, "Clube99" [N1] | não existe | adiado (`docs/plano-sistema.md` §2) | não | M |
| Carteira / conta digital | não para corrida | sim, "99Pay" [N1] | não existe, **por decisão** | decisões 4 e 5 (não fazer) | não | — |
| Objeto esquecido | sim (NC) | sim (NC) | não existe | sairia pelo suporte | não | P |
| Entrega de objetos | sim, "Uber Flash" [U2] | sim, "99Entrega" [N1] | **parcial** | categoria `entrega` existe **desligada** (0026:4, D-08/D-09); falta o fluxo do destinatário | não (desligada por decisão) | G |
| Pet / Motorista mulher | Pet [U4]; feminina (NC) | feminina (NC) | **parcial** | categorias existem desligadas (0026:4, D-08/D-09) | depende de D-08/D-09 | P a M |
| Moto | sim [U2] | sim [N1] | não existe, **por decisão** | fora do lançamento (decisão 13) | não | — |

### 2.2 Motorista

| Funcionalidade | Uber | 99 | VuumBora hoje | Onde está ou falta | Essencial? | Tam. |
|---|---|---|---|---|---|---|
| Cadastro, documentos e aprovação | sim [U1] | sim [N1] | existe | `PUT /v1/driver/onboarding`, `/vehicle`, `/documents/*`; `apps/driver/app/(app)/cadastro/` | sim | — |
| Checagem de antecedentes | sim, "U-Check" [U1] | sim [N1] | existe (documento revisado por pessoa) | `criminal_record` em `0024_create_driver_documents.sql:201` | sim | — |
| Documento vencido impede ficar online | sim (NC) | sim [N2] | existe | `GET /v1/driver/verification` (critério do M3) | sim | — |
| Selfie aleatória de identidade | sim, "U-Selfie" [U1] | (NC) | não existe | "prova de vida" é pós-MVP (`docs/plano-sistema.md` §2) | não | M |
| Ficar online / offline | sim | sim | existe | `PUT /v1/driver/availability` | sim | — |
| Oferta com contador | sim | sim | existe | `GET /v1/driver/offers/current`, `/accept`, `/decline` | sim | — |
| Ver o ganho antes de aceitar | sim (NC) | sim [N2] | existe | `RideOffer.estimatedPayout` (`packages/domain/src/driver/index.ts:63`) | sim | — |
| Ver o destino antes de aceitar | sim (NC) | sim [N2] | existe, **só o bairro** (decisão de 22/11) | `RideOffer.destination: ApproximatePlace` | sim | — |
| Navegação até o embarque e o destino | sim, interna | sim (NC) | existe, por link externo (decisão 10) | `apps/driver/src/navigation/openNavigation.ts` | sim | — |
| Posição em segundo plano confiável | sim | sim | **parcial** | envio de posição existe (`POST /v1/driver/locations`); serviço em primeiro plano real depende de F06/C10 | sim | M |
| Iniciar com PIN e concluir | sim | sim | existe | `/v1/driver/trips/:id/start`, `/complete` | sim | — |
| SOS do motorista | sim [U1] | sim [N2] | existe | `POST /v1/driver/trips/:id/sos` | sim | — |
| Histórico de corridas | sim | sim [N2] | existe | `GET /v1/driver/trips` | sim | — |
| **Ganhos do dia e da semana** | sim [U3] | sim [N2] | **parcial (desenho)** | Home mostra valor fixo: `apps/driver/app/(app)/index.tsx:111` (`"R$ 247,90"`) e cidade "São Paulo - SP" (`:108`); não há rota de ganhos | sim | M |
| Repasse do dinheiro ao motorista | sim | sim, no mesmo dia [N2] | **não existe** | M6 (gateway com split, D-03) | sim | G |
| Taxa da plataforma aplicada por corrida | sim (regra própria) | sim (regra própria) | **parcial** | regra decidida (20–25% por desempenho, `docs/decisoes-do-dono.md:694`); `0044_create_platform_fee_versions.sql` não versionada; cortes das faixas ainda não definidos | sim | M |
| Previsão de movimento / mapa de demanda | sim, 24 h [U3] | (NC) | não existe | — | não | M |
| Filtro de destino ("voltar para casa") | sim (NC) | (NC) | não existe | — | não | M |
| Alerta de área de risco | (NC) | sim [N2] | não existe | — | não | M |
| Foto do passageiro | (NC) | sim [N2] | não existe, **por desenho** | minimização (PP-14): o motorista não recebe nome nem foto | não | — |
| Avaliar o passageiro | sim [U1] | (NC) | não existe | decisão de 18/11: só o passageiro avalia; `trip_ratings.rater_role` pronto para a mútua (0029:13-15) | não | P |
| Suporte do motorista | sim [U3] | sim, 24 h [N2] | **parcial** | `apps/driver/app/(app)/suporte.tsx` (WhatsApp); número oficial pendente | sim | P |
| Benefícios (combustível, oficina) | (NC) | sim, "99Abastece"/"Rota99" [N2] | não existe | parceria comercial, não software | não | — |
| Tela do carro (Android Auto) | sim [U3] | (NC) | não existe | — | não | G |

### 2.3 Operação (painel)

| Funcionalidade | Uber | 99 | VuumBora hoje | Onde está ou falta | Essencial? | Tam. |
|---|---|---|---|---|---|---|
| Candidaturas e aprovação | sim | sim | existe | `apps/admin/src/pages/DriverApplications*` | sim | — |
| Revisão de documentos | sim | sim | existe | `DocumentReviewQueuePage.tsx`, `/documents/:id/approve|reject` | sim | — |
| Usuários, papéis e 2FA do painel | sim | sim | existe | `UsersPage.tsx`, `SecuritySettingsPage.tsx` | sim | — |
| Corridas ao vivo e cancelar | sim, monitoramento [N1] | sim, "vigiadas 24h" [N1] | existe | `ActiveTripsPage.tsx`, `TripDetailPage.tsx` (C15) | sim | — |
| Alertas de SOS na tela | sim [U1] | sim | **parcial** | rota `GET /v1/admin/safety-alerts` existe; **tela não** (C15 deixou fora) | sim | P |
| Suspender e reativar motorista | sim [U1] | sim | existe | `SuspendDriverDialog.tsx` em `DocumentReviewDriverPage.tsx`; rotas `/drivers/:id/suspend|reinstate` | sim | — |
| Bloquear passageiro | sim [U1] | sim | não existe | nenhuma rota de admin sobre conta de passageiro | sim | P |
| Tarifas, categorias e despacho pelo painel | sim | sim | **parcial** | migrações 0039–0044 (não versionadas); nenhuma tela; plano em `docs/arquitetura-configuracao-painel.md` | sim | M |
| Financeiro e conciliação | sim | sim | não existe | M6/M7 | sim | G |
| Atendimento (fila de reclamações, contestação de valor) | sim, 24 h [U1] | sim, 24 h [N1] | não existe | M7 | sim | M |
| Checagem automática de rota (parada longa, desvio) | sim, "U-Ajuda" [U1] | sim, monitoramento [N2] | não existe | rastro próprio já gravado (`trip_location_points`, 0028:152) — a base existe | não | M |
| Filtro de mensagens ofensivas | sim, "U-Filtro" [U1] | (NC) | não existe | só faz sentido depois do chat | não | M |
| Gravação de áudio | sim, "U-Áudio" [U1] | (NC) | não existe | pergunta J6 ao advogado | não | G |
| Auditoria de ações do painel | (interno) | (interno) | existe | `admin_audit_log` (0004, 0012) | sim | — |

---

## 3. Os três grupos

### (a) Paridade mínima para lançar e competir

O que já **existe** e conta para a paridade: conta e recuperação, busca de endereço, preço antes de pedir, categorias,
pedido e despacho, dados do motorista e do carro, fases ao vivo, PIN, cancelar, avaliar, histórico e recibo, compartilhar,
190, excluir conta; no motorista, cadastro com documentos e antecedentes, online/offline, oferta com ganho e bairro de
destino, navegação por link, PIN, SOS, histórico; no painel, candidaturas, documentos, usuários, corridas ao vivo,
suspender motorista e auditoria. **É bastante**: o esqueleto da corrida está pronto.

O que **falta** para fechar o grupo (a) — detalhado na §4:

| # | Item | Hoje |
|---|---|---|
| A1 | Pagar com Pix e cartão, com split | não existe |
| A2 | Repasse ao motorista | não existe |
| A3 | Ganhos reais na Home e no extrato do motorista | parcial (desenho) |
| A4 | Taxa por desempenho aplicada e gravada por corrida | parcial |
| A5 | Taxa de cancelamento e de espera | não existe |
| A6 | Mapa real nas telas de corrida | parcial |
| A7 | Push com o app fechado | não existe |
| A8 | Posição do motorista em segundo plano confiável | parcial |
| A9 | Contato passageiro ↔ motorista durante a corrida | **conversa por texto feita em 01/01/2027**; ligação sem número, não |
| A10 | Suporte com número oficial e "relatar problema desta corrida" | parcial |
| A11 | Painel: tarifas, categorias e despacho editáveis | parcial |
| A12 | Painel: alertas de SOS em tela e bloquear passageiro | parcial / não existe |
| A13 | Painel: financeiro, conciliação e fila de atendimento | não existe |

### (b) Paridade esperada, depois do lançamento

Ordem sugerida por valor percebido ÷ custo, não por decisão: **checagem automática de rota** (a base de rastro já existe),
**ligação sem expor número** (complementa o chat de A9), **gorjeta** (barata depois do M6), **total de corridas e tempo de
casa do motorista** na tela do passageiro, **objeto esquecido** pelo suporte, **agendamento** (decisão 14), **várias
paradas**, **pedir para outra pessoa**, **cupom e promoção**, **motorista avalia passageiro**, **previsão de movimento** e
**filtro de destino** para o motorista, **alerta de área de risco**, **selfie de identidade**, **login Google/Apple**,
**gravação de áudio** (só depois da J6), **ligar Entrega, Pet e Motorista mulher** (D-08/D-09), **dividir o valor**.

Fora da paridade por decisão já tomada (não reabrir sem motivo novo): carteira e transferência de saldo, dinheiro em
espécie, Moto, foto e nome do passageiro para o motorista, Android Auto, benefícios de combustível (é parceria, não código).

### (c) Onde a VuumBora pode ser melhor que as duas

Poucos itens, todos ancorados no que o projeto já tem. Nenhum deles exige copiar ninguém.

1. **Taxa que o motorista entende, corrida a corrida.** A regra já decidida (20–25% por tempo de plataforma, corridas e
   nota; quanto melhor o motorista, menor a taxa) vira produto quando **cada recibo do motorista mostra a faixa aplicada e
   o porquê** ("faixa X: N corridas, nota Y, Z meses") e uma tela mostra **o que falta para a faixa seguinte**. Nas
   descrições oficiais que li, nenhuma das duas mostra a regra da taxa por corrida [U3][N2] — elas mostram o ganho.
   O modelo de dados já pede isso (`docs/decisoes-do-dono.md:704-708`: gravar faixa e motivo). **Restrição:** nenhum
   percentual em material público até o dono publicar as regras (regra vigente). **Custo extra sobre A4:** P.
2. **Gente de Natal atendendo.** As duas vendem "suporte 24 h" de central [U1][N1]. A VuumBora vende **uma pessoa de Natal
   no WhatsApp, com horário publicado** (D-15: não prometer 24 h; emergência sempre 190). Para ser melhor de fato e não só
   no slogan: o botão "relatar problema" abre a conversa **já com o número da corrida**, e o painel mede **tempo até a
   primeira resposta**. **Custo extra sobre A10/A13:** P.
3. **Código de embarque sem exceção, imposto pelo servidor.** A Uber tem o recurso [U1]; se ele é obrigatório em toda
   corrida nas duas eu **não confirmei**. Na VuumBora é regra (D-12, todas as categorias): o servidor não inicia a corrida
   sem o código, as tentativas são limitadas, o código **nunca chega ao app do motorista** e **some** ao iniciar
   (0027:391-415). Somado à oferta que mostra só o bairro, é um pacote de segurança e privacidade que dá para comunicar
   ("toda corrida começa com o seu código") **sem citar concorrente**. **Custo extra:** zero de código; é copy.
4. **Motorista favorito com prioridade real.** Já existe (C11). Não vi equivalente nas fontes que abri (NC). Numa cidade
   do tamanho de Natal, "chamar de novo o motorista que me levou bem" é fidelidade que a escala das duas não favorece.
   **Custo extra:** zero; falta só aparecer bem na P10 e no perfil.

---

## 4. Grupo (a): onde cada lacuna entra no plano

Marcos de `docs/plano-mestre.md` §2. **"Proposta"** = não achei a fatia no plano; o encaixe é sugestão minha para o Atlas.

| # | Item | Marco | Situação no plano | Depende de |
|---|---|---|---|---|
| A1 | Pix e cartão com split | **M6** | coberto (critério do M6) | D-03 (gateway), contador |
| A2 | Repasse ao motorista | **M6** | coberto | D-03, decisão 6 (saque) |
| A3 | Ganhos reais do motorista | **M6** (dado) + tela no mesmo marco | coberto como "ganhos" no MVP de `docs/plano-sistema.md` §2; **proposta:** a Home do motorista com valor fixo e "São Paulo - SP" deve virar estado vazio honesto já no M5, para o teste de campo C14 não mostrar dado falso | M6 para o dado |
| A4 | Taxa por desempenho por corrida | **M6** | parcial: 0044 começou; **bloqueado** pelos cortes das faixas (decisão 3, lacunas em `docs/decisoes-do-dono.md:711-717`) | dono: cortes, recálculo, piora |
| A5 | Taxa de cancelamento e de espera | **M6** | coberto pela decisão 15 citada no M6 | decisão 15 |
| A6 | Mapa real nas telas de corrida | **Proposta: fatia nova no M5, antes do C14** | **não achei fatia** que leve o `@rnmapbox/maps` às telas de produção; o G6 do M4 entregou o pino com fundo ilustrativo, e o comentário em `PinPicker.tsx:59` cita um "C-12" que **não é** o C12 do `docs/plano-m5.md` (lá C12 é SOS e compartilhar). Teste de campo com mapa desenhado não prova a experiência | M5-9(b): licença do Mapbox para o app do motorista (dono) |
| A7 | Push com o app fechado | **M5 / C13** | coberto | dono: Firebase; F06 |
| A8 | Posição em segundo plano | **M5 / C10 + F06** (Android); **M8i** (iPhone) | coberto | F06 |
| A9 | Contato na corrida | **Proposta: fatia nova no M5, depois do C6** — chat de texto pelo WebSocket que já existe, só entre as partes da corrida ativa, apagado no fim; a ligação sem número vai para o grupo (b) | está no MVP de `docs/plano-sistema.md` §2 ("contato mascarado") mas **sem fatia** no M5. Chat custa zero de telefonia e herda a visibilidade ator × estado já provada; ligação mascarada exige provedor pago e decisão de custo | nenhuma para o chat; dono para a ligação |
| A10 | Suporte com número e "relatar problema" | **M5** (tela) + **M7** (atendimento) | parcial: decisão 11 e D-15 citadas no plano mestre §6 | dono: número oficial e horário |
| A11 | Configuração pelo painel | **F0–F4** de `docs/arquitetura-configuracao-painel.md`, antes do P1 | coberto por aquele plano | — |
| A12 | SOS em tela e bloquear passageiro | **M7** | SOS: só falta a tela (rota existe); **bloquear passageiro: proposta** de rota + tela no M7 (não achei no plano) | — |
| A13 | Financeiro, conciliação, atendimento | **M7** (financeiro depende do M6) | coberto pelo critério do M7 | M6 |

**Três coisas que o Atlas talvez queira saber antes de ordenar:**

- **A6 e A9 são as duas lacunas sem dono no plano.** As outras já têm marco; estas duas, não.
- **A1, A2, A4 e A5 dependem todas do dono** (gateway, saque, cortes das faixas, cancelamento). É o maior bloco do grupo
  (a), e nada de código destrava sem essas respostas.
- **A3 tem um pedaço barato e urgente:** tirar o valor fixo da Home do motorista antes de qualquer pessoa de fora ver o app.

---

## 5. Fontes

Todas acessadas em 03/12/2026.

- **[U1]** Uber Brasil, "A Uber é segura para os usuários?" — https://www.uber.com/br/pt-br/ride/safety/ (U-Check,
  U-Selfie, U-Acompanha, U-Help, U-Áudio, U-Ajuda, U-Sigilo, U-Filtro e bate-papo, U-Código, U-Suporte 24 h, U-Avalia,
  U-Convidado, registro por GPS).
- **[U2]** Ficha do app Uber no Google Play — https://play.google.com/store/apps/details?id=com.ubercab&hl=pt_BR
  (estimativa antes, UberX/Comfort/Black/Prioridade/Taxi/Moto, compartilhar, polícia, viagem em grupo, dividir valor,
  Uber One, Uber Reserve com até 90 dias, Uber Flash, Uber para Empresas).
- **[U3]** Ficha do app Uber Driver no Google Play — https://play.google.com/store/apps/details?id=com.ubercab.driver&hl=pt_BR
  (marcador de ganhos, previsão de movimento em 24 h, Android Auto, ajuda no app).
- **[U4]** Uber Brasil, página do Uber Moto — https://www.uber.com/br/pt-br/ride/uber-moto/ (carrossel de opções: Reserve,
  Taxi, UberX, Electric, Hourly com várias paradas, Juntos, Pet; "sujeito a disponibilidade" — não prova que exista em Natal).
- **[N1]** Ficha do app 99 no Google Play — https://play.google.com/store/apps/details?id=com.taxis99&hl=pt_BR (99Pop,
  99Moto, 99Plus, 99electric-Pro, 99Táxi, 99Entrega, 99Pay com Pix, Clube99 com cupons, suporte 24 h, verificação de
  motoristas, total de corridas e tempo de atuação do motorista, corridas "vigiadas 24h").
- **[N2]** Ficha do app 99 Motorista no Google Play — https://play.google.com/store/apps/details?id=com.app99.driver&hl=pt_BR
  (pagamento no mesmo dia, ganho antes de aceitar, recibo por km, suporte 24 h, monitoramento em tempo real, alerta de
  áreas de risco, foto do passageiro, destino antes de aceitar, 99Abastece, Rota99).
- Histórico da 99 (99Táxi → 99Pop em 2016, compra pela Didi em 2018): https://pt.wikipedia.org/wiki/99_(aplicativo).

**O que não consegui conferir, e por quê.** O site da 99 (`99app.com`) respondeu 429 a todas as páginas, e várias páginas
da Uber responderam 406; as ferramentas de busca não funcionaram neste ambiente. Por isso ficaram **(NC)**: o código de
embarque, o chat e a gravação de áudio na 99; as categorias femininas das duas; filtro de destino, programa de nível do
motorista, gorjeta, taxa de cancelamento e de espera, objeto esquecido e tarifa dinâmica nas duas. Nada marcado (NC) pode
virar afirmação pública sem nova conferência.
