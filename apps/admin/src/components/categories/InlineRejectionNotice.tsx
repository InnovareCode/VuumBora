/**
 * Mensagem de recusa dentro do `intro` do `StepUpDialog` — que o PRÓPRIO componente embrulha num
 * `<p>` (`StepUpDialog.tsx`). `AuthAlert` renderiza um `<div>`; um `<div>` dentro de `<p>` é HTML
 * inválido e o React avisa de erro de hidratação (achado medido, não suposto — ver
 * `GrantLegalClearanceDialog`/`ToggleCategoryDialog`). Mesmas cores de `AuthAlert kind="error"`, só
 * com um elemento IN-LINE (`<span role="alert" className="block">`) em vez de bloco.
 */
export function InlineRejectionNotice({ children }: { readonly children: string }) {
  return (
    <span role="alert" className="mt-3 block rounded-xl border border-danger/30 bg-danger-fill px-4 py-3 text-small font-medium text-text">
      {children}
    </span>
  );
}
