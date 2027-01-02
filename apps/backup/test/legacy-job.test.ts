import './helpers/setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLegacySuccessLine, runLegacyBackup } from '../src/legacy-job.js';

const SCRIPT = process.env['BACKUP_LEGACY_SCRIPT_PATH']!;

test('rotina antiga: a senha do banco chega por ambiente e nunca por argumento do pg_dump', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vuumbora-legacy-test-'));
  const bin = path.join(dir, 'bin');
  const record = path.join(dir, 'pg_dump.txt').replaceAll('\\', '/');
  const before = process.env['PATH'];
  try {
    await fs.mkdir(bin);
    // pg_dump falso: anota como foi chamado e grava um "dump" do tamanho mínimo aceito.
    await fs.writeFile(
      path.join(bin, 'pg_dump'),
      `#!/bin/sh\nprintf 'args=%s\\nhost=%s\\nuser=%s\\ndb=%s\\npass=%s\\numask=%s\\n' "$*" "$PGHOST" "$PGUSER" "$PGDATABASE" "$PGPASSWORD" "$(umask)" > '${record}'\nfor a in "$@"; do case "$a" in --file=*) head -c 2048 /dev/zero > "\${a#--file=}";; esac; done\n`,
      { mode: 0o755 },
    );
    await fs.writeFile(path.join(bin, 'pg_restore'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    process.env['PATH'] = `${bin}${path.delimiter}${before}`;

    const { stdout } = await runLegacyBackup(SCRIPT, {
      DATABASE_URL: 'postgres://dono:s%40nha-de-teste@banco.test:6543/vuumbora_test',
      BACKUP_PASSPHRASE: 'frase-de-teste',
      BACKUP_DIR: path.join(dir, 'backups').replaceAll('\\', '/'),
    });

    const seen = await fs.readFile(record, 'utf8');
    const args = seen.split('\n')[0]!;
    assert.match(args, /--format=custom/);
    assert.doesNotMatch(args, /nha-de-teste|postgres:\/\//);
    assert.match(seen, /^host=banco\.test\nuser=dono\ndb=vuumbora_test\npass=s@nha-de-teste\numask=0*77$/m);

    const parsed = parseLegacySuccessLine(stdout);
    assert.match(parsed.fileName ?? '', /^vuumbora-\d{8}T\d{6}Z\.dump\.enc$/);
    assert.ok((parsed.sizeBytes ?? 0) > 2048);
  } finally {
    process.env['PATH'] = before;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
