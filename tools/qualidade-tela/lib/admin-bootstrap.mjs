// Sessão mock do admin para telas atrás de `<RequireAuth>` (src/App.tsx) — equivalente
// ao `auth-bootstrap.mjs` dos apps Expo, mas por um caminho mais simples: a sessão mock
// do admin (`apps/admin/src/api/auth.ts`, `createMockAuthAdapter`) vive em
// `sessionStorage`, não só em memória da página. Por isso não precisa logar pelo
// CLIENTE (register/login) depois do `goto` — basta a chave já existir em
// `sessionStorage` ANTES do primeiro script da página rodar, o que só dá para garantir
// com `browserContext.addInitScript()` (roda antes de qualquer `<script>` do documento,
// inclusive o 1º). Chamar isto DEPOIS de `context.newPage()`/`page.goto()` não
// funcionaria: a leitura de `api.auth.me()` já teria acontecido no load anterior.
//
// `/login` e `/activate` são as únicas rotas públicas do admin (ver App.tsx) — se a
// tela pedida for uma delas, não injeta nada: injetar sessão a mais mandaria `/login`
// embora (`status === 'signedIn'` redireciona para a home), o que quebraria a captura
// da própria tela de login.

/** Mesma chave de `apps/admin/src/api/auth.ts` (`MOCK_SESSION_KEY`). Duplicada aqui de
 * propósito (a ferramenta não importa código do app — fronteira do briefing original,
 * "não altera nenhum app"): se a chave mudar lá, o pior caso é esta sessão parar de ser
 * lida (telas protegidas voltam a cair no login) e não um erro silencioso. */
const MOCK_SESSION_KEY = '__vuumbora_admin_mock_session__';

/** Papel 'dono' (não 'owner', ver ADMIN_ROLES em apps/admin/src/api/types.ts): o papel
 * com acesso a TODAS as áreas do painel, incluindo as restritas por papel
 * (DocumentReviewQueuePage, UsersPage) — a ferramenta fotografa a tela no caminho mais
 * aberto, não precisa de uma conta por papel para o escopo de hoje. */
const ADMIN_MOCK = {
  id: 'sonda-qualidade-tela',
  name: 'Sonda Qualidade de Tela',
  email: 'sonda.qualidade.tela@vuumbora.test',
  role: 'dono',
};

const ROTAS_PUBLICAS = new Set(['/login', '/activate']);

/**
 * Prepara `context` (ainda sem página) com a sessão mock do admin, a menos que
 * `tela.rota` seja uma rota pública. Só tem efeito em telas com `tela.app === 'admin'`
 * — chamar para os outros apps é no-op.
 *
 * @returns {Promise<boolean>} true se injetou a sessão.
 */
export async function prepararSessaoAdmin(context, tela) {
  if (tela.app !== 'admin') return false;
  const rotaBase = tela.rota.split('?')[0];
  if (ROTAS_PUBLICAS.has(rotaBase)) return false;

  await context.addInitScript(
    ({ chave, valor }) => {
      try {
        window.sessionStorage.setItem(chave, valor);
      } catch {
        // sessionStorage indisponível: a tela cai no login, igual ao próprio app faz
        // quando isso acontece de verdade (ver comentário de auth.ts) — não é motivo
        // para quebrar a abertura da tela.
      }
    },
    { chave: MOCK_SESSION_KEY, valor: JSON.stringify(ADMIN_MOCK) },
  );
  return true;
}
