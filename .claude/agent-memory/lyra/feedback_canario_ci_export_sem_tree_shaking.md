---
name: feedback_canario_ci_export_sem_tree_shaking
description: Por que um grep de texto no bundle exportado NÃO prova "identidade mock não entrou no bundle" quando a escolha é um branch runtime — mas PROVA quando a escolha é troca de módulo em tempo de build (resolver.resolveRequest do Metro). F02, 22/11/2026, revisado no mesmo dia.
metadata:
  type: feedback
---

**ATUALIZAÇÃO (mesmo dia, correção do Atlas):** a conclusão original abaixo ("só dá pra provar por
ausência de artefato, nunca por grep no bundle") valia para o desenho de 1 arquivo com `if` em runtime, que
foi REJEITADO. O desenho final usa TROCA DE MÓDULO (`metro.config.js` → `resolver.resolveRequest`
redireciona `./mode` para `./mode.mock.ts` ou `./mode.http.ts`, nunca os dois) — nesse desenho, um grep por
um marcador único DENTRO do arquivo perdedor **prova ausência de verdade**, porque o arquivo inteiro nunca
entra no grafo de dependências do Metro (não é uma questão de minificação/dead-code; o bundler nem tenta
resolver aquele caminho). Confirmei isso de verdade: export de produção sem o marcador, export de
desenvolvimento COM o marcador, nos dois apps, grep direto no `.js` final. A diferença entre os dois casos
é exatamente "o branch é resolvido por um `if` em runtime (não prova por grep) vs. por resolução de módulo
em tempo de build (prova por grep)" — ver o parágrafo final, que já apontava para isso.

Ao desenhar o "texto-canário" da F02 (CI provar que identidade simulada não entra na build de produção),
quase usei grep no bundle exportado procurando textos só-do-mock (ex.: `'demonstração: código 123456'`, o
hint do `MockBadge` em `codigo.tsx`/`redefinir-senha.tsx`). **Isso não funciona como prova de ausência**: esse
texto fica dentro de `identity.mode === 'mock' ? <MockBadge .../> : null` — `identity.mode` é uma PROPRIEDADE
RUNTIME de um objeto retornado por `createIdentityClient()`, não um literal que o bundler resolve em tempo de
build. O Metro (sem tree-shaking avançado entre módulos) não consegue provar esse branch morto e constant-fold
a expressão, então a string do hint continua no bundle MESMO com `IDENTITY_MODE = 'http'` — um grep "não achei
'123456', logo está seguro" seria um FALSO POSITIVO de segurança (a string sempre esteve e sempre vai estar lá,
independente do modo real).

Pelo mesmo motivo, `mock-adapter.ts` inteiro continua importado e bundlado por `client.ts` mesmo que o app só
chame `createIdentityClient({mode: 'http', ...})` — o `if (mode === 'http') {...} else { createMockIdentityApi
(...) }` dentro do pacote faz as DUAS pernas existirem no bundle, porque `mode` ali é um parâmetro de função,
não uma constante que o bundler possa propagar entre pacotes do monorepo.

**O canário que realmente prova algo:** não é o que está DENTRO do bundle, é se o bundle **existe**. A pasta
de saída do `expo export` é criada pelo Expo CLI ANTES de carregar o `metro.config.js` — quando a guarda
(`assertIdentityIsNotMock` / `assertApiUrlIsHttps`) lança, a pasta fica lá, mas VAZIA (sem nenhum arquivo). A
prova de CI certa é: (1) caso positivo com `IDENTITY_MODE='http'` + https de verdade tem que SAIR com arquivos;
(2) dois controles negativos (API em `http:`; `IDENTITY_MODE` trocado para `'mock'` via `sed` numa cópia do
checkout, restaurada depois) têm que ABORTAR (exit ≠0) com a pasta vazia E a mensagem de erro esperada
(`grep` no STDERR do comando, não no bundle). Isso prova a GUARDA funciona de verdade, em vez de inferir
segurança de um grep que teria dado o mesmo resultado nos dois cenários.

**Como aplicar:** qualquer "canário" futuro contra um bundle React Native/Expo precisa primeiro responder
"esse branch é resolvido em tempo de build (constante importada, `__DEV__`, literal) ou em runtime (função,
estado, prop)?". Só o primeiro caso é seguro de provar por grep no artefato final; o segundo só se prova pela
GUARDA DE BUILD abortando (ou não) a geração do artefato, nunca pelo conteúdo dele.
