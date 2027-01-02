/**
 * PRIMEIRO import de todo teste de integração: fixa `DATABASE_URL` (e o resto do ambiente) ANTES
 * de `src/env.ts` carregar — ele lê `process.env` na hora do import, então qualquer import de
 * código de produção ANTES deste arquivo já travaria com o `DATABASE_URL` errado (ou ausente).
 * Mesmo motivo/mesmo padrão do `apps/api/test/helpers/setup.ts`. Recusa banco fora de "_test".
 */
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { testDatabaseUrl } from './db.js';

process.env['DATABASE_URL'] = testDatabaseUrl();

const repoRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..');
process.env['BACKUP_LEGACY_SCRIPT_PATH'] ??= path.join(repoRoot, 'scripts', 'backup', 'backup-postgres.sh');
process.env['BACKUPS_DIR'] ??= process.env['BACKUP_TEST_SCRATCH_DIR'] ?? path.join(os.tmpdir(), 'vuumbora-backup-test-scratch');
process.env['BACKUP_PASSPHRASE'] ??= 'frase-de-teste-nao-usar-em-producao';
process.env['BACKUP_TICK_INTERVAL_MS'] ??= '50';

