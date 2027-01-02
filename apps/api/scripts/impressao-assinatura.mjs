// Mostra a impressão da chave de assinatura do backup, para colar em BACKUP_SIGNER_FINGERPRINT no serviço
// vuumbora-backup. Rodar no contêiner da API: node scripts/impressao-assinatura.mjs
// A impressão não é segredo; a chave nunca é impressa. Mesmo cálculo de src/lib/backup-signature.ts.
import { createHash, hkdfSync } from 'node:crypto';

const raw = process.env.ADMIN_TOTP_ENCRYPTION_KEY;
if (!raw) {
  console.error('ADMIN_TOTP_ENCRYPTION_KEY ausente neste contêiner.');
  process.exit(1);
}
const signingKey = Buffer.from(hkdfSync('sha256', Buffer.from(raw, 'utf8'), Buffer.alloc(0), 'vuumbora-backup:assinatura:v1', 32));
console.log(createHash('sha256').update(signingKey).digest('hex'));
