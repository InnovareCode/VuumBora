---
name: project_f02_apps_modo_http_por_perfil
description: F02/B4 — passageiro e motorista com modo de identidade (mock/http) por TROCA DE MÓDULO no metro.config.js (não por if em runtime), guarda de https, trava de eas submit e canário de CI real (22/11/2026, revisado no mesmo dia por correção do Atlas). Consulte antes de mexer em apps/*/src/identity, metro.config.js, eas.json ou no passo de export do CI.
metadata:
  type: project
---

Fatia F02 do plano mestre, entregue em 22/11/2026. **Desenho final (2ª versão, por correção do Atlas — a 1ª
versão com `IDENTITY_MODE` literal fixo em `'http'` foi REJEITADA e está documentada abaixo como erro a não
repetir)**: o modo da identidade é escolhido por **troca de módulo** no `metro.config.js`, não por um `if`
em runtime.

## Por que a 1ª versão (IDENTITY_MODE literal fixo) foi rejeitada

Eu havia fixado `const IDENTITY_MODE = 'http' as const` nos dois apps, sempre, em todo perfil — inclusive
`development`. Isso quebra a F09 (portão de qualidade, regressão visual) e as baterias da Íris, que
dependem de telas com DADO DE DEMONSTRAÇÃO, sem API nem banco de pé (o plano mestre já dizia "development
pode usar mock"; eu havia descartado isso por achar que complicaria a guarda de build). O Atlas corrigiu:
"mock em lugar nenhum não serve".

## Desenho final: troca de módulo

- `apps/*/src/identity/mode.ts` (novo, nos dois apps): só o CONTRATO (`type IdentityModeConfig`) e uma
  função `identityModeConfig()` que **lança erro se executada de verdade** ("mode.ts foi carregado
  diretamente...") — existe só para TypeScript/editor resolverem `./mode` estaticamente. O Metro NUNCA
  deveria bundlar o corpo dela.
- `apps/*/src/identity/mode.http.ts` (novo): `baseUrl` de `EXPO_PUBLIC_API_URL` (com `requiredApiBaseUrl()`
  que falha com mensagem clara se ausente), `allowInsecureHttp: __DEV__`.
- `apps/*/src/identity/mode.mock.ts` (novo, RESTAURADO por decisão do Atlas): `mockLegal`, `MOCK_LATENCY_MS`
  — o que existia antes dentro de `identityClient.ts`. Tem um marcador ÚNICO,
  `VUUMBORA_MOCK_MODE_CANARY = 'vuumbora-identity-mock-mode-canary-f02'`, referenciado dentro de
  `identityModeConfig()` (um `console.log` em dev) para não ser cortado como export morto.
- `apps/*/src/identity/identityClient.ts`: importa `{ identityModeConfig } from './mode'` e espalha o
  resultado em `createIdentityClient({ ...identityModeConfig(), accountType, platform, ... })`. MANTIDO
  sem mudança: o gancho `__vuumboraIdentity` (`__DEV__ && Platform.OS === 'web'`) — a Íris usa para
  monkey-patch mesmo em modo http; NÃO remova achando que é só do mock (ver
  `.claude/agent-memory/iris/feedback_harness_passada_5.md`).
- `apps/*/metro.config.js` (idêntico nos dois apps): `config.resolver.resolveRequest` intercepta SÓ o
  pedido `'./mode'` vindo de `identityClient.ts` (comparado por `path.normalize(context.originModulePath)
  === IDENTITY_CLIENT_FILE_ABS`, caminho absoluto, NUNCA regex de texto) e redireciona para
  `./mode.mock` ou `./mode.http` via `context.resolveRequest(context, './${target}', platform)` — delegar
  para o resolver DEFAULT do Metro, não reimplementar resolução. Tudo mais passa reto para
  `context.resolveRequest(context, moduleName, platform)` sem interceptar.
  - `resolveIdentityModeTarget(profile, env)`: `preview`/`production` → SEMPRE `'mode.http'` (sem exceção).
    `development` → `'mode.mock'` por padrão; `VUUMBORA_IDENTITY=http` no **ambiente real** (nunca `.env`,
    mesma regra de `VUUMBORA_BUILD_PROFILE`) força `'mode.http'` para testar contra API local.
  - `assertIdentityModeIsHttp(target, profile)`: cinto-e-suspensório — se `preview`/`production` E
    `target !== 'mode.http'`, ABORTA. Por construção isso nunca deveria disparar; existe para falhar alto
    se um bug futuro quebrar essa garantia.
  - `assertApiUrlIsHttps(env, profile)`: inalterado da 1ª versão — `preview`/`production` exigem
    `EXPO_PUBLIC_API_URL` https, aborta sem isso.
  - `identityModeFileExists(target)`: confere que `src/identity/${target}.ts` existe antes de prosseguir
    (mensagem clara em vez do erro genérico de resolução do Metro).
- `apps/*/eas.json`: `"submit": { "production": { "android": {}, "ios": {} } }` — travar fora de production
  é só NÃO declarar o perfil em `submit` (o EAS CLI recusa sozinho). Não validei com `@expo/eas-json`
  oficial (tentativa de usar o pacote em cache do npx foi bloqueada pelo classificador de permissões como
  "Undermining Oversight"); só sintaxe JSON.
- `apps/*/.env.example` (novos): documentam `EXPO_PUBLIC_API_URL` para teste local
  (`http://localhost:3101`, porta real de `apps/api/.env`).
- `.github/workflows/ci.yml`: passo no job `check` com 3 checagens por app: (1) export de produção https
  válido tem que SAIR **sem** o canário do mock no bundle (`grep -rqF` pelo marcador — isso SIM prova
  ausência, porque o arquivo inteiro não entra no grafo quando o resolver aponta para `mode.http`); (2)
  negativo com `EXPO_PUBLIC_API_URL` http tem que abortar com pasta vazia e mensagem citando "https"; (3)
  negativo mutando `metro.config.js` via `sed` (a linha `if (profile === 'preview' || profile ===
  'production') return 'mode.http';` → `'mode.mock'`), restaurado depois, tem que abortar com pasta vazia
  e mensagem citando "simulada". Rodei o script EXATO do workflow localmente, do zero, várias vezes (ver
  [[feedback_canario_ci_export_sem_tree_shaking]] — atualizado com a 2ª metade da lição).
- `docs/build-e-deploy.md` e `docs/mapbox.md`: atualizados (removida menção ao escape morto e à 1ª versão
  do design; descrevem a troca de módulo).

## PENDÊNCIA que não resolvi (fora da minha zona — Vulcano cuida)

`tools/qualidade-tela/cli.mjs` ainda referencia `VUUMBORA_ALLOW_MOCK_IDENTITY_IN_PRODUCTION` (morto) e não
passa `--dev` no `expo export`. O Atlas já avisou o Vulcano: a captura em `development` precisa de
`expo export --platform web --dev` (sem `--dev`, o Expo CLI força `NODE_ENV=production`, então o resolver
cairia em `mode.http` e a ferramenta perderia o dado de demonstração). **Comportamento do próprio
`--dev` já confirmado por mim**: com `mode.mock` o `identity.mode` fica `'mock'` em runtime real (Playwright
contra o export servido estaticamente, não só grep de bundle).

## Armadilha real que apareceu DURANTE o trabalho (não é bug do desenho final)

O Vulcano reportou (via Atlas) que `expo export --platform web --dev` falhava em RUNTIME com "mode.ts foi
carregado diretamente" — ou seja, o resolver não estava interceptando `./mode`. Reproduzi exaustivamente
(export fresco, sequência produção-depois-dev, dev simples, dev com `VUUMBORA_IDENTITY=http`, nos dois
apps, com execução REAL no navegador via Playwright servindo o export estático) e **não consegui
reproduzir** no estado final dos arquivos: `identity.mode` sempre resolveu certo (`'mock'` em dev puro,
`'http'` com o override ou em produção), sem o erro do stub. Conclusão mais provável: o Vulcano testou
numa janela em que eu ainda estava editando os arquivos (checkout compartilhado, sem isolamento entre
agentes) — por exemplo, depois de `identityClient.ts` já importar `./mode` mas antes de `mode.mock.ts`
e/ou o resolver do `metro.config.js` existirem. **Se isso aparecer de novo**: confira primeiro se
`apps/<app>/src/identity/mode.ts`, `mode.http.ts`, `mode.mock.ts` E o bloco
`config.resolver.resolveRequest` em `metro.config.js` existem TODOS ao mesmo tempo antes de suspeitar de
um bug de lógica — um conjunto de arquivos parcialmente escrito reproduz exatamente esse sintoma.

## O que PROVEI de verdade (não só por leitura), nesta 2ª versão

- `npm run typecheck` dos dois apps, `npm run check` (boundaries + docker-context) e os 149 testes de
  identidade de `@vuumbora/api-client` (`test/identity-*.test.ts`) verdes.
- `expo export --platform web` de produção (https válido) dos dois apps: sai com arquivos, SEM o canário
  do mock no bundle (`grep -rqF` não encontra).
- `expo export --platform web --dev` dos dois apps: SAI com o canário do mock presente no bundle
  (`__common-*.js`), e eu CONFIRMEI em runtime (servindo o export com um servidor estático próprio +
  Playwright) que `window.__vuumboraIdentity.mode === 'mock'`, sem erro de console nem stack trace do
  stub, nos DOIS apps.
- `VUUMBORA_IDENTITY=http` em `expo export --dev`: canário do mock AUSENTE (prova que o override funciona).
- `VUUMBORA_IDENTITY=bogus`: aborta com mensagem clara.
- Os 3 controles do passo de CI (positivo + 2 negativos) rodando LOCALMENTE, do arquivo exato do workflow,
  múltiplas vezes, nos dois apps, com restauração byte-a-byte confirmada do `metro.config.js` mutado.
- `npm run check` completo do monorepo tem uma falha PRÉ-EXISTENTE e não-relacionada em
  `packages/api-client` (WIP de outra fatia, `src/trip/`, `*-ride-mock.test.ts` — arquivos `??` no git
  status desde ANTES desta sessão começar); isolei e confirmei que só os testes de identidade (os que esta
  fatia toca) são 100% verdes.

## O que NÃO provei

Fluxo completo (cadastro → código → login → sair) contra `apps/api` + Postgres de verdade — sem Postgres
nem Docker nesta máquina/sessão. Quem tiver Postgres local precisa rodar isso antes de fechar a F02 de
ponta a ponta.
