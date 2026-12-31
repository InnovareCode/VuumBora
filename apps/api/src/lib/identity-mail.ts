/** Texto (e HTML) dos e-mails da identidade (pt-BR). O código só existe aqui, em memória, entre gerar e enviar. */
import type { EmailCodePurpose } from './email-code.js';
import type { MailMessage } from './mail-port.js';
import { renderMailHtml } from './mail-template.js';

/** Máximo de caracteres do primeiro nome na saudação. Nome maior que isto não é nome: vira "Olá!". */
export const GREETING_NAME_MAX_LENGTH = 30;

// Só letras (qualquer alfabeto), com hífen ou apóstrofo no meio. Nada de dígito, ponto, barra, dois-pontos,
// arroba ou espaço: sem isso não existe URL, e-mail nem domínio dentro da saudação.
const SAFE_FIRST_NAME = new RegExp(`^\\p{L}(?:[\\p{L}'’-]{0,${GREETING_NAME_MAX_LENGTH - 2}}\\p{L})?$`, 'u');

/**
 * Saudação do e-mail. O nome é texto LIVRE de quem se cadastrou (o atacante), e o e-mail sai do domínio
 * legítimo para a caixa de OUTRA pessoa: `Olá, https://phishing.exemplo/x!` seria phishing com nosso
 * remetente (revisão S1 rodada 2, I-5e). Só o primeiro nome entra, e só se for um nome curto e comum;
 * qualquer outra coisa vira "Olá!".
 */
export function greetingFor(fullName: string): string {
  const first = fullName.normalize('NFC').trim().split(/\s+/)[0] ?? '';
  return SAFE_FIRST_NAME.test(first) ? `Olá, ${first}!` : 'Olá!';
}

export function buildCodeMail(input: { purpose: EmailCodePurpose; to: string; fullName: string; code: string; ttlSeconds: number }): MailMessage {
  const minutes = Math.max(1, Math.round(input.ttlSeconds / 60));
  const greeting = greetingFor(input.fullName);
  const caption = `Válido por ${minutes} minuto${minutes === 1 ? '' : 's'}, uso único.`;
  if (input.purpose === 'verify_email') {
    return {
      to: input.to,
      subject: 'Seu código de verificação do VuumBora',
      text: `${greeting}\n\nSeu código para confirmar o e-mail é: ${input.code}\n\nEle vale por ${minutes} minutos e só pode ser usado uma vez. Se não foi você que criou a conta, ignore esta mensagem.\n\nEquipe VuumBora`,
      html: renderMailHtml({
        preheader: `Seu código de verificação: ${input.code}`,
        heading: 'Confirme seu e-mail',
        greeting,
        paragraphs: ['Use o código abaixo para confirmar seu e-mail no VuumBora.'],
        code: { value: input.code, caption },
        warnings: ['Se não foi você que criou a conta, ignore esta mensagem.'],
      }),
    };
  }
  if (input.purpose === 'privacy_request') {
    // Fase L1 da fila LGPD: quem recebe já abriu um pedido pelo canal de e-mail (§B1) — o texto não repete
    // o tipo do pedido (confirmation/access/deletion/...) nem o protocolo, só o código, pelo mesmo cuidado
    // do alerta diário de prazo (L0): o corpo do e-mail nunca é o lugar de revelar mais do que o necessário.
    return {
      to: input.to,
      subject: 'Código de verificação do seu pedido no VuumBora',
      text: `${greeting}\n\nAlguém está atendendo a um pedido sobre os seus dados feito ao VuumBora, e pediu este código para confirmar que é você: ${input.code}\n\nEle vale por ${minutes} minutos e só pode ser usado uma vez. Se você não entrou em contato pedindo isso, não compartilhe o código e avise o suporte do VuumBora.\n\nEquipe VuumBora`,
      html: renderMailHtml({
        preheader: 'Abra a mensagem para ver o seu código.',
        heading: 'Verificação de identidade',
        greeting,
        paragraphs: ['Alguém está atendendo a um pedido sobre os seus dados feito ao VuumBora, e pediu este código para confirmar que é você:'],
        code: { value: input.code, caption },
        warnings: ['Se você não entrou em contato pedindo isso, não compartilhe o código e avise o suporte do VuumBora.'],
      }),
    };
  }
  return {
    to: input.to,
    subject: 'Redefinição de senha do VuumBora',
    text: `${greeting}\n\nSeu código para redefinir a senha é: ${input.code}\n\nEle vale por ${minutes} minutos e só pode ser usado uma vez. Se não foi você que pediu, ignore esta mensagem: sua senha continua a mesma. Nunca compartilhe este código.\n\nEquipe VuumBora`,
    html: renderMailHtml({
      // Sem o código: o resumo aparece na tela bloqueada do celular.
      preheader: 'Abra a mensagem para ver o seu código.',
      heading: 'Redefinição de senha',
      greeting,
      paragraphs: ['Use o código abaixo para criar uma nova senha no VuumBora.'],
      code: { value: input.code, caption },
      warnings: ['Se não foi você que pediu, ignore esta mensagem: sua senha continua a mesma.', 'Nunca compartilhe este código.'],
    }),
  };
}

/**
 * Link de uso único do pacote de dados (fase L2 da fila LGPD, §B5). O corpo NUNCA leva o `type` do pedido
 * nem o protocolo (mesmo cuidado de `buildCodeMail('privacy_request')`): só o link e o prazo. `url` já é
 * um endereço pronto (`lib/privacy-export-config.ts#exportDownloadUrl`), nunca construído aqui.
 */
export function buildPrivacyExportMail(input: { to: string; fullName: string; url: string; expiresInDays: number }): MailMessage {
  const greeting = greetingFor(input.fullName);
  return {
    to: input.to,
    subject: 'Seus dados no VuumBora — link para download',
    text: `${greeting}\n\nAlguém atendeu a um pedido seu (ou feito em seu nome) para receber os dados que o VuumBora tem sobre você. O link abaixo baixa o arquivo:\n\n${input.url}\n\nEle funciona só UMA VEZ e vale por ${input.expiresInDays} dias. Se você não pediu isso, não compartilhe o link e avise o suporte do VuumBora.\n\nEquipe VuumBora`,
    html: renderMailHtml({
      preheader: 'Seus dados do VuumBora estão prontos para baixar.',
      heading: 'Seus dados estão prontos',
      greeting,
      paragraphs: ['Alguém atendeu a um pedido seu (ou feito em seu nome) para receber os dados que o VuumBora tem sobre você.'],
      cta: { url: input.url, label: 'Baixar meus dados' },
      warnings: [`O link funciona só UMA VEZ e vale por ${input.expiresInDays} dias.`, 'Se você não pediu isso, não compartilhe o link e avise o suporte do VuumBora.'],
    }),
  };
}

/**
 * Aviso depois de uma redefinição de senha (I-7): quem recebe sabe na hora se a troca não foi dele. NÃO leva
 * código, senha nem link — só o fato, e o que fazer se não foi a própria pessoa.
 *
 * `created` (login com Google, `docs/plano-login-google.md` §2.3): a conta não tinha senha antes (era só-Google)
 * e esta chamada criou a primeira. "Sua senha foi alterada" soaria como invasão para quem nunca teve uma.
 */
export function buildPasswordChangedMail(input: { to: string; fullName: string; created?: boolean }): MailMessage {
  const greeting = greetingFor(input.fullName);
  if (input.created === true) {
    return {
      to: input.to,
      subject: 'Uma senha foi criada para a sua conta VuumBora',
      text: `${greeting}\n\nVocê entrava no VuumBora só com o Google, e acabou de criar uma senha para esta conta — agora dá para entrar das duas formas.\n\nSe foi você, não precisa fazer nada.\n\nSe NÃO foi você, peça uma redefinição de senha agora, no aplicativo (opção "Esqueci a senha"), e avise o suporte do VuumBora.\n\nEquipe VuumBora`,
      html: renderMailHtml({
        preheader: 'Uma senha foi criada para a sua conta VuumBora.',
        heading: 'Senha criada',
        greeting,
        paragraphs: [
          'Você entrava no VuumBora só com o Google e acabou de criar uma senha para esta conta. Agora dá para entrar das duas formas.',
          'Se foi você, não precisa fazer nada.',
        ],
        warnings: ['Se NÃO foi você, peça uma redefinição de senha agora, no aplicativo (opção "Esqueci a senha"), e avise o suporte do VuumBora.'],
      }),
    };
  }
  return {
    to: input.to,
    subject: 'Sua senha do VuumBora foi alterada',
    text: `${greeting}\n\nA senha da sua conta do VuumBora acabou de ser alterada e todas as sessões abertas foram encerradas.\n\nSe foi você, não precisa fazer nada.\n\nSe NÃO foi você, peça uma nova redefinição de senha agora, no aplicativo (opção "Esqueci a senha"), e avise o suporte do VuumBora.\n\nEquipe VuumBora`,
    html: renderMailHtml({
      preheader: 'Sua senha do VuumBora foi alterada.',
      heading: 'Senha alterada',
      greeting,
      paragraphs: [
        'A senha da sua conta do VuumBora acabou de ser alterada e todas as sessões abertas foram encerradas.',
        'Se foi você, não precisa fazer nada.',
      ],
      warnings: ['Se NÃO foi você, peça uma nova redefinição de senha agora, no aplicativo (opção "Esqueci a senha"), e avise o suporte do VuumBora.'],
    }),
  };
}

/**
 * Aviso de vínculo novo com o Google (login com Google §2.2, `POST /v1/auth/google/link`): enviado em segundo
 * plano, sem link (não é ação a tomar — é um fato). O titular já provou a senha nesta mesma chamada.
 */
export function buildGoogleLinkedMail(input: { to: string; fullName: string }): MailMessage {
  const greeting = greetingFor(input.fullName);
  return {
    to: input.to,
    subject: 'O Google foi conectado à sua conta VuumBora',
    text: `${greeting}\n\nSua conta do VuumBora agora também entra com a sua conta do Google, além da senha de sempre.\n\nSe foi você, não precisa fazer nada.\n\nSe NÃO foi você, troque sua senha agora (opção "Esqueci a senha") e avise o suporte do VuumBora.\n\nEquipe VuumBora`,
    html: renderMailHtml({
      preheader: 'O Google foi conectado à sua conta VuumBora.',
      heading: 'Google conectado',
      greeting,
      paragraphs: ['Sua conta do VuumBora agora também entra com a sua conta do Google, além da senha de sempre.', 'Se foi você, não precisa fazer nada.'],
      warnings: ['Se NÃO foi você, troque sua senha agora (opção "Esqueci a senha") e avise o suporte do VuumBora.'],
    }),
  };
}
