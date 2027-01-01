import { ButtonCore, type ButtonCoreProps } from './ButtonCore';

export type SuccessButtonProps = Omit<ButtonCoreProps, 'variant'>;

/** Conclusão de uma tarefa ("Finalizar corrida"): fundo `successFill` (nunca `success`), texto branco. */
export function SuccessButton(props: SuccessButtonProps) {
  return <ButtonCore variant="success" {...props} />;
}
