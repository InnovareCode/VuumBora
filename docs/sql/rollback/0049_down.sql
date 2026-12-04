-- Reverte 0049. Rodar com a credencial DONA do banco.
BEGIN;

ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_block_complete;

DELETE FROM schema_migrations WHERE id = '0049_accounts_block_complete.sql';

COMMIT;
