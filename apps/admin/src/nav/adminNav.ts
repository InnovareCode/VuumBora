import { Banknote, CreditCard, FileCheck2, FileLock2, Gauge, HardDriveDownload, Mail, Percent, Plug, Radio, ScanFace, ShieldAlert, ShieldCheck, SlidersHorizontal, Siren, Tags, UserCheck, Users } from 'lucide-react';
import type { AdminRole } from '../api/types';
import { DOCUMENT_REVIEW_ROLES } from '../api/documentReviewTypes';
import { IDENTITY_CHECK_ROLES } from '../api/identityCheckTypes';
import { ADMIN_TRIP_ROLES } from '../api/adminTripTypes';
import { SAFETY_ALERT_ROLES } from '../api/safetyAlertTypes';
import { DISPATCH_SETTINGS_ROLES } from '../api/dispatchSettingsTypes';
import { CATEGORY_READ_ROLES } from '../api/categoryTypes';
import { INTEGRATIONS_ROLES } from '../api/integrationsTypes';
import { BACKUP_ROLES } from '../api/backupTypes';
import { PAYMENT_READ_ROLES } from '../api/paymentTypes';
import { FARE_ADMIN_ROLES } from '../api/fareTypes';
import { PLATFORM_FEE_ROLES } from '../api/platformFeeTypes';
import { PRIVACY_QUEUE_ROLES } from '../api/privacyTypes';
import { RISK_CASE_ROLES, RISK_RULE_ROLES } from '../api/riskTypes';
import type { NavGroup, NavItem } from './types';
import { filterNavForRole, flattenNav, matchNavItem } from './types';

/**
 * Mapa de navegação do painel administrativo.
 *
 * Fica em módulo próprio (sem componente) porque é consumido em três lugares
 * — sidebar, gaveta mobile e paleta de comandos (Ctrl+K) — e ter uma única
 * fonte evita o clássico "adicionei a rota e esqueci do menu". Só existe uma
 * área hoje; ao entrar a próxima (ex. documentos, financeiro), ela entra
 * aqui como um novo grupo ou item, não como uma nova casca.
 */

/** Chaves de contador de pendência que a sidebar pode exibir ao lado do item. */
export type AdminBadgeKey = 'pendingDriverApplications';

export const ADMIN_NAV: readonly NavGroup[] = [
  {
    title: 'Motoristas',
    items: [
      {
        label: 'Pré-cadastro',
        href: '/driver-applications',
        icon: UserCheck,
        hint: 'Avaliar candidaturas de motorista recebidas pelo site',
        badge: 'pendingDriverApplications',
        // Espelha `requireDriverApplicationAccess` em
        // apps/api/src/routes/admin-driver-application-route.ts — os dois
        // papéis andam juntos. Se a regra da rota mudar na API, mude aqui
        // também, senão o menu passa a mentir sobre quem pode abrir isto
        // (o backend ainda protege com 403; isto é só o menu não mentir).
        roles: ['dono', 'operacao'],
      },
      {
        label: 'Documentos',
        href: '/document-reviews',
        icon: FileCheck2,
        hint: 'Fila de documentos do motorista: conferir, aprovar ou recusar',
        // `DOCUMENT_REVIEW_ROLES` (dono e revisor de documentos), espelho de `@vuumbora/api-client/admin`. O
        // servidor devolve 403 em toda rota de documento para os outros papéis; isto é só o menu não mentir.
        // O detalhe do motorista mora DENTRO deste prefixo (`/document-reviews/drivers/:id`) de propósito: a
        // tela de acesso negado do `AppShell` casa por prefixo e cobre as duas rotas.
        roles: DOCUMENT_REVIEW_ROLES,
      },
      {
        label: 'Conferir selfies',
        href: '/identity-checks',
        icon: ScanFace,
        hint: 'Comparar a selfie de conferência com a foto aprovada do motorista',
        // `IDENTITY_CHECK_ROLES` é o MESMO array de `DOCUMENT_REVIEW_ROLES` (docs/contrato-foto-motorista.md,
        // "Painel"): quem já compara CPF/CNH contra o arquivo é quem compara a selfie contra a foto aprovada.
        // O servidor devolve 403 para os demais; isto só evita oferecer uma porta que o papel não abre.
        roles: IDENTITY_CHECK_ROLES,
      },
    ],
  },
  {
    title: 'Operação',
    items: [
      {
        label: 'Corridas ao vivo',
        href: '/trips',
        icon: Radio,
        hint: 'Corridas em andamento agora: linha do tempo e saída administrativa',
        // Espelha `requireTripOpsAccess` (`requireAdminRole('dono', 'operacao')`) em
        // apps/api/src/trips/admin-route.ts. O servidor devolve 403 para os demais; isto só evita
        // oferecer uma porta que o papel não abre. Grupo depois de "Motoristas" DE PROPÓSITO: a
        // primeira área de `dono`/`operacao` continua sendo o pré-cadastro (`homePathForRole`) — não
        // pedido nesta entrega mudar a tela de pós-login, só acrescentar a rota ao menu.
        roles: ADMIN_TRIP_ROLES,
      },
      {
        label: 'Alertas de segurança',
        href: '/safety-alerts',
        icon: Siren,
        hint: 'SOS e avisos de que o motorista não bate com a foto aprovada, do mais recente para o mais antigo',
        // Espelha o MESMO `preHandler` (`requireTripOpsAccess`) de "Corridas ao vivo" — é a rota
        // `/v1/admin/safety-alerts` do mesmo arquivo de rota. O servidor devolve 403 para os demais;
        // isto só evita oferecer uma porta que o papel não abre.
        roles: SAFETY_ALERT_ROLES,
      },
      {
        label: 'Despacho',
        href: '/settings/dispatch',
        icon: Gauge,
        hint: 'Tempo de oferta, raio de busca, candidatos, cotação e favorito, por cidade',
        // Espelha `requireOperationsAccess` (`requireAdminRole('dono', 'operacao')`) em
        // apps/api/src/routes/admin-operations-settings-route.ts — preHandler PRÓPRIO deste arquivo,
        // não o mesmo de "Corridas ao vivo" (valores iguais por coincidência, ver dispatchSettingsTypes.ts).
        roles: DISPATCH_SETTINGS_ROLES,
      },
      {
        label: 'Categorias',
        href: '/settings/categories',
        icon: Tags,
        hint: 'Nome, descrição, ordem, liga/desliga e liberação jurídica de cada categoria',
        // Leitura: mesmo preHandler de "Despacho". A ESCRITA de alguns campos (ligar/desligar, liberação
        // jurídica) é só `dono` — a tela esconde os botões para `operacao`; o servidor é a proteção real.
        roles: CATEGORY_READ_ROLES,
      },
    ],
  },
  {
    title: 'Configurações',
    items: [
      {
        label: 'Usuários',
        href: '/users',
        icon: Users,
        hint: 'Contas do painel administrativo e os papéis de cada uma',
        // Espelha `requireAdminRole('dono')` em apps/api/src/routes/admin-user-route.ts (ver também
        // `lib/permissions.ts` → `canManageAdminUsers`). O backend devolve 403 para os demais.
        roles: ['dono'],
      },
      {
        label: 'E-mail',
        href: '/email',
        icon: Mail,
        hint: 'Servidor SMTP que envia os e-mails do VuumBora',
        // Espelha `requireAdminRole('dono')` em apps/api/src/routes/admin-email-settings-route.ts. O backend
        // devolve 403 para os demais; isto só evita oferecer uma porta que o papel não abre.
        roles: ['dono'],
      },
      {
        label: 'Integrações',
        href: '/settings/integrations',
        icon: Plug,
        hint: 'Mapa (Mapbox) e armazenamento de documentos — credenciais de fornecedor',
        // Espelha `requireOwner` (`requireAdminRole('dono')`) em apps/api/src/routes/admin-operations-settings-route.ts,
        // preHandler PRÓPRIO deste arquivo (mesmo valor de "E-mail" por coincidência, não por ser a mesma função).
        roles: INTEGRATIONS_ROLES,
      },
      {
        label: 'Backup',
        href: '/settings/backup',
        icon: HardDriveDownload,
        hint: 'Cópia diária do banco fora do servidor, destino no Google Drive e a chave que a abre',
        // `BACKUP_ROLES` (só `dono`), espelho de `docs/contrato-admin-backup.md`. O servidor devolve 403
        // para os demais; isto só evita oferecer uma porta que o papel não abre.
        roles: BACKUP_ROLES,
      },
      {
        label: 'Pagamentos',
        href: '/settings/payment',
        icon: CreditCard,
        hint: 'Provedor de cobrança, credenciais e roteamento de Pix e cartão',
        // Espelha `requireAdminRole('dono', 'financeiro')` em apps/api/src/routes/admin-payment-settings-route.ts
        // (leitura — a ESCRITA ali é só `dono`, e o próprio formulário trata isso). O backend devolve 403 para
        // os demais; isto só evita oferecer uma porta que o papel não abre.
        roles: PAYMENT_READ_ROLES,
      },
      {
        label: 'Tarifa',
        href: '/settings/fares',
        icon: Banknote,
        hint: 'Histórico de versões, simulador e publicação da tarifa — decisão 7 do dono',
        // Só `dono` (`FARE_ADMIN_ROLES`, `docs/decisoes-do-dono.md` — "Quem publica é o dono, não a
        // equipe"). Rota real no ar desde 04/12 (`7301c9f`); isto só evita oferecer uma porta que o papel não abre.
        roles: FARE_ADMIN_ROLES,
      },
      {
        label: 'Comissão',
        href: '/settings/platform-fees',
        icon: Percent,
        hint: 'Comissão e taxa de cancelamento, por categoria, com histórico — F4',
        // Só `dono` (`PLATFORM_FEE_ROLES`), mesmo padrão de "Tarifa". A tela nasce vazia: a faixa
        // 20-25% e a taxa de cancelamento ainda não foram decididas pelo dono.
        roles: PLATFORM_FEE_ROLES,
      },
    ],
  },
  {
    title: 'Privacidade',
    items: [
      {
        label: 'Pedidos',
        href: '/privacy-requests',
        icon: FileLock2,
        hint: 'Pedidos do titular (LGPD) recebidos por e-mail — registrar, acompanhar prazo e ver a trilha',
        // `PRIVACY_QUEUE_ROLES` (dono e suporte — é quem lê o contato@ na prática, LG-D1), espelho de
        // `@vuumbora/api-client/admin`. O servidor devolve 403 para os demais; isto só evita oferecer uma
        // porta que o papel não abre. Fase L0: sem vínculo a conta, verificação ou execução ainda.
        roles: PRIVACY_QUEUE_ROLES,
      },
    ],
  },
  {
    title: 'Segurança',
    items: [
      {
        label: 'Casos',
        href: '/risk-cases',
        icon: ShieldAlert,
        hint: 'Casos abertos pela varredura do antifraude: sinais, contenções e decisão',
        // `RISK_CASE_ROLES` (dono e operação, `docs/arquitetura-antifraude-e-fila-lgpd.md` §A6), espelho de
        // `@vuumbora/api-client/admin`. O servidor devolve 403 para os demais; isto só evita oferecer uma
        // porta que o papel não abre. Fase A2: abrir caso à mão, assumir e regras com step-up (A3) ainda não têm porta.
        roles: RISK_CASE_ROLES,
      },
      {
        label: 'Regras',
        href: '/risk-rules',
        icon: SlidersHorizontal,
        hint: 'Limiar, janela e o que cada regra do antifraude faz quando dispara',
        // `RISK_RULE_ROLES` (só dono, §A6 — diferente de "Casos" acima), espelho de `@vuumbora/api-client/admin`.
        // O servidor devolve 403 para os demais; isto só evita oferecer uma porta que o papel não abre.
        roles: RISK_RULE_ROLES,
      },
    ],
  },
  {
    title: 'Minha conta',
    items: [
      {
        label: 'Segurança',
        href: '/security',
        icon: ShieldCheck,
        hint: 'Verificação em duas etapas e códigos de recuperação',
        // Sem `roles`: todo papel autenticado tem conta e pode (ou precisa) usar 2FA.
      },
    ],
  },
];

/** Lista achatada — conveniente para busca e para casar a rota atual. */
export const ADMIN_NAV_ITEMS: readonly NavItem[] = flattenNav(ADMIN_NAV);

/**
 * Primeira área que o papel ENXERGA no menu — destino de `/` e do pós-login. Antes era sempre
 * `/driver-applications`, e quem não abre o pré-cadastro (revisor de documentos, suporte, financeiro)
 * entrava direto na tela de "acesso restrito". Para `dono` e `operacao` continua o pré-cadastro (primeiro
 * item do mapa). Sem papel (deslogado/checando) cai no primeiro item sem restrição.
 */
export function homePathForRole(role: AdminRole | null | undefined): string {
  return filterNavForRole(ADMIN_NAV, role)[0]?.items[0]?.href ?? '/security';
}

/** Item cuja rota casa com o pathname atual (o mais específico vence). */
export function matchAdminNavItem(pathname: string): NavItem | undefined {
  return matchNavItem(ADMIN_NAV, pathname);
}
