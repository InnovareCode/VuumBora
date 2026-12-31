import { version } from '../../package.json';

/** Rodapé com a versão do painel (`docs/versoes.md`). O número vem do `package.json` no build. */
export function AppVersion({ className = '' }: { readonly className?: string }) {
  return <p className={`text-center text-[11px] tabular-nums ${className}`}>Versão {version}</p>;
}
