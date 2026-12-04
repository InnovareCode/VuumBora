-- Fecha o PG-03/CD-02 (`docs/itens-abertos.md`, bloco 3): até aqui `driver_category_eligibility` (0028)
-- só tinha gatilho e tabela — nenhuma rota para o admin conceder/revogar categoria MODIFIER
-- (motorista_mulher, pet) a um motorista específico. O painel não conseguia dizer "este motorista pode
-- rodar nesta categoria".
--
-- ---------- O que muda aqui ----------
--
--   status ganha 'revoked'      a concessão ativa pode ser TIRADA (admin-driver-category-service.ts). Reusa
--                                `rejected`? Não — semanticamente são coisas diferentes ("nunca foi aprovado"
--                                vs. "foi aprovado, usado, e depois retirado"), e o painel/auditoria precisam
--                                distinguir as duas histórias.
--   decision_idempotency_key    MESMO padrão de `driver_applications.decision_idempotency_key` (migração
--                                0008): guarda a `Idempotency-Key` da última concessão/revogação, para o
--                                serviço distinguir replay (mesma chave) de tentativa nova com a linha já
--                                decidida (409).
--   driver_category_eligibility_guard (gatilho) passa a cobrar "só motorista approved pode estar ACTIVE" em
--                                QUALQUER UPDATE que leve a `active`, não só no INSERT. Antes, conceder por
--                                UPDATE (reativar uma linha `revoked`/`rejected`/`pending`) driblava a defesa
--                                — só o caminho de INSERT (candidatura nova) era coberto.
--
-- ---------- Decisão de produto (declarada aqui porque é o gatilho quem a aplica) ----------
--
--   Quem concede/revoga: papel `dono`/`operacao` no admin (mesma matriz de `driver-applications`,
--   `docs/decisoes-do-dono.md`) — NÃO exige step-up (reautenticação): é uma decisão de CASO (um motorista
--   específico), no mesmo gênero de aprovar/recusar candidatura, revisar documento ou suspender motorista —
--   nenhuma dessas rotas hoje pede step-up. Step-up neste projeto é reservado para mutação de CONFIGURAÇÃO
--   (SMTP, despacho, categorias GLOBAIS, geografia, armazenamento — `admin-operations-settings-service.ts`),
--   não para decisão individual sobre uma conta.
--
--   Revogável: SIM, sempre (daí o `revoked` acima).
--
--   Corrida em andamento quando a categoria é retirada: NADA acontece a ela. A revogação só filtra a
--   PRÓXIMA busca de candidatos do despacho (`dispatch/repository.ts`, `status = 'active'` lido no
--   INSTANTE da busca) — não existe coluna "categoria usada" em `trips` nem gatilho que olhe para
--   `driver_category_eligibility` depois do motorista já atribuído. É o MESMO princípio que
--   `drivers_offline_on_exit` (0028) já aplica: tirar o motorista do ar (suspensão) também não cancela a
--   corrida que já está em andamento com ele.
--
-- Zero downtime: só `ALTER TABLE ADD COLUMN` (sem DEFAULT que reescreva) e troca de CHECK/função — nenhuma
-- tabela é reescrita, nenhum dado existente viola o CHECK novo (só ACRESCENTA um valor aceito).
--
-- Reversão: docs/sql/rollback/0047_down.sql

ALTER TABLE driver_category_eligibility
    ADD COLUMN IF NOT EXISTS decision_idempotency_key TEXT NULL;

ALTER TABLE driver_category_eligibility
    DROP CONSTRAINT IF EXISTS driver_category_eligibility_status_valid;
ALTER TABLE driver_category_eligibility
    ADD CONSTRAINT driver_category_eligibility_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'active', 'revoked'));

COMMENT ON TABLE driver_category_eligibility IS
    'Elegibilidade por categoria MODIFIER (§3.4): motorista_mulher (requires_approval), pet/entrega (opt_in). attributes é minimização de dado sensível. status=revoked (0047): concessão do admin retirada — a corrida em andamento NÃO é afetada (só a próxima busca do despacho).';

CREATE OR REPLACE FUNCTION driver_category_eligibility_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.category_slug IS DISTINCT FROM OLD.category_slug) THEN
        RAISE EXCEPTION 'driver_category_eligibility: motorista e categoria são a identidade da linha, imutáveis'
            USING ERRCODE = '42501', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_identity_immutable';
    END IF;

    -- "FK condicionada por outra coluna" (docs/plano-sistema-dados.md): só categoria MODIFIER entra aqui.
    -- base_tier (vuumbora/conforto) é elegibilidade automática via vehicles.category_slug, fora desta tabela.
    IF NOT EXISTS (SELECT 1 FROM ride_categories rc WHERE rc.slug = NEW.category_slug AND rc.kind = 'modifier') THEN
        RAISE EXCEPTION 'driver_category_eligibility: categoria "%" não é modifier', NEW.category_slug
            USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_modifier';
    END IF;

    -- §10: "elegibilidade só para motorista approved". Duas situações exigem a checagem: TODO insert
    -- (candidatura nova, qualquer status inicial — comportamento original da 0028) E qualquer UPDATE que
    -- leve a `active` (0047: a concessão do admin pode REATIVAR uma linha pending/rejected/revoked por
    -- UPDATE, e esse caminho precisa da MESMA defesa). UPDATE que NÃO vai para `active` (ex.: active ->
    -- revoked) não precisa — revogar não exige que o motorista continue approved.
    IF (TG_OP = 'INSERT' OR NEW.status = 'active') AND NOT EXISTS (SELECT 1 FROM drivers d WHERE d.account_id = NEW.driver_id AND d.status = 'approved') THEN
        RAISE EXCEPTION 'driver_category_eligibility: só motorista approved pode se candidatar/optar por categoria'
            USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_approved_driver';
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
    END IF;
    RETURN NEW;
END;
$$;
