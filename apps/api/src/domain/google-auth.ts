/** Regras puras do login com Google (`docs/plano-login-google.md` §2.2, fatia V1). Sem I/O. */
import { z } from 'zod';
import { deviceSchema } from './auth.js';
import { legalVersionSchema } from './legal.js';

/** Nesta fatia só `passenger` tem rota de verdade; `driver` chega aqui e vira `403 provider_not_enabled` (§2.2). */
const accountTypeSchema = z.enum(['passenger', 'driver']);

const idTokenSchema = z.string().min(1).max(4096);
/** 32 bytes em base64url cabem em 43 chars; folga para variações de encoding. */
const challengeTokenSchema = z.string().min(16).max(256);

export const googleNonceSchema = z.object({ accountType: accountTypeSchema });

export const googleAuthSchema = z.object({
  accountType: accountTypeSchema,
  idToken: idTokenSchema,
  nonce: challengeTokenSchema,
  device: deviceSchema.optional(),
});

/** `POST /v1/auth/google/complete` (conta nova): mesmos campos pessoais do `register`, sem senha nem código. */
export const googleCompleteSchema = z.object({
  signupTicket: challengeTokenSchema,
  fullName: z.string().trim().min(1).max(120),
  birthDate: z.string().max(10),
  phone: z.string().trim().max(32).optional(),
  termsAccepted: z.literal(true),
  privacyAccepted: z.literal(true),
  termsVersion: legalVersionSchema,
  privacyVersion: legalVersionSchema,
  device: deviceSchema.optional(),
});

/** `POST /v1/auth/google/link` (conta com senha já existente neste e-mail): a senha, uma vez, para vincular. */
export const googleLinkSchema = z.object({
  linkTicket: challengeTokenSchema,
  password: z.string().min(1).max(256),
  device: deviceSchema.optional(),
});
