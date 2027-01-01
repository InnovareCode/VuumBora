# PLANO — VuumBora

**Este é o documento de referência do projeto.** É a única porta de entrada: se você só vai ler um
arquivo, leia este. Atlas, 03/12/2026.

| Para quê | Onde |
|---|---|
| **Onde estamos e o que vem depois** | este arquivo |
| **O que vamos fazer em cada frente** — painel admin, app do passageiro, app do motorista, site, separados e em fases | [`plano-por-frente.md`](plano-por-frente.md) |
| Critério de aceite de cada marco, zonas de arquivo, pipeline de cada fatia | [`plano-mestre.md`](plano-mestre.md) §2, §3, §4 — **referência, não duplicado aqui** |
| Suas decisões já tomadas | [`decisoes-do-dono.md`](decisoes-do-dono.md) |
| Diário do que aconteceu, por dia | [`../PROGRESSO.md`](../PROGRESSO.md) — histórico, não plano |
| ~~`cronograma.md`~~ | **SUBSTITUÍDO por este arquivo** (era de 27/11, seis dias vencido) |

**Por que este arquivo existe.** Em 03/12/2026 o dono disse que a gerência estava perdida e pediu um
plano único, faseado e ordenado. Ele estava certo: havia **seis documentos de "plano"**
(`plano-mestre`, `plano-m3-m4`, `plano-m5`, `plano-sistema`, `plano-apps-execucao`, `cronograma`) e um
`PROGRESSO.md` de 845 linhas em ordem invertida. Seis planos é o mesmo que nenhum. Este arquivo não é
o sétimo: ele **ordena** e aponta para os outros, que continuam valendo como referência.

**Os IDs são os que já existiam.** F05c continua F05c, decisão 7 continua decisão 7, D-03 continua
D-03. Renomear tudo deixaria o dono mais perdido, não menos.

---

## 1. Onde estamos, marco por marco

Legenda: ✅ fechado · 🟡 código pronto, marco não fecha · 🔴 não começou · 🧑 travado em ação do dono

| Marco | Estado | O que de fato está pronto, e a prova | O que falta para FECHAR |
|---|---|---|---|
| **M1** Backend e apps em teste | ✅ | Veredito em `veredito-iris-s1-passada-5.md` | — |
| **M2** Publicação fechada | 🟡🧑 | API no ar desde 22–23/11; `tools/producao/verificar-pos-deploy.mjs` deu 11 OK / 0 falhas; painel admin com 2FA em produção; SPF e DMARC publicados; **SMTP configurado pelo dono em 03/12** | **Papel restrito do banco ativo desde 29/12**, conferido no contêiner. **DKIM não verificável** de fora (23 seletores comuns sondados, nenhum responde). **Textos legais dão 503** nos dois públicos, então o cadastro está fechado por desenho. **Falta um Android real** fazendo cadastro → código → login → app reaberto (depende do build, F06) |
| **M3** Cadastro do motorista e documentos | 🟡🧑 | Código na main e aprovado: candidaturas com aprovar/recusar, gestão de usuários e papéis, porta de armazenamento com adaptador local provado, URL que expira, auditoria de visualização | **Bucket real no Brasil** (D-13 escolhida, fornecedor não contratado). **Decisão 9** (quem analisa documento, prazo, motivos de recusa). **Lista de documentos da STTU** (ação sua, não escolha). Para **abrir ao público**: decisão 7 publicada + DN-05 |
| **M4** Geografia, categorias e preço | 🟡 | Cotação assinada com validade, tarifa versionada, categorias, simulador de tarifa em `tools/simulador-tarifa/` | **`POST /fare-tables` (K0) não existe no servidor** — conferido por busca em 03/12. **86 de 100 endereços de Natal** resolvem, abaixo dos 90% pedidos (plano alternativo em `area-de-servico-natal.md` §5). **PostGIS não está na imagem do banco**. Os **números da tarifa** são a decisão 7 |
| **M5** Núcleo da corrida | 🟡🧑 | **A corrida vai do início ao fim**, fechado em 03/12: aceitar → chegar → iniciar com PIN real → concluir, contra API real, com `state_seq` subindo +2 no aceite. Avaliação, favorito, SOS dos dois lados, link de corrida compartilhada, operação ao vivo no painel. Carga: **zero atribuição dupla, APROVADO** com prova por mutação (`veredito-iris-m5-carga.md`) | **Quatro critérios do marco nunca foram medidos**: oferta em p95 < 2 s, recuperação de queda de rede de 30 s, custo do favorito que recusa, e Motorista mulher sem elegível não vazar para outro. E **10 corridas em ruas de Natal**, que precisam do build Android (F06) |
| **M6** Pagamentos e repasse | 🔴🧑 | Nada. O que existe é preparo: comparação de gateways (`decisao-gateway-pagamento.md`) e, de 03/12, o desenho da camada de configuração (`arquitetura-configuracao-painel.md`) | **Escolha do gateway (D-03 / P1)**, validação do **contador** (P4), os números da **decisão 7** e da **15**. A estrutura (fases F0 a F4 da configuração) **pode ser construída antes** da escolha, com adaptador FAKE |
| **M7** Operação no admin | 🔴 | Candidaturas, 2FA, e-mail, usuários e papéis, corridas ao vivo, bloqueio, antifraude (A0-A3, A6) e fila LGPD (L0-L5, L7) | Suporte, auditoria por papel, A4/A5 do antifraude e L6 da fila LGPD (pedido pelo app). Depende de M3, M5 e, para o financeiro, do M6 |
| **M8** Segurança, LGPD e prontidão legal | 🔴🧑 | Rodadas de segurança do Órion feitas até a 3g | **Advogado** (textos, D-11 seguro com corretor), retenção apagando de verdade, exclusão de conta provada, build aceito no teste interno do Google Play |
| **M8i** Bloco iOS | 🔴🧑 | Nada, por decisão sua de 22/11 (Apple ao fim) | **Conta Apple** (decisão 17). É o maior risco não estimável do projeto (R-01) |
| **M9** Beta fechado em Natal | 🔴 | — | ≥ 300 corridas pagas, conciliação diária. Depende do M8 |
| **M10** Lançamento | 🔴 | — | Aprovação nas duas lojas |

### A leitura honesta do gargalo

**O código não é o gargalo.** M3, M4 e M5 têm código na main, aprovado pela Íris com prova por
mutação. Os três marcos não fecham por **três coisas que só você pode fazer** (contratar o bucket,
ativar o papel do banco, criar a conta Expo), **duas decisões suas** (7 e D-03) e **um advogado**.

O que a equipe pode fazer sem esperar nada: a camada de configuração do painel (fases F0 a F4), a
rota que falta do M4, os quatro critérios de carga do M5 que nunca foram medidos, e a paridade da
seção 5 que não depende de dinheiro.

---

## 1b. Fases em curso (31/12/2026)

Ordem do dono em 31/12/2026: seguir de forma organizada e faseada. Esta seção manda na ordem; a tabela do §2 continua
valendo como detalhe de cada bloco. **Uma fase só abre quando a anterior fecha.** Pedido novo entra na fase certa, não
no meio da fase aberta, a menos que o dono peça ou que seja defeito que impeça o uso.

| Fase | O que entra | Pronta quando |
|---|---|---|
| **1. Apps 0.3.0** (em curso) | Visual novo, certo em qualquer celular, voz da navegação, entrada com Google na homologação | A Íris aprova e os dois APKs chegam ao dono |
| **2. Teste do dono** | Ele testa os dois apps do zero; a equipe só corrige o que ele apontar, sem função nova | Ele diz que os apps estão bons |
| **3. Produção pronta** | Trabalhador das corridas, chave dos avisos, backup fora do servidor, limpezas diárias de dados, mensagem à Mapbox | Trabalhador e avisos no ar em produção, e backup externo restaurado em teste. A corrida completa em produção passou para a fase 5: o servidor recusa toda corrida lá enquanto não houver cobrança (`ALLOW_UNBILLED_TRIPS` é forçado a falso) |
| **4. Funções que faltam** | Modo claro, conversa entre passageiro e motorista, lugares salvos, documentos do motorista (depende do armazenamento), tarifa definitiva (valores do dono), comentário na avaliação e aviso de emergência ligado ao servidor | Cada função aprovada pela Íris e vista pelo dono |
| **5. Pagamento** | Pix e cartão, repasse ao motorista | Uma corrida paga e repassada em ambiente de teste do provedor escolhido e, depois, a primeira corrida completa em produção (pede também a tarifa definitiva e `QUOTE_SIGNING_SECRET`) |
| **6. Abertura ao público** | Advogado (decisão do dono: no final), textos publicados, entrada com Google em produção, exigências de Natal, loja do Google e depois iPhone | Cadastro aberto |

### Percentual por fase (01/01/2027)

Conta de itens prontos sobre itens da fase (meio item = feito em parte). Mede o que foi entregue, não o tempo que falta.

| Fase | Pronto | O que já está | O que falta |
|---|---|---|---|
| Base (antes das fases) | 10 de 10 = 100% | Site, contas, painel, cadastro do motorista, preço e categorias, corrida completa, mapas, antifraude, pedidos de privacidade, e-mails | nada |
| 1. Apps | 5 de 5 = 100% | Visual novo, telas em qualquer celular, voz da navegação, entrada com Google (homologação), sons e avisos | nada |
| 2. Teste do dono | 6 de 7 = 86% | Corrida com rota, e-mails, código de embarque, sons, entrada com Google nos dois apps, visual aprovado | Navegação na rua |
| 3. Produção pronta | 6,5 de 9 = 72% | Servidor 1.8.0 e painel 1.2.0 no ar, segredos e papel restrito, e-mail oficial, limpezas diárias (código), Mapbox (decisão do dono: segue como está); em parte: backup (restauração provada, falta o destino externo) | Trabalhador das corridas, chave dos avisos, destino do backup |
| 4. Funções que faltam | 5,5 de 7 = 79% | No teste: emergência avisa a central, conversa, lugares salvos, comentário na avaliação, documentos do motorista; em parte: tarifa no painel | Modo claro e o resto da tarifa |
| 5. Pagamento | 1 de 6 = 17% | Configuração no painel, com provedor de mentira | Provedor real, pagar no app, repasse e tela de ganhos, conciliação, primeira corrida completa em produção |
| 6. Abertura ao público | 0,5 de 7 = 7% | Rascunho dos textos legais | Advogado e publicação, Google em produção, STTU, loja do Google, iPhone, beta em Natal, lançamento |

## 2. A fila ordenada

**Este plano tem dois cortes do mesmo trabalho, e os dois são necessários.** Aqui, por **marco e
bloco** — a ordem em que a equipe executa, com as dependências. Em
[`plano-por-frente.md`](plano-por-frente.md), por **frente** — o que vai acontecer no painel admin, no
app do passageiro, no app do motorista e no site, cada um separado e em fases. Cada fase de lá diz a
que bloco daqui pertence, para as duas visões nunca divergirem.

Uma varredura de 03/12 achou **~160 itens em aberto** espalhados por 12 documentos. Ordenados, eles
são **12 blocos**. Cada bloco tem um objetivo e um "pronto"; um bloco só começa quando o de que ele
depende acabou. O detalhe item por item, com a fonte de cada um, está em
[`itens-abertos.md`](itens-abertos.md).

| # | Bloco | O que entrega | Quem | Depende de |
|---|---|---|---|---|
| **0** | **Em voo agora** | Portão de rota contra o padrão que falhou 5× num dia; migrações da configuração; limpar os 20 itens "não confirmados" | equipe | — |
| **1** | 🧑 **Sua primeira hora** | Segredos rotacionados, papel do banco ativo, conta Expo, build Android. **Destrava o M2 quase inteiro** | **só você** | — |
| **2** | **Configuração pelo painel** (F0–F2) | Mudar parâmetro de operação deixa de exigir deploy | equipe | Bloco 0 |
| **3** | **Pontas soltas do M5** | As dívidas da corrida + **os 4 critérios de carga que nunca foram medidos** | equipe | — |
| **4** | **Fechar o M4** | A rota que falta, a precisão dos endereços, e a tarifa com os **seus números** | equipe + 🧑 decisão 7 | — |
| **5** | 🧑 **Prova em aparelho real** | A primeira prova em telefone do projeto. Hoje não existe nenhuma | equipe + você | **Bloco 1** |
| **6** | **Fechar o M3 → abrir o cadastro** | Cumpre o compromisso público de 18/11 | 🧑 bucket + 3 decisões + ⚖️ | Blocos 1, 4 |
| **7** | **M6: pagamentos** | Cobrança, repasse, conciliação. **F3 e F4 podem ser feitos antes** de você escolher o gateway, com adaptador FAKE | equipe + 🧑 P1 + ⚖️ contador | Blocos 2, 3 |
| **8** | **M7: operação no painel** | Suporte, denúncia, bloqueio, auditoria por papel, push | equipe + 🧑 | Blocos 6, 7 |
| **9** | ⚖️ **M8: legal e LGPD** | 10 perguntas do advogado, seguro APP, retenção, Google Play | **advogado** | Blocos 6, 7, 8 |
| **10** | 🧑 **M8i: iOS** | Conta Apple, build, TestFlight. **Maior risco não estimável (R-01)** | só você destrava | Bloco 5 |
| **11** | **M9 e M10: beta e lançamento** | 300 corridas pagas, aprovação nas duas lojas | todos | Bloco 9 |
| — | **Trilha paralela** | Site, dívidas de UI e de processo. **Não bloqueia marco nenhum** — entra na folga | equipe | — |

### O caminho mais curto até o cadastro aberto

Se a pergunta for "o que eu faço para o projeto andar mais rápido", a resposta é uma sequência de
três coisas, e duas são suas:

1. **Bloco 1** (sua primeira hora) → destrava a prova em aparelho e metade do M2.
2. **Decisão 7** (tarifa e faixas da taxa, com o simulador na mão) → destrava o M4 e o gate do M3.
3. **Contratar o bucket** → fecha o M3.

Com esses três, a equipe fecha M2, M3 e M4 sem precisar de mais nada seu. Os blocos 0, 2, 3 e parte do
7 andam **em paralelo**, sem depender de você.

---

## 3. O que só você pode fazer

Nada aqui é opcional, e **nada aqui a equipe consegue fazer por você** — são contas, contratos,
decisões comerciais e acesso a produção. A ordem é de quem destrava mais.

| # | O quê | Quanto custa de você | Trava |
|---|---|---|---|
| F05c-1 | **Rotacionar os 4 segredos vazados** e a senha do Postgres | ~20 min no Easypanel | M2, e é exposição aberta hoje |
| F05c-2 | **Papel restrito do banco: FEITO em 29/12/2026**, conferido no contêiner de produção (18 de 18). Migração nova passa a rodar à parte, com a conta dona, antes do Deploy | feito | M2, antes de abrir o cadastro |
| F05c-3 | **Publicar os textos legais** em produção | ~5 min, depois do advogado | O cadastro responde 503 até isso |
| F06 | **Teste em aparelho Android.** A conta Expo existe e os dois primeiros APKs saíram verdes em 01/12; falta instalar e provar num telefone | ~15 min + aparelho | Teste de campo do M5 e toda prova em aparelho |
| D-13b | **Contratar o bucket de objetos no Brasil** | fornecedor | Fecha o M3 |
| STTU | **Procurar a STTU** pela lista de documentos exigidos em Natal | uma visita | Abrir o cadastro |
| 17a | **Conta de empresa no Google Play** | cadastro | M8 |
| 17b | **Conta Apple** | cadastro | M8i inteiro |
| D-11 | **Seguro APP**, com o corretor | conversa | M8 não fecha sem isso |
| P4 | **Validar o modelo fiscal com o contador** (4 perguntas prontas em `decisao-gateway-pagamento.md` §8) | conversa | M6 |

**Também seu, e sem substituto:** o advogado revisar Termos, Política e o checklist legal. Os textos
estão escritos com cada ponto que depende de fato jurídico marcado — as 11 frentes estão em
[`juridico/lacunas-que-faltam.md`](juridico/lacunas-que-faltam.md).

---

## 4. As decisões, e quando cada uma passa a bloquear

O calendário completo, com o padrão recomendado de cada uma e o que acontece se você não responder,
está em [`plano-mestre.md`](plano-mestre.md) §6 — **não vou duplicar aqui**. Esta é só a ordem:

| Quando | Decisão | Por que agora |
|---|---|---|
| **Primeiro** | **Decisão 7** — tarifa (bandeira, km, minuto, mínimo, dinâmica) e os cortes da faixa de 20–25% | Trava **abrir o cadastro** (compromisso público de 18/11), a tarifa do M4 e os textos jurídicos. O simulador existe para você calibrar: `tools/simulador-tarifa/index.html` |
| **Primeiro** | **D-03 / P1** — qual gateway, e P2 (quem paga a taxa), P5 (prazo de recebimento) | Trava o motorista virar recebedor (M3) e o M6 inteiro. Já respondida: **P3, formas de pagamento = Pix e cartão** (D-03a) |
| Antes dos documentos | **Decisão 9** — quem analisa documento, prazo e motivos de recusa | Sem a regra, a fila de revisão seria desenho sem critério |
| Antes do M5 fechar | **Decisão 15** — regras de cancelamento (estrutura pronta, valores seus) | Sem valor, cancelamento sai sem cobrança |
| Antes do build | **DN-07** — confirmar `com.vuumbora.passenger` / `.driver` | Trocar depois exige app novo na loja |
| Antes de abrir ao público | **DN-05** — aceitar o risco residual do achado médio da rodada 3c | Bloqueia abrir, não a produção fechada |
| Agora, pequena | **CP1 e CP2** — perfis `operacao` e `financeiro` podem editar/ver configuração? | Trava as telas de configuração; recomendação da Nova em `arquitetura-configuracao-painel.md` §7 |

---

## 5. Paridade com Uber e 99

O alvo (decisão **D-16**) é funcionalidade equivalente a Uber e 99, aprimorada. O mapa completo —
70 funcionalidades conferidas **no repositório**, não de memória — está em
[`paridade-uber-99.md`](paridade-uber-99.md).

**São 13 lacunas para competir no lançamento** (A1 a A13). Duas delas não tinham fatia em plano nenhum
e entram agora na fila:

| Lacuna | Por que importa | Para onde foi |
|---|---|---|
| **A6 — mapa real nas telas** | **O `@rnmapbox/maps` só existe em `(dev)/mapbox-check.tsx`.** Nenhuma tela de app mostra mapa de verdade: nem escolher destino, nem ver o motorista chegando. É o coração de um app de corrida, e não havia fatia para ele | Bloco 3, antes do teste de campo |
| **A9 — contato durante a corrida** | "Contato mascarado" está no MVP desde o começo e nunca teve fatia. O WebSocket já existe, então chat de texto é barato; a ligação mascarada é serviço pago à parte | Bloco 3 (chat) e trilha paralela (ligação) |

**Quatro lacunas estão presas em você, não na equipe:** A1 (Pix e cartão de verdade), A2 (repasse ao
motorista), A4 (a taxa por faixa de desempenho) e A5 (regras de cancelamento) — dependem de D-03, da
decisão 6, dos cortes da decisão 3 e da decisão 15.

### Onde a VuumBora pode ser melhor que as duas

Poucos e concretos, ancorados no que o projeto já tem de diferente:

1. **A taxa explicada em cada corrida.** As duas cobram um percentual que o motorista não consegue
   auditar. Aqui a taxa é por desempenho, e a oferta mostra o ganho exato — dá para explicar na tela
   por que é 22% e não 25%.
2. **Atendimento por uma pessoa de Natal**, com o número da corrida já na conversa e tempo de primeira
   resposta medido. É a vantagem que uma operação local tem e a nacional não consegue copiar.
3. **PIN de embarque sem exceção, imposto pelo servidor** — em todas as categorias, não só nas premium.
4. **Motorista favorito**, que já está implementado.

> ⚠️ **Não use este mapa em material de marketing ainda.** Nove células ficaram marcadas `(NC)` porque
> o site da 99 devolveu 429 e páginas da Uber devolveram 406 — PIN, chat e gravação de áudio na 99,
> categoria feminina, filtro de destino, nível do motorista, gorjeta, taxas de cancelamento e espera,
> objeto esquecido e tarifa dinâmica. Afirmar o que o concorrente faz ou não faz, sem conferir, é risco
> de publicidade comparativa indevida. Precisa de uma passada com navegador real.

**Seis perguntas são do advogado** (J1 a J6), e uma é imediata: se chamar a categoria de **"Conforto"**
ao lado do "Comfort" da Uber cria risco de marca. As outras: publicidade comparativa, usar azul e
amarelo ao lado da 99, registro no INPI, patentes e gravação de áudio.

**A regra do plágio, que vale em toda fatia.** Funcionalidade, fluxo e modelo de negócio são livres —
pedir corrida, estimar preço, despachar pelo mais próximo, rastrear em mapa e avaliar motorista são
como o setor funciona. **Não se copia marca, nome, logo, arte de tela, ícone característico ou texto
de copy** dos concorrentes, em nenhum arquivo do projeto, nem em marketing. A VuumBora tem identidade
própria (`identidade-visual.md`, `tipografia.md`) e é isso que a mantém do lado certo. Decisão D-16.

---

## 6. O que NÃO está provado

Esta seção existe para você nunca ser surpreendido. Nada aqui é especulação: é o que a equipe mediu e
o que ela **não** mediu.

| O quê | Situação |
|---|---|
| Quatro critérios de carga do M5 | **Nunca medidos**: p95 da oferta, queda de rede de 30 s, custo do favorito que recusa, vazamento de Motorista mulher |
| Qualquer coisa em aparelho real | **Nenhuma prova em Android ou iPhone.** Tudo foi provado em emulador, teste automatizado e API real — nunca num telefone. Depende do F06 |
| DKIM do domínio | Não verificável de fora; 23 seletores comuns sondados, nenhum responde |
| Retenção de dados | ✅ código pronto em 01/01/2027: o trabalhador limpa todo dia às 04:00 (`retention-sweep-service.ts`, migração `0063`). **Só vale em produção quando o trabalhador existir lá.** Candidatura, lista de espera e fila LGPD continuam manuais: o prazo é do advogado |
| `metro.config.js` do app do motorista | Sem dono em nenhuma zona; o ramo mock entra no bundle de release — inalcançável em execução, por desenho, conferido |
| As 2 rotas de dívida do portão | `GET /v1/admin/driver-applications/summary` e `.../:id` continuam sem teste de integração; o portão impede a lista crescer, não conserta estas |
| O limite do portão de rota | Prova que a rota foi alcançada por HTTP real, **não** que o estado anterior veio pela porta da frente |
| **Motorista online no app real** | ✅ código pronto em 29/12: GPS real, envio de posição e oferta que abre sozinha, provados pela tela web com servidor real. **Falta provar em Android** (tela apagada, notificação fixa, bateria) |
| **Corrida do motorista no servidor** | ✅ código pronto em 29/12: chegada, código de embarque, conclusão, cancelamento e retomada, provados pela tela web com servidor real. Falta Android |
| **Bairro na oferta** | ✅ publicado em produção em 30/12 (migração `0058` e API): a cotação guarda o bairro, o pedido copia e a oferta mostra. Ponto sem bairro no Mapbox continua "Bairro não informado" |
| **Busca e preço do passageiro no servidor** | ✅ código pronto em 30/12, provado pela tela web com servidor real: busca, pino, preço e pedido usam a mesma API e o mesmo modo (`VUUMBORA_RIDE`). O pagamento oferecido é só o de teste, o único que `POST /v1/trips` aceita. Falta Android real e o Mapbox ao vivo |
| **Lugares salvos e atalhos Casa/Trabalho** | Não existem no servidor. No app real ficam escondidos (só aparecem no simulador) |
| **Trabalhador em produção** | O serviço que despacha as corridas (`apps/api/Dockerfile.worker`) só existe na homologação |
| **Backup automático** | `scripts/backup/` está escrito; o serviço `vuumbora-backup` não existe em produção |
| Uma chave só cifra tudo | Sem versão de chave nem rotação. De pé em homologação (falha fechada); precisa de rotação antes de abrir ao público |

---

## 7. Como este arquivo se mantém vivo

Atualizar **ao fechar cada marco e ao responder cada decisão** — não a cada commit, para não virar
diário. O diário é o `PROGRESSO.md`. Se este arquivo contradisser qualquer outro documento de plano,
**este vale**, e o outro deve ser corrigido ou marcado como substituído.
