/**
 * Porta de "copiar para a área de transferência" (P14, `docs/fichas-de-tela/P14-ajuda-e-seguranca.md` §2/§5: "Copiar
 * número" quando o WhatsApp não abre). Duas implementações escolhidas pelo Metro pela extensão de plataforma, igual à
 * `locationPort` (`../location/locationPort.types.ts`) e ao `documentPicker` do motorista:
 *
 * - `clipboardPort.web.ts`: a Clipboard API do navegador (`navigator.clipboard`);
 * - `clipboardPort.ts` (iOS/Android): `expo-clipboard`.
 */
export interface ClipboardPort {
  /** `true`: copiou. `false`: falhou (API ausente, sem foco do documento, permissão negada) — quem chama mostra o
   *  próprio retorno (nunca assume sucesso). */
  copyText(text: string): Promise<boolean>;
}
