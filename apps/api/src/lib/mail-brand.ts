/**
 * Marca visual do e-mail: cores e logo embutida por CID.
 *
 * Cores: os MESMOS HEX de `VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json`
 * (comentado ao lado de cada um — quem mudar o token lembra de atualizar aqui). Não
 * importamos o JSON em runtime porque o Dockerfile de `apps/api` só copia
 * `packages/domain` e `apps/api` para o contexto do build (ver o cabeçalho do
 * Dockerfile sobre o custo de puxar mais um caminho pro contexto) — arrastar
 * `VuumBora_Claude_Design_System` para dentro da imagem só por causa de 11 cores
 * de e-mail não compensa o risco de quebrar o build no servidor de novo.
 *
 * Logo: arquivo próprio em `apps/api/assets/logo-vuumbora.png` (cópia do PNG já
 * otimizado usado pelo site, ~34 KB) — `apps/api/Dockerfile` e `Dockerfile.worker`
 * copiam essa pasta para a imagem final (`./assets`), do mesmo jeito que já fazem
 * com `migrations` e `scripts`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAIL_COLORS = {
  background: '#070D18', // color.background.base
  surface: '#111B2A', // color.background.surface
  elevated: '#192536', // color.background.elevated
  border: '#2D3A4C', // color.border.default
  yellow: '#FFCC00', // color.brand.yellow
  yellowDeep: '#FEA101', // color.brand.yellowDeep
  navy: '#0C111B', // color.brand.navy / color.text.onYellow
  white: '#FFFFFF', // color.brand.white / color.text.primary
  textSecondary: '#B9C4D2', // color.text.secondary
  textMuted: '#8D9AAC', // color.text.muted
} as const;

export const LOGO_CID = 'vuumbora-logo';
export const LOGO_WIDTH = 208;
export const LOGO_HEIGHT = 51; // proporção original 480x118, arredondado

const LOGO_FILENAME = 'logo-vuumbora.png';
const MAX_LOGO_BYTES = 40 * 1024;

export interface LogoAttachment {
  readonly filename: string;
  readonly cid: string;
  readonly content: Buffer;
  readonly contentType: 'image/png';
}

let cached: LogoAttachment | null | undefined;

function logoPath(): string {
  // Dev (tsx, a partir de src/lib) e produção (dist/lib, depois de compilado) têm a MESMA
  // profundidade a partir da raiz de `apps/api` — ver o Dockerfile: `dist` cai direto em
  // `/app/dist`, e `assets` é copiado para `/app/assets`, então subir 2 níveis acerta os dois.
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', LOGO_FILENAME);
}

/**
 * Lê a logo UMA vez por processo. Nunca lança: sem o arquivo (ou pesado demais), o e-mail sai
 * sem a imagem — o layout não depende dela (nome da marca também está em texto no cabeçalho).
 */
export function loadLogoAttachment(log?: { warn(obj: Record<string, unknown>): void }): LogoAttachment | null {
  if (cached !== undefined) return cached;
  try {
    const content = readFileSync(logoPath());
    if (content.byteLength > MAX_LOGO_BYTES) {
      log?.warn({ event: 'mail_logo_too_heavy', bytes: content.byteLength, maxBytes: MAX_LOGO_BYTES });
      cached = null;
    } else {
      cached = { filename: LOGO_FILENAME, cid: LOGO_CID, content, contentType: 'image/png' };
    }
  } catch (err) {
    log?.warn({ event: 'mail_logo_missing', message: err instanceof Error ? err.message : String(err) });
    cached = null;
  }
  return cached;
}

/** Só para teste: força reler o arquivo na próxima chamada. */
export function resetLogoCacheForTest(): void {
  cached = undefined;
}
