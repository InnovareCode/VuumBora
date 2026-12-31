/**
 * Molde HTML único para todo e-mail transacional do VuumBora (passageiro, motorista e avisos
 * internos do painel) — pedido do dono em 31/12/2026: "visual premium, profissional, na nossa
 * paleta, com a logomarca" em vez de texto puro.
 *
 * Decisões:
 *  - Tabelas + estilo embutido (inline): é o único jeito que renderiza igual em Outlook/Gmail/
 *    Apple Mail — nada de flexbox/grid.
 *  - Largura fluida até 600px: `width:100%` no estilo (celular) e `width="600"` no atributo, que é o que o Outlook
 *    respeita. Largura fixa no estilo cortava a mensagem em qualquer celular.
 *  - Sem fonte externa (nenhum `<link>`/`@import` de Google Fonts): pilha de fontes do sistema.
 *  - Logo por CID (`lib/mail-brand.ts`), nunca `<img src="https://...">` — sem imagem remota não
 *    existe pixel de rastreio e o e-mail continua útil com imagens bloqueadas (o nome "VuumBora"
 *    já aparece em texto ao lado, então perder a imagem não perde informação).
 *  - `color-scheme`/`supported-color-schemes` + cor de fundo e texto SEMPRE explícitas (nunca
 *    herdadas) — o tema escuro do Gmail só re-colore o que não tem cor declarada.
 *  - Gmail do iPhone no modo escuro: inverte TODA cor (o dono viu o e-mail claro, com amarelo marrom, em 31/12/2026).
 *    Só escapam imagens e `linear-gradient`. Daí `fill()` nos fundos, `keep()` nos textos (dois blend modes que desfazem
 *    a inversão; só o Gmail recebe, via `u + .body`) e amarelo apenas em imagem ou gradiente, NUNCA em texto ou borda.
 *    Técnica: hteumeuleu.com/2021/fixing-gmail-dark-mode-css-blend-modes. Não aninhar `keep()`.
 *  - Todo texto do usuário (nome, link) passa por `escapeHtml`/`escapeAttr` — ver
 *    `lib/identity-mail.ts#greetingFor` sobre por que o nome é hostil por padrão.
 */
import { LOGO_CID, LOGO_WIDTH, MAIL_COLORS as C } from './mail-brand.js';

/**
 * Pilha de fontes do SISTEMA (nenhuma fonte externa) — posta inline em cada elemento de texto
 * porque Outlook (motor Word) ignora `font-family` herdado de `<body>`/`<style>` dentro de tabela.
 */
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Escapa para nó de texto HTML. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapa para usar dentro de um atributo `href="..."` — além do escape de HTML, recusa qualquer
 * esquema que não seja http(s) (nunca `javascript:`/`data:` num link que viria de dado guardado).
 */
export function escapeHref(url: string): string {
  const safe = /^https?:\/\//i.test(url) ? url : '#';
  return escapeHtml(safe);
}

export interface MailTemplateInput {
  /** Texto de pré-visualização (fica escondido no corpo, é o que a caixa de entrada mostra como resumo). */
  readonly preheader: string;
  /** Título curto abaixo da logo, ex. "Confirme seu e-mail". */
  readonly heading: string;
  /** "Olá, Nome!" ou "Olá!" — já vem pronto de `greetingFor`. */
  readonly greeting: string;
  /** Parágrafos do corpo principal, em ordem. Texto puro — cada um vira um `<p>` escapado. */
  readonly paragraphs?: readonly string[];
  /** Lista com marcadores (ex. itens da fila LGPD). Texto puro, cada item escapado. */
  readonly list?: readonly string[];
  /** Código em destaque (verificação, redefinição de senha, etc.). */
  readonly code?: { readonly value: string; readonly caption: string };
  /** Botão de ação (ex. link de download do pacote de dados). */
  readonly cta?: { readonly url: string; readonly label: string };
  /** Avisos em destaque — vão numa caixa separada, mais chamativa. Texto puro, cada um escapado. */
  readonly warnings?: readonly string[];
  /** Rótulo da caixa de avisos. Padrão "Segurança" (código/senha/link) — avisos internos usam "Ação necessária". */
  readonly warningsLabel?: string;
}

/** Fundo que o Gmail do iPhone não inverte: a cor vai também como gradiente. */
function fill(color: string): string {
  return `background-color:${color};background-image:linear-gradient(${color},${color});`;
}

/** Envolve texto JÁ escapado para a cor sobreviver à inversão do Gmail. Fora do Gmail não muda nada. */
function keep(html: string): string {
  return `<span class="gs" style="display:block;"><span class="gd" style="display:block;">${html}</span></span>`;
}

function paragraph(text: string, opts: { color?: string; size?: number } = {}): string {
  const color = opts.color ?? C.textSecondary;
  const size = opts.size ?? 15;
  return `<p style="margin:0 0 16px;font-family:${FONT};font-size:${size}px;line-height:1.6;color:${color};">${keep(escapeHtml(text))}</p>`;
}

function codeBlock(code: { readonly value: string; readonly caption: string }): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
      <tr>
        <td align="center" bgcolor="${C.elevated}" style="${fill(C.elevated)}border:1px solid ${C.border};border-radius:16px;padding:28px 8px 24px;">
          <div class="mail-code" style="font-family:${FONT};font-size:44px;line-height:1.1;font-weight:800;letter-spacing:10px;padding-left:10px;white-space:nowrap;color:${C.white};">${keep(escapeHtml(code.value))}</div>
          <div style="margin-top:10px;font-family:${FONT};font-size:13px;color:${C.textMuted};">${keep(escapeHtml(code.caption))}</div>
        </td>
      </tr>
    </table>`;
}

function ctaButton(cta: { readonly url: string; readonly label: string }): string {
  const href = escapeHref(cta.url);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
      <tr>
        <td align="center" bgcolor="${C.yellow}" style="${fill(C.yellow)}border-radius:12px;padding:2px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td align="center" bgcolor="${C.elevated}" style="${fill(C.elevated)}border-radius:10px;">
              <a href="${href}" target="_blank" rel="noopener"
                 style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:15px;font-weight:700;color:${C.white};text-decoration:none;">${keep(escapeHtml(cta.label))}</a>
            </td>
          </tr></table>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 24px;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.textMuted};word-break:break-all;">
      ${keep(`Se o botão não funcionar, copie e cole este link: ${escapeHtml(cta.url)}`)}
    </p>`;
}

function list(items: readonly string[]): string {
  const rows = items.map((item) => `<li style="margin:0 0 8px;font-family:${FONT};color:${C.textSecondary};font-size:15px;line-height:1.5;">${keep(escapeHtml(item))}</li>`).join('');
  return `<ul style="margin:0 0 20px;padding-left:20px;">${rows}</ul>`;
}

const WARN_BG = `linear-gradient(90deg,${C.yellowDeep} 3px,${C.background} 3px)`;

function warningsBox(warnings: readonly string[], label: string): string {
  const paragraphs = warnings.map((w) => `<p style="margin:0 0 8px;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.textSecondary};">${keep(escapeHtml(w))}</p>`).join('');
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 8px;">
      <tr>
        <td bgcolor="${C.background}" class="mail-warn" style="background-color:${C.background};background-image:${WARN_BG};border-radius:8px;padding:14px 16px 14px 19px;">
          <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:0.4px;text-transform:uppercase;color:${C.textMuted};">${keep(escapeHtml(label))}</p>
          ${paragraphs}
        </td>
      </tr>
    </table>`;
}

/** Monta o HTML completo. Nunca chamar com dado não confiável sem escapar antes (ver `escapeHtml`/`escapeHref`). */
export function renderMailHtml(input: MailTemplateInput): string {
  const body = [
    `<p style="margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:1.5;font-weight:600;color:${C.white};">${keep(escapeHtml(input.greeting))}</p>`,
    ...(input.paragraphs ?? []).map((p) => paragraph(p)),
    input.list ? list(input.list) : '',
    input.code ? codeBlock(input.code) : '',
    input.cta ? ctaButton(input.cta) : '',
    input.warnings && input.warnings.length > 0 ? warningsBox(input.warnings, input.warningsLabel ?? 'Segurança') : '',
  ].join('\n');

  return `<!doctype html>
<html lang="pt-BR" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<title>${escapeHtml(input.heading)}</title>
<style>
  body, table, td, a, p, div, span, li { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; font-family: ${FONT}; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { -ms-interpolation-mode: bicubic; border: 0; }
  body { margin: 0; padding: 0; width: 100% !important; font-family: ${FONT}; }
  @media (max-width: 480px) {
    .mail-body { padding: 28px 20px 12px !important; }
    .mail-foot { padding: 18px 20px 22px !important; }
    .mail-title { font-size: 25px !important; }
    .mail-code { font-size: 38px !important; letter-spacing: 6px !important; padding-left: 6px !important; }
  }
  .mail-warn { background-image: ${WARN_BG}; }
</style>
<style>
  /* Só o Gmail casa com isto: ele troca o doctype por <u></u>. */
  u + .body .gs { background: black; mix-blend-mode: screen; }
  u + .body .gd { background: black; mix-blend-mode: difference; }
  u + .body td, u + .body table { border-color: transparent !important; }
</style>
</head>
<body class="body" style="margin:0;padding:0;${fill(C.background)}">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    ${escapeHtml(input.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.background}" style="${fill(C.background)}">
    <tr>
      <td align="center" style="padding:32px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" bgcolor="${C.surface}" class="mail-card"
               style="width:100%;max-width:600px;${fill(C.surface)}border:1px solid ${C.border};border-radius:16px;overflow:hidden;">
          <tr>
            <td align="center" style="padding:0;">
              <img src="cid:${LOGO_CID}" alt="VuumBora" width="${LOGO_WIDTH}"
                   style="display:block;border:0;outline:none;text-decoration:none;width:100%;max-width:${LOGO_WIDTH}px;height:auto;font-family:${FONT};font-size:26px;line-height:2.6;font-weight:800;color:${C.white};" />
            </td>
          </tr>
          <tr>
            <td class="mail-body" style="padding:36px 32px 16px;">
              <h1 class="mail-title" style="margin:0 0 20px;font-family:${FONT};font-size:28px;line-height:1.2;font-weight:800;letter-spacing:-0.4px;color:${C.white};">${keep(escapeHtml(input.heading))}</h1>
              ${body}
            </td>
          </tr>
          <tr>
            <td class="mail-foot" style="padding:20px 32px 24px;border-top:1px solid ${C.border};">
              <p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.textMuted};">${keep('Equipe VuumBora')}</p>
            </td>
          </tr>
        </table>
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;margin-top:20px;">
          <tr>
            <td align="center" style="padding:0 16px;">
              <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.textMuted};">${keep('VuumBora Mobilidade Urbana')}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
