/**
 * O ÚNICO ponto por onde o app pede o seletor de contas do Google (fatia L1, `docs/plano-login-google.md`). As telas
 * NUNCA importam `./googleSignInPortMode` nem sabem se estão em modo mock ou nativo — só chamam
 * `googleSignInPort.signIn(nonce)` e tratam o `GoogleSignInOutcome` (ver `src/components/auth/GoogleSignInButton.tsx`).
 *
 * Igual à identidade (`src/identity/identityClient.ts`): o modo é escolhido por TROCA DE MÓDULO no
 * `metro.config.js` deste app (`./googleSignInPortMode` → `.mock` em desenvolvimento, `.native` em
 * preview/produção), não por um `if` em runtime — é o que garante que o escolhedor simulado
 * (`GoogleSignInPickerHost`) nunca entra no bundle de uma build que sai do laptop.
 */
import type { ComponentType } from 'react';
import { createGoogleSignInPort, GoogleSignInPickerHost as Host } from './googleSignInPortMode';
import type { GoogleSignInPort } from './googleSignInPortMode';

export const googleSignInPort: GoogleSignInPort = createGoogleSignInPort();

/** `null` em modo nativo (o seletor de verdade não precisa de UI nossa). Monte uma vez em `app/_layout.tsx`. */
export const GoogleSignInPickerHost = Host as ComponentType | null;

export type { GoogleSignInOutcome, GoogleSignInPort } from './googleSignInPortMode';
