import { ButtonCore, type ButtonCoreProps } from './ButtonCore';

export type NeutralButtonProps = Omit<ButtonCoreProps, 'variant'>;

/**
 * Ação que não pode levar a cor da marca — hoje só "Continuar com o Google"
 * (`docs/visual-seis-regras.md`, "Botões na cor da marca", 31/12/2026: "Google neutro"). Contorno e
 * texto cinza-neutro (`theme.role.border`/`textPrimary`), nunca o amarelo do `SecondaryButton`.
 */
export function NeutralButton(props: NeutralButtonProps) {
  return <ButtonCore variant="neutral" {...props} />;
}
