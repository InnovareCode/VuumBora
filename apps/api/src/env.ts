/**
 * Carrega e valida variáveis de ambiente uma única vez, no boot. Falhar
 * rápido aqui evita um servidor no ar com `DATABASE_URL` vazio silencioso.
 */
import 'dotenv/config';
import { z } from 'zod';
import { parseTrustProxy } from './lib/trust-proxy.js';

// `dotenv/config` só lê um `.env` se ele existir no diretório de trabalho
// (uso local); em produção (Easypanel) não há arquivo — as variáveis já
// vêm injetadas direto no ambiente do contêiner, e o import acima é um
// no-op silencioso nesse caso.

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: z.coerce.number().int().positive().default(3000),

  /** String de conexão do Postgres (serviço `vuumbora-banco` no Easypanel). */
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatório'),

  /**
   * Lista separada por vírgula — origens do SITE PÚBLICO (`/v1/waitlist`,
   * `/v1/driver-applications`). Sem isso o CORS bloqueia o site.
   *
   * Achado do Órion (auditoria de 20/11/2026, "Rodada 3"): até aqui esta
   * variável também continha o domínio do painel admin, e um ÚNICO
   * registro de `@fastify/cors` (global, `credentials:true`) valia para
   * TODA rota — inclusive as públicas. Como o site é a superfície mais
   * exposta a XSS de terceiro, um XSS ali conseguia `fetch('/v1/admin/me',
   * {credentials:'include'})`: o cookie de sessão do admin viaja sozinho
   * (same-site, `SameSite=Lax` não bloqueia), o CORS refletia a origem do
   * site COM credenciais (porque ela precisava estar na lista por outro
   * motivo legítimo), e o atacante lia `data.csrfToken` do corpo — CSRF
   * completo contra `/approve`/`/reject` apesar do token sincronizador.
   *
   * Correção: esta variável e `ADMIN_ALLOWED_ORIGINS` (abaixo) agora
   * alimentam DOIS registros SEPARADOS de `@fastify/cors`, em contextos
   * encapsulados diferentes (`app.ts`) — rotas públicas nunca usam cookie
   * e aqui NUNCA recebem `credentials:true`, não importa quem esteja
   * nesta lista.
   */
  ALLOWED_ORIGINS: z
    .string()
    .min(1, 'ALLOWED_ORIGINS é obrigatório (lista separada por vírgula)')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),

  /**
   * Lista separada por vírgula — origens do PAINEL ADMIN
   * (`/v1/admin/*`), a ÚNICA família de rota com `credentials:true`
   * (cookie de sessão httpOnly). NUNCA inclua aqui o domínio do site
   * público, mesmo que pareça conveniente "unificar" — é exatamente essa
   * mistura que o achado do Órion corrigiu. Produção:
   * `https://admin.vuumbora.com.br`. Local: porta dev do `apps/admin`
   * (ver `apps/admin/vite.config.ts`).
   */
  ADMIN_ALLOWED_ORIGINS: z
    .string()
    .min(1, 'ADMIN_ALLOWED_ORIGINS é obrigatório (lista separada por vírgula) — nunca reaproveite ALLOWED_ORIGINS aqui')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /**
   * Quantos proxies ficam à frente da API (padrão 1: o Traefik do Easypanel),
   * ou lista de IP/CIDR confiáveis, ou `false`. NUNCA "confie em tudo": ver
   * `lib/trust-proxy.ts` (achado A-1 — `X-Forwarded-For` forjado driblava todo
   * limite por IP). Se houver CDN na frente do Traefik, ponha 2.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((value, ctx) => {
      try {
        return parseTrustProxy(value);
      } catch (err) {
        ctx.addIssue({ code: 'custom', message: err instanceof Error ? err.message : 'TRUST_PROXY inválido' });
        return z.NEVER;
      }
    }),

  /**
   * O boot cria o banco (se faltar) e aplica as migrações pendentes antes
   * de aceitar a primeira requisição. Ligado por padrão: publicar não pode
   * depender de alguém colar SQL no console certo do banco certo.
   * Para desligar (ex.: migração manual controlada), ponha `false`.
   */
  RUN_MIGRATIONS_ON_BOOT: z
    .string()
    .optional()
    .transform((value) => value !== 'false'),

  /**
   * Criar o banco da DATABASE_URL quando ele não existe. Separado do item
   * acima porque em Postgres gerenciado o banco já vem pronto e o usuário
   * não tem permissão de CREATE DATABASE — ali isto só gera ruído no log.
   */
  CREATE_DATABASE_IF_MISSING: z
    .string()
    .optional()
    .transform((value) => value !== 'false'),

  /** Quanto esperar o Postgres aceitar conexão no boot: ele costuma subir depois da API. */
  DB_BOOT_WAIT_SECONDS: z.coerce.number().int().positive().default(60),

  /**
   * Limite GLOBAL (por minuto, por IPv4 ou /64 IPv6): vale para toda rota que não declara cota própria, entre elas as de sessão da
   * identidade dos apps (refresh, logout, logout-all, reaceite, /me). Rede de operadora com muita gente no mesmo endereço: suba.
   */
  GLOBAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

  /**
   * Quanto tempo o resultado do `/healthz` (banco ok ou não) fica guardado, em segundos (0 a 10; padrão 2; 0 desliga). O endpoint não
   * tem limite de taxa (o orquestrador o chama sem parar) e cada consulta usa uma das poucas conexões do banco.
   */
  HEALTHZ_CACHE_SECONDS: z.coerce.number().int().min(0).max(10).default(2),

  WAITLIST_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  WAITLIST_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(10),

  /**
   * Rotas do cadastro do motorista (`/v1/driver/*`, fatia D4): cota própria POR ROTA, por minuto, por IPv4 ou /64 IPv6.
   * O cadastro é pouco frequente; o pedido de URL de envio ainda tem o teto por conta abaixo.
   */
  DRIVER_ROUTES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  /** Teto por CONTA de pedidos de URL de envio de documento (`POST /v1/driver/documents/upload-url`) por hora. */
  DRIVER_UPLOAD_URLS_PER_HOUR: z.coerce.number().int().positive().default(30),

  /** Endereço público desta API, sem barra no fim: monta o endereço da foto do motorista. Vazio = app mostra as iniciais. */
  API_PUBLIC_URL: z.string().trim().optional(),

  /** Atualizações dos apps (docs/atualizacao-dos-apps.md): pasta num volume e endereço público deste servidor. Vazio = desligado. */
  APP_UPDATES_DIR: z.string().trim().optional(),
  APP_UPDATES_PUBLIC_URL: z.string().trim().optional(),
  /** Envio de atualização, por minuto e por endereço: uma publicação manda dezenas de arquivos pequenos. */
  APP_UPDATES_PUBLISH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  /**
   * Rotas de corrida do passageiro e do motorista (`/v1/trips*`, `/v1/driver/trips*`, M5 fatia C4): cota própria
   * POR ROTA, por minuto, por IPv4 ou /64 IPv6 — mesmo padrão de `DRIVER_ROUTES_RATE_LIMIT_MAX` (acima do que uma
   * pessoa usa de verdade; o que protege de martelo é isolar o balde desta rota do balde global).
   */
  TRIP_ROUTES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),

  /**
   * `GET /v1/realtime` (M5 fatia C6): cota do UPGRADE (nova conexão), por minuto, por IPv4 ou /64 IPv6 — NÃO é o
   * limite de quadros por conexão já aberta (esse é fixo em código, `REALTIME_MAX_FRAMES_PER_SECOND` do protocolo,
   * §4.2: "4429 quadros demais"). Baixo de propósito: reconectar é raro (a porta já tem recuo exponencial,
   * §4.2); muitas tentativas de upgrade na mesma janela é sintoma de cliente em loop, não uso normal.
   */
  REALTIME_ROUTES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

  /** Rota separada (`/v1/driver-applications`) — limite próprio, mesmo padrão da lista de espera. */
  DRIVER_APPLICATION_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  DRIVER_APPLICATION_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(10),

  /**
   * Limite estrito de tentativas de login do admin, por IP (mesmo padrão
   * em memória das outras rotas — ver `@fastify/rate-limit` em `app.ts`).
   * Default agressivo de propósito: é a porta de entrada para dado
   * pessoal de gente real.
   */
  ADMIN_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  ADMIN_LOGIN_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),

  /**
   * Fila LGPD (fase L1, §B7): `POST /privacy/subject-lookup` busca pessoa por e-mail (conta, candidatura,
   * inscrição) — "limite de taxa próprio" do documento, mais estrito que o teto genérico por rota
   * (`lib/admin-rate-limit.ts`), porque é a rota que mais se presta a varrer e-mails um a um.
   */
  ADMIN_PRIVACY_SUBJECT_LOOKUP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  ADMIN_PRIVACY_SUBJECT_LOOKUP_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(1),

  /**
   * Fila LGPD (fase L2, §B5/§B7): `GET /v1/privacy/exports/:token` — a superfície PÚBLICA mais exposta
   * desta fatia (sem sessão, sem CSRF). Cota PRÓPRIA por IPv4 ou /48 IPv6 (`routeRateLimitKey`, o balde
   * GROSSO dos limites por rota que gastam recurso caro): baixa de propósito, para desencorajar varrer o
   * espaço de tokens — o token em si já é de alta entropia (32 bytes aleatórios), este limite é a segunda
   * linha de defesa, nunca a primeira.
   */
  PRIVACY_EXPORT_ROUTE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  PRIVACY_EXPORT_ROUTE_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(1),

  /** Expiração deslizante da sessão de admin (cookie httpOnly) — renovada a cada requisição autenticada. */
  ADMIN_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),

  /**
   * Teto absoluto da sessão de admin, independente de uso — fixado no
   * login e nunca avançado (ver migração 0007). Sem isto, a expiração
   * deslizante acima sozinha deixa um cookie roubado e usado de vez em
   * quando válido para sempre. Default 7 dias.
   */
  ADMIN_SESSION_ABSOLUTE_TTL_HOURS: z.coerce.number().int().positive().default(24 * 7),

  /**
   * Chave AES-256 (32 bytes em base64: `openssl rand -base64 32`) que cifra
   * os segredos TOTP em repouso. Opcional no boot para não derrubar um
   * deploy antigo, mas SEM ela o 2FA falha fechado: quem exige 2FA (dono,
   * financeiro) recebe 503 no login em vez de entrar sem segundo fator.
   * Perder/trocar a chave invalida todos os segredos já enrolados.
   */
  ADMIN_TOTP_ENCRYPTION_KEY: z
    .string()
    .optional()
    .transform((value) => (value && value.trim() !== '' ? value.trim() : undefined))
    .refine(
      (value) => value === undefined || Buffer.from(value, 'base64').length === 32,
      'ADMIN_TOTP_ENCRYPTION_KEY deve ser 32 bytes em base64',
    ),
  /** Nome que aparece no app autenticador. */
  ADMIN_TOTP_ISSUER: z.string().min(1).default('VuumBora Admin'),
  /** Erros seguidos de código antes de travar o admin (429). */
  ADMIN_TOTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  ADMIN_TOTP_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  /** Validade do desafio entre a senha e o código (também cobre ler o QR no enrolamento). */
  ADMIN_LOGIN_CHALLENGE_TTL_MINUTES: z.coerce.number().int().positive().default(10),

  /**
   * Rotas que os apps consultam em repetição (oferta a cada 1 s, corrida, posição). O teto que vale é POR CONTA; o por
   * endereço é só barreira contra inundação, alto de propósito: celulares no mesmo Wi-Fi ou na mesma operadora (CGNAT)
   * dividem um endereço, e com 60 por minuto DOIS motoristas já se bloqueavam e deixavam de ver corridas (01/01/2027).
   */
  APP_POLL_IP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1200),
  APP_POLL_PER_ACCOUNT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  /** Teto POR CONTA de `POST /v1/driver/locations` por minuto (§9: "429 por conta", não por IP — CGNAT). */
  DISPATCH_LOCATIONS_PER_MINUTE: z.coerce.number().int().positive().default(20),

  /**
   * Teto por chamada à Matrix da Mapbox no despacho (§3.2, passo 2): estourou o tempo, a estimativa cai para
   * haversine × 1,4 (N7, sem PostGIS) — nunca bloqueia a oferta esperando o Mapbox.
   */
  DISPATCH_MATRIX_TIMEOUT_MS: z.coerce.number().int().min(100).max(5000).default(800),
  /**
   * Teto GLOBAL de chamadas à Matrix por MINUTO (risco do §14: limite de requisições da Mapbox, "de memória
   * ~60/min — conferir na documentação"). Em memória, por processo do TRABALHADOR (mesma limitação assumida de
   * `lib/geo-budget.ts`, que é diário): estourou, a rodada de despacho inteira usa a estimativa por haversine.
   */
  DISPATCH_MATRIX_PER_MINUTE: z.coerce.number().int().positive().default(55),

  /**
   * `PUT/DELETE /v1/devices/push-token` (M5 fatia C13): cota própria POR ROTA, por minuto, por IPv4 ou /48
   * IPv6 (`routeRateLimitKey`) — mesmo padrão de `DISPATCH_ROUTES_RATE_LIMIT_MAX`. O app chama isto só ao
   * abrir/fechar sessão e quando o token do Firebase muda (raro); o teto é folgado de propósito.
   */
  DEVICES_PUSH_ROUTES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
});

export type Env = Readonly<z.infer<typeof schema>>;

function loadEnv(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`).join('; ');
    // Nunca logar os VALORES das variáveis (podem conter credencial) — só os nomes/mensagens de validação.
    console.error(`[env] configuração inválida — ${issues}`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
