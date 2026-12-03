-- Configuração do gateway de pagamento, editável pelo painel (arquitetura de configuração editável,
-- `docs/arquitetura-configuracao-painel.md` §2.3, F3). Mesmo padrão do Moda Shop
-- (`backend/src/lib/gateway-config.ts`), em SQL da VuumBora. NENHUM `PAYMENT_*` no ambiente: a VuumBora
-- nunca cobrou, então esta migração é a fonte única desde o primeiro dia (sem seed de variável).
--
-- payment_gateway_configs: UMA LINHA POR PROVEDOR (nunca singleton por id — a lição do Moda Shop, que
-- sofreu quando entrou o segundo provedor). `provider` é texto livre de propósito (gateway novo sem
-- migração); o tipo FECHADO mora no registro do código (`payments/registry.ts`, Vega), não aqui.
-- `environment` seleciona qual par de credenciais vale (SANDBOX/PRODUCTION); os dois pares convivem na
-- mesma linha para trocar de ambiente sem perder a credencial do outro.
--
-- Segredo SEMPRE em coluna `*_enc` (AES-256-GCM, `lib/secret-box.ts`, formato `v1.iv.tag.texto`, AAD por
-- slot `vb:payment:<PROVIDER>:<ENV>:<campo>` — Vega). NUNCA texto claro. `*_public_key` não é segredo (vai
-- ao app para tokenizar cartão).
--
-- payment_settings: singleton (id=1), roteamento por família — `pix_provider`/`card_provider` com dono
-- INDEPENDENTE desde o primeiro dia (Pix e cartão podem ter fornecedores diferentes). `'NONE'` é escolha
-- comercial legítima (família desligada): não precisa bater com nenhuma linha de `payment_gateway_configs`
-- — o fail-closed é o código não achar adaptador para rotear, não uma FK.
--
-- Privilégio: payment_gateway_configs → SELECT, INSERT, UPDATE (a linha nasce quando o dono configura o
-- provedor por GET/POST /v1/admin/settings/payment/providers/:provider pela primeira vez);
-- payment_settings → SELECT, UPDATE (a linha vem semeada por esta migração, nunca INSERT). Nunca
-- DELETE/TRUNCATE nas duas — "remover segredo" é UPDATE ... SET x_enc = NULL, auditado pela rota (Vega).
--
-- Reversão: docs/sql/rollback/0041_down.sql.

CREATE TABLE IF NOT EXISTS payment_gateway_configs (
    provider                 TEXT        PRIMARY KEY,
    environment              TEXT        NOT NULL DEFAULT 'SANDBOX',
    prod_access_token_enc    TEXT        NULL,
    prod_webhook_secret_enc  TEXT        NULL,
    prod_public_key          TEXT        NULL,
    test_access_token_enc    TEXT        NULL,
    test_webhook_secret_enc  TEXT        NULL,
    test_public_key          TEXT        NULL,
    -- NULL = padrão "VUUMBORA" (texto na fatura do cartão); quando definido, maiúsculas/dígitos/espaço.
    statement_descriptor     TEXT        NULL,
    -- Só NÃO-segredo específico do fornecedor (ex.: client_id do OAuth do MP, id da conta Pagar.me).
    extra                    JSONB       NOT NULL DEFAULT '{}',
    updated_by               UUID        NULL REFERENCES admin_users (id),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    config_version           BIGINT      NOT NULL DEFAULT 1,
    CONSTRAINT payment_gateway_configs_provider_format CHECK (provider ~ '^[A-Z][A-Z0-9_]{1,39}$'),
    CONSTRAINT payment_gateway_configs_environment_valid CHECK (environment IN ('SANDBOX', 'PRODUCTION')),
    CONSTRAINT payment_gateway_configs_statement_descriptor_format CHECK (
        statement_descriptor IS NULL OR statement_descriptor ~ '^[A-Z0-9 ]{1,13}$'),
    CONSTRAINT payment_gateway_configs_extra_is_object CHECK (jsonb_typeof(extra) = 'object')
);

COMMENT ON TABLE payment_gateway_configs IS
    'Gateway de pagamento, uma linha por provedor (consulta SEMPRE por provider, nunca por id). Segredo cifrado em coluna *_enc; o tipo fechado de provider mora no registro do código, não aqui.';
COMMENT ON COLUMN payment_gateway_configs.environment IS 'Qual par de credenciais (SANDBOX/PRODUCTION) está ativo para este provedor.';
COMMENT ON COLUMN payment_gateway_configs.extra IS 'Só dado NÃO-segredo específico do fornecedor (ex.: client_id, id de conta). Segredo nunca entra aqui.';

CREATE TABLE IF NOT EXISTS payment_settings (
    id             SMALLINT    PRIMARY KEY DEFAULT 1,
    -- 'NONE' = família desligada (escolha comercial legítima); não precisa existir em payment_gateway_configs.
    pix_provider   TEXT        NOT NULL DEFAULT 'NONE',
    card_provider  TEXT        NOT NULL DEFAULT 'NONE',
    updated_by     UUID        NULL REFERENCES admin_users (id),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    config_version BIGINT      NOT NULL DEFAULT 1,
    CONSTRAINT payment_settings_singleton CHECK (id = 1),
    CONSTRAINT payment_settings_pix_provider_format CHECK (pix_provider = 'NONE' OR pix_provider ~ '^[A-Z][A-Z0-9_]{1,39}$'),
    CONSTRAINT payment_settings_card_provider_format CHECK (card_provider = 'NONE' OR card_provider ~ '^[A-Z][A-Z0-9_]{1,39}$')
);

COMMENT ON TABLE payment_settings IS
    'Roteamento de pagamento: qual provedor atende Pix e qual atende cartão. Sem coluna enabled separada — família desligada é pix_provider/card_provider = NONE.';

INSERT INTO payment_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS payment_gateway_configs_set_updated_at ON payment_gateway_configs;
CREATE TRIGGER payment_gateway_configs_set_updated_at BEFORE UPDATE ON payment_gateway_configs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS payment_gateway_configs_bump_config_version ON payment_gateway_configs;
CREATE TRIGGER payment_gateway_configs_bump_config_version BEFORE UPDATE ON payment_gateway_configs
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

DROP TRIGGER IF EXISTS payment_settings_set_updated_at ON payment_settings;
CREATE TRIGGER payment_settings_set_updated_at BEFORE UPDATE ON payment_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS payment_settings_bump_config_version ON payment_settings;
CREATE TRIGGER payment_settings_bump_config_version BEFORE UPDATE ON payment_settings
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

CREATE OR REPLACE FUNCTION payment_settings_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'payment');
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS payment_gateway_configs_notify_changed ON payment_gateway_configs;
CREATE TRIGGER payment_gateway_configs_notify_changed AFTER INSERT OR UPDATE ON payment_gateway_configs
    FOR EACH ROW EXECUTE FUNCTION payment_settings_notify_changed();
DROP TRIGGER IF EXISTS payment_settings_notify_changed ON payment_settings;
CREATE TRIGGER payment_settings_notify_changed AFTER UPDATE ON payment_settings
    FOR EACH ROW EXECUTE FUNCTION payment_settings_notify_changed();

-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova
-- (SELECT/INSERT/UPDATE/DELETE); o REVOKE é aqui. Nunca derruba o boot.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0041] o papel vuumbora_api não existe; pagamento segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        REVOKE DELETE, TRUNCATE ON payment_gateway_configs FROM vuumbora_api;
        GRANT SELECT, INSERT, UPDATE ON payment_gateway_configs TO vuumbora_api;
        -- A linha de payment_settings vem só desta migração: nem INSERT.
        REVOKE INSERT, DELETE, TRUNCATE ON payment_settings FROM vuumbora_api;
        GRANT SELECT, UPDATE ON payment_settings TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0041] sem permissão para ajustar grants; pagamento segue só com o operador.';
    END;
END;
$$;
