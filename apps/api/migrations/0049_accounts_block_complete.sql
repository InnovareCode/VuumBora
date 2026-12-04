-- PG-52 (fase A0, docs/arquitetura-antifraude-e-fila-lgpd.md §A3): fecha a assimetria que a própria 0048
-- deixou registrada de propósito. `drivers_suspension_complete` (0024) já exige autor+motivo sempre que
-- `status='suspended'`; `accounts` não tinha o equivalente porque, na época, um bloqueio automático futuro
-- não teria autor humano para `blocked_by` — e esse bloqueio automático nunca chegou a existir: o desenho
-- da Nova resolveu o antifraude por OUTRO caminho (contenção temporária, `risk_holds`, fases A1/A3). O
-- sistema nunca vai gravar `status='blocked'` sozinho; quem bloqueia é sempre um humano, pela fila. Com
-- essa decisão tomada, o CHECK que a 0048 deixou de fora pode entrar.
--
-- Os seis testes (quatro arquivos) que simulavam "conta bloqueada" com UPDATE direto em `accounts.status`,
-- sem os três campos, passam a usar o ajudante de fixture `blockAccountForTest`
-- (apps/api/test/helpers/harness.ts) — resolve os seis SEM afrouxar o CHECK.
--
-- Zero downtime: `NOT VALID` (não escaneia, só bloqueia DDL concorrente por um instante) + `VALIDATE
-- CONSTRAINT` (escaneia sem travar leitura/escrita) na MESMA migração, depois de confirmar que não há
-- linha órfã — mesma receita da 0019/0021 para constraint nova em tabela com dados.
--
-- Reversão: docs/sql/rollback/0049_down.sql

DO $$
DECLARE
    v_orphans INTEGER;
BEGIN
    SELECT count(*) INTO v_orphans FROM accounts
     WHERE status = 'blocked' AND num_nulls(blocked_at, blocked_by, block_reason) > 0;
    IF v_orphans > 0 THEN
        RAISE EXCEPTION '0049: % conta(s) com status=''blocked'' sem blocked_at/blocked_by/block_reason — a validação do CHECK accounts_block_complete falharia', v_orphans;
    END IF;
END;
$$;

ALTER TABLE accounts
    ADD CONSTRAINT accounts_block_complete CHECK (
        status <> 'blocked' OR num_nulls(blocked_at, blocked_by, block_reason) = 0
    ) NOT VALID;

ALTER TABLE accounts VALIDATE CONSTRAINT accounts_block_complete;
