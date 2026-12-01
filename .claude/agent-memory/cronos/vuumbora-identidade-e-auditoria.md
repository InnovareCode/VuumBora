---
name: vuumbora-identidade-e-auditoria
description: Migracoes 0010-0012, 0014 e 0019 (contas por tipo, tokens, codigos de e-mail, audit_log inviolavel, idade 18+ e aceite de documentos), armadilhas de papel/credencial, numeracao e teste local
metadata:
  type: project
---

Migracoes 0010 (accounts com account_type, account_credentials, devices), 0011 (refresh_token_families,
refresh_tokens, rotate_refresh_token(), login_attempts com scope, login_failures_in_window(), access_log),
0012 (triggers append-only em admin_audit_log + papel `vuumbora_api`), 0014 (account_email_codes +
issue_email_code/consume_email_code/reset_password_with_code), 0019 (accounts.birth_date + account_consents).
0013, 0016, 0017 (privilegio minimo do papel) e 0018 (teto cumulativo do codigo de redefinicao) sao da Vega.
Rollback em docs/sql/rollback/00NN_down.sql (fora de migrations/ porque o runner aplica todo .sql).
Ordem de rollback: inversa (0019, 0018, 0017, 0016, 0014, 0012, 0011, 0010). Producao esta na 0009.

**Decisao do dono 21/11/2026:** contas SEPARADAS (account_roles removida), e-mail unico por
(account_type, email) [hipotese a confirmar], public_id unico global, e-mail verificado obrigatorio
(trigger recusa familia de token e rotate trata como account_inactive), recuperacao so por e-mail.
Idade minima 18 anos (passageiro e motorista); versoes dos Termos/Privacidade AINDA nao existem.

**0019 (idade e aceite) — decisoes:**
- birth_date e NULLABLE de proposito; "obrigatoria" mora no trigger accounts_enforce_birth_date (INSERT sem data
  recusado 23502, exceto status 'deleted'; conta anterior sem data segue atualizavel). 18 anos = trigger, nao CHECK com
  now(); corte no fuso America/Fortaleza (nao o da sessao: servidor em UTC erraria 3h/dia). Erros trazem
  err.constraint: accounts_birth_date_min_age / _not_future / _plausible (CHECK >= 1900). Mensagem nunca ecoa a data.
- account_consents: trigger append-only (vale ate para o dono) + REVOKE UPDATE/DELETE/TRUNCATE do vuumbora_api.
  accepted_at SEMPRE now() do banco (valor enviado e descartado). Unica mutacao: ip_hash -> NULL (minimizacao).
  DELETE so em cascata da exclusao da conta (pg_trigger_depth()>1 e conta ja ausente). SEM trigger de TRUNCATE:
  os testes usam `TRUNCATE accounts CASCADE`, que passaria por ele.
- Backup: restore COMPLETO preserva accepted_at (gatilhos so nascem depois dos dados). Restore data-only COM gatilhos
  reescreve accepted_at para now() — medido; usar --disable-triggers / session_replication_role=replica.

**0021 (versoes dos documentos legais, M-3 do Orion) — decisoes:**
- `legal_document_versions` (document terms_of_use|privacy_policy, audience passenger|driver, version, text_sha256, requires_reacceptance,
  published_at) imutavel: gatilho vale ate para o dono + vuumbora_api so SELECT. "Vigente" e DERIVADA (view legal_current_versions, maior
  published_at por par), nao coluna `retired_at`: marcar a anterior exigiria UPDATE em linha imutavel. Unica por construcao; gatilho
  exige published_at estritamente crescente sob pg_advisory_xact_lock (relogio lido DEPOIS do lock). Publicar = vigorar (sem agendamento).
- account_consents ganhou audience + text_sha256 (NULLABLE: aceite legado nao tem como ganhar hash); o gatilho PREENCHE os dois
  (audience = tipo da conta; hash = do catalogo) e recusa versao nao publicada (23503 account_consents_version_published) ou
  superada (23514 ..._version_current). FK composta de 4 colunas (document,audience,version,sha) segura ate com gatilho desligado.
- Reaceite: `legal_pending_for_account(conta)` e a unica definicao: em dia = aceitou versao publicada >= ultima MATERIAL
  (requires_reacceptance=true); pendente lista a VIGENTE. Aceite legado (sem hash) nao conta. COALESCE('-infinity') cobre par sem material.
- UPDATE do aceite agora compara a LINHA INTEIRA (`NEW IS NOT DISTINCT FROM (OLD com ip_hash NULL)`): coluna nova no futuro entra sozinha.
- Hash do texto vazio e recusado por CHECK (pipe que falhou). `url` NAO fica no banco (host muda, linha e imutavel); corpo do texto
  no banco = decisao aberta, tem de ser antes da 1a publicacao (depois nenhuma linha publicada pode ganhar corpo).
- Armadilhas medidas: `TRUNCATE tabela_referenciada_por_FK` (sem CASCADE) cai em 0A000 ANTES do gatilho; so o CASCADE chega ao gatilho
  (por isso o gatilho de TRUNCATE existe: sem ele `TRUNCATE catalogo CASCADE` apagaria os aceites). Default privileges da 0012 valem
  para VIEW tambem (REVOKE explicito). Rollback tem de devolver a funcao do gatilho a forma anterior ANTES de dropar colunas; schema
  pos-rollback == schema pre-migracao (pg_dump --schema-only, so os tokens \restrict aleatorios diferem). A 0021 QUEBRA o cadastro
  atual por desenho (gatilho exige versao publicada): fixtures dos testes da API precisam publicar versao com o dono.

**Armadilhas que valem reusar:**
- Numeracao de migracao colide quando duas frentes criam em paralelo (0018 nasceu duplicada: Vega e eu). Antes de salvar
  `ls migrations` E `ls rollback`; quem chegou depois renomeia. O rollback tem o MESMO nome da migracao: eu sobrescrevi
  o 0018_down.sql da Vega com `cat >` sem checar. Sempre `[ -e arquivo ]` antes de criar arquivo de rollback.
- Inviolabilidade em 2 camadas: trigger (vale ate para o dono) + papel sem UPDATE/DELETE (so fecha
  quando a API conecta com `vuumbora_api`). Mesmo codigo 42501 nas duas: a matriz has_table_privilege e que isola a camada 2.
- Tabela nova: default privileges da 0012 dao DML completo ao papel -> a migracao faz o proprio REVOKE e entra na matriz
  de test/runtime-role.test.ts (WRITES), que reprova tabela fora dela.
- Papel restrito NAO migra: por isso `MIGRATION_DATABASE_URL` (migrate.ts). Medido.
- Papel e do cluster, nao do banco; migracao nao pode ter senha. LOGIN via docs/sql/ativar-papel-api.sql.
- Hash de IP/identificador = HMAC com pepper (hex 64, CHECK length = 64). Codigo de 6 digitos idem (sha256 puro se
  desfaz em ms); a defesa real e o limite de tentativas, contado DENTRO da funcao (excecao desfaria a contagem).
- Identificador do limite de login deve incluir o TIPO da conta ('passenger:email'), senao errar senha de
  um tipo bloqueia o outro.
- Erro de banco nao tratado vira 503 'unavailable' na API: coluna NOT NULL nova derruba o cadastro ate o codigo enviar o dado.
- Testes exigem banco terminado em `_test` e truncam tabelas.
- Teste local: PG 18 em C:/Program Files/PostgreSQL/18/bin; initdb em scratchpad (-A trust, --locale=C, -U postgres), porta
  escolhida pelo Atlas na tarefa (0021: 5439; 5432/5434/5437/5438 sao de outros — checar `netstat` antes). `pg_ctl start -w`
  dentro do Bash TRAVA (herda o pipe): `(nohup pg_ctl start -D dir -o "-p PORTA" -l log -W >/dev/null 2>&1 &)` e checar com
  pg_isready. Ao rodar a suite da API em PG proprio: DATABASE_URL no shell + `DOTENV_CONFIG_PATH` apontando uma copia do
  `.env.example` SEM as linhas de DATABASE_URL (o .env do repo tem a DATABASE_URL do dono; desde 11/2026 a suite exige
  ALLOWED_ORIGINS, entao arquivo inexistente nao serve mais — medido na 0024). Role de teste com `ALTER ROLE vuumbora_api LOGIN` (trust) para provar privilegio por conexao REAL, nao so
  SET ROLE. psql aplica cada .sql e schema_migrations precisa existir antes (0012 faz REVOKE nela).
  Runner: `DATABASE_URL=... node --import tsx test/helpers/run-migrate.ts` (cria o banco e migra, via prepararBanco).
- **Armadilha medida (01/12/2026): `initdb -A trust --locale=C -U postgres` SEM `-E UTF8` nasceu `SQL_ASCII`** nesta
  máquina (PG 18/Windows) — `length()` passou a contar BYTES, não caracteres. Sintoma: um teste de rótulo em NFC
  (`quote-routes.test.ts`, "forma decomposta vira a composta") falhava com 503 `unavailable` (23514
  `fare_quotes_labels_len`, 'é' de 2 bytes contando como 2 "caracteres") — não é bug de schema nem de app, é o
  cluster de teste errado. Sempre `initdb ... -E UTF8` e confirmar com `SHOW server_encoding` antes de migrar.
