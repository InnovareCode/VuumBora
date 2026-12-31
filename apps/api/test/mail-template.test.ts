/** Molde visual do e-mail: escape de dado hostil, logo por CID e o envio real contra o SMTP falso. */
import './helpers/setup.js';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { buildCodeMail, greetingFor } from '../src/lib/identity-mail.js';
import { readEnvSmtp } from '../src/lib/email-env.js';
import { LOGO_CID, MAIL_COLORS, loadLogoAttachment, resetLogoCacheForTest } from '../src/lib/mail-brand.js';
import { escapeHref, escapeHtml, renderMailHtml } from '../src/lib/mail-template.js';
import { parseEncryptionKey } from '../src/lib/secret-box.js';
import { createSmtpMailer } from '../src/services/mailer.js';
import { startFakeSmtp, type FakeSmtp } from './helpers/fake-smtp.js';
import { pool, prepareDatabase, shutdown } from './helpers/harness.js';

before(prepareDatabase);
after(shutdown);

describe('escape do molde de e-mail', () => {
  test('escapeHtml neutraliza tag, aspas e &', () => {
    assert.equal(escapeHtml(`<img src=x onerror=alert(1)>&"'`), '&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#39;');
  });

  test('parágrafo e saudação hostis nunca viram tag/atributo no HTML final', () => {
    const html = renderMailHtml({
      preheader: 'x',
      heading: 'h',
      greeting: `Olá, <img src=x onerror=alert(1)>!`,
      paragraphs: ['<script>alert(1)</script>', 'texto normal'],
      warnings: ['</td></tr></table><b>aviso falso</b>'],
    });
    for (const forbidden of ['<script>', '<img src=x', '<b>aviso falso</b>', '</td></tr></table>']) {
      assert.ok(!html.includes(forbidden), `vazou sem escapar: ${forbidden}`);
    }
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('texto normal'));
  });

  test('escapeHref só aceita http(s); qualquer outro esquema vira "#"', () => {
    assert.equal(escapeHref('javascript:alert(1)'), '#');
    assert.equal(escapeHref('data:text/html,<script>1</script>'), '#');
    assert.equal(escapeHref('https://vuumbora.com.br/x?a=1&b=2'), 'https://vuumbora.com.br/x?a=1&amp;b=2');
  });

  test('CTA com URL hostil não quebra o atributo href nem injeta tag', () => {
    const html = renderMailHtml({
      preheader: 'x',
      heading: 'h',
      greeting: 'Olá!',
      cta: { url: 'javascript:alert(1)"><script>x</script>', label: 'Baixar' },
    });
    assert.ok(!html.includes('<script>x</script>'));
    assert.ok(html.includes('href="#"'));
  });

  test('greetingFor + buildCodeMail: nome que parece link vira "Olá!" (já blindado antes do molde)', () => {
    const message = buildCodeMail({ purpose: 'verify_email', to: 'a@b.com', fullName: 'https://phishing.exemplo/x', code: '123456', ttlSeconds: 60 });
    assert.equal(greetingFor('https://phishing.exemplo/x'), 'Olá!');
    assert.ok(!message.html!.includes('phishing.exemplo'));
  });
});

describe('logo embutida por CID', () => {
  test('carrega do disco, pesa até 40 KB, e o molde referencia o mesmo CID', () => {
    resetLogoCacheForTest();
    const logo = loadLogoAttachment();
    assert.ok(logo, 'apps/api/assets/topo-email.png precisa existir para o e-mail sair com a marca');
    assert.equal(logo!.cid, LOGO_CID);
    assert.equal(logo!.contentType, 'image/png');
    assert.ok(logo!.content.byteLength <= 40 * 1024, `logo pesada demais: ${logo!.content.byteLength} bytes`);
    const html = renderMailHtml({ preheader: 'x', heading: 'h', greeting: 'Olá!' });
    assert.ok(html.includes(`cid:${LOGO_CID}`));
    assert.ok(!/src="https?:\/\//i.test(html), 'o molde não pode referenciar nenhuma imagem remota');
  });
});

describe('envio real contra SMTP falso: texto completo, HTML com a logo por Content-ID', () => {
  let smtp: FakeSmtp | undefined;
  after(async () => {
    await smtp?.close();
  });

  test('código de verificação chega com texto E html; a logo vai anexada por CID, nunca por URL', async () => {
    smtp = await startFakeSmtp();
    const key = parseEncryptionKey(Buffer.alloc(32, 9).toString('base64'));
    const env = { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), EMAIL_FROM: 'VuumBora <nao-responda@vuumbora.com.br>' } as NodeJS.ProcessEnv;
    const logged: Record<string, unknown>[] = [];
    const mailer = createSmtpMailer({
      pool,
      encryptionKey: key,
      readEnv: () => readEnvSmtp(env),
      insecureDev: () => true,
      log: { info: (o) => logged.push(o), warn: (o) => logged.push(o) },
    });
    const message = buildCodeMail({ purpose: 'verify_email', to: 'alguem@teste.vuumbora.dev', fullName: 'Ana', code: '482913', ttlSeconds: 900 });
    assert.ok(message.html, 'buildCodeMail precisa produzir html');
    await mailer.send(message);

    assert.equal(smtp.messages.length, 1);
    const raw = smtp.messages[0]!.raw;

    assert.match(raw, /Content-Type: multipart\//, 'precisa ser multipart (texto + html + anexo)');
    assert.match(raw, new RegExp(`Content-ID: <${LOGO_CID}>`));
    assert.match(raw, /Content-Type: image\/png/);
    assert.ok(raw.includes(`cid:${LOGO_CID}`), 'o html referencia o CID exato da logo anexada');
    assert.ok(!/src\s*=\s*3?D?\s*"https?:\/\//i.test(raw), 'nenhuma imagem remota no e-mail enviado de verdade');

    // Anexo chegou íntegro: decodifica o corpo base64 da parte image/png (até a próxima fronteira MIME)
    // e compara com o arquivo de verdade — sem depender de qual nível de multipart o nodemailer decidiu usar.
    const logo = loadLogoAttachment()!;
    const imgHeaderIndex = raw.indexOf('Content-Type: image/png');
    assert.ok(imgHeaderIndex >= 0, 'parte da imagem não encontrada no MIME');
    const bodyStart = raw.indexOf('\r\n\r\n', imgHeaderIndex) + 4;
    const bodyEnd = raw.indexOf('\r\n--', bodyStart);
    const body = raw.slice(bodyStart, bodyEnd === -1 ? undefined : bodyEnd).replace(/[\r\n]+/g, '');
    const decoded = Buffer.from(body, 'base64');
    assert.ok(decoded.equals(logo.content), 'o anexo que chegou ao servidor não bate byte a byte com o arquivo da logo');

    // Nunca logar o conteúdo (o `html`/`text` têm o código de 6 dígitos).
    const serializedLog = JSON.stringify(logged);
    assert.ok(!serializedLog.includes('482913'), 'o código vazou no log');
    assert.ok(!serializedLog.includes(message.html!), 'o html inteiro vazou no log');
    assert.deepEqual(logged, [{ event: 'email_sent', ok: true }]);
  });
});

test('a mensagem encolhe no celular: nenhuma largura fixa em pixel no estilo das tabelas', () => {
  const html = renderMailHtml({ preheader: 'x', heading: 'x', greeting: 'Olá!', code: { value: '482913', caption: 'x' } });
  const tables = html.match(/<table[^>]*>/g) ?? [];
  assert.ok(tables.length >= 3);
  for (const table of tables) assert.doesNotMatch(table, /[";]\s*width:\s*\d+px/);
  assert.match(html, /width:100%;max-width:600px/);
});

test('Gmail do iPhone inverte texto e borda: amarelo só em fundo com gradiente, e todo texto passa por keep()', () => {
  const html = renderMailHtml({ preheader: 'x', heading: 'x', greeting: 'Olá!', paragraphs: ['x'], list: ['x'], code: { value: '1', caption: 'x' }, cta: { url: 'https://x.test', label: 'x' }, warnings: ['x'] });
  const body = html.slice(html.indexOf('<body'));
  for (const yellow of [MAIL_COLORS.yellow, MAIL_COLORS.yellowDeep]) {
    assert.doesNotMatch(body, new RegExp(`(;|")color:${yellow}|border[a-z-]*:[^;"]*${yellow}`, 'i'));
  }
  for (const [, inner] of body.matchAll(/<(?:p|h1|li|a)\b[^>]*>([\s\S]*?)<\/(?:p|h1|li|a)>/g)) assert.match(inner!, /^\s*<span class="gs"/);
  for (const [, style] of body.matchAll(/style="([^"]*background-color[^"]*)"/g)) assert.match(style!, /background-image:linear-gradient/);
  assert.match(html, /u \+ \.body \.gd/);
});

test('cores do e-mail são as do JSON de tokens', () => {
  const url = new URL('../../../VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json', import.meta.url);
  const { color } = JSON.parse(readFileSync(url, 'utf8'));
  assert.deepEqual(
    { ...MAIL_COLORS },
    {
      background: color.background.base.$value,
      surface: color.background.surface.$value,
      elevated: color.background.elevated.$value,
      border: color.border.default.$value,
      yellow: color.brand.yellow.$value,
      yellowDeep: color.brand.yellowDeep.$value,
      white: color.brand.white.$value,
      textSecondary: color.text.secondary.$value,
      textMuted: color.text.muted.$value,
    },
  );
});
