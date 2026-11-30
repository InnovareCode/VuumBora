---
name: feedback_sonda_ativacao_links_vs_router_replace
description: A sonda `ativacaoLinks` (`tools/qualidade-tela`) reporta `controleInvalido` para um LinkButton que navega com `router.replace()` — não é bug do componente, é o `goBack()` da sonda não tendo pra onde voltar. Como confirmar antes de "corrigir" algo que já está certo.
metadata:
  type: feedback
---

**Sintoma:** `node cli.mjs sondas` reportou `ativacaoLinks.controleInvalido` pro
`LinkButton` "Voltar ao início" (P07b, `SearchingPanel`) e "Agora não" (P10, `concluida.tsx`)
— `espacoNaoAtiva: false` e `cliqueAtiva: null` em TODOS os tamanhos, de forma 100%
reprodutível. Outros `LinkButton` da mesma tela/app (P02b: "Entrar", "Ler os Termos")
passam limpo (`controleValido: true`).

**Causa raiz:** `lib/probes/ativacao-links.mjs` testa Enter → Espaço → Alt+Enter → clique,
desfazendo cada navegação com `page.goBack()` entre os passos (`desfazerSeNavegou`). Isso só
funciona se a navegação testada usa `router.push` (o histórico tem uma entrada pra voltar).
Meus dois links usam `router.replace('/')` DE PROPÓSITO — é o mesmo "não dá pra voltar pra
corrida depois de cancelar/concluir" que já existia no `concluida.tsx` antes desta fatia
(comentário original: "`router.replace('/')` e `startNewRide()`: não volta para a corrida").
Depois do 1º teste (Enter) navegar e `goBack()` falhar em voltar pra `/corrida` (não há pra
onde ir — a entrada foi SUBSTITUÍDA, não empilhada), os passos seguintes (Espaço, clique)
rodam contra a HOME, não contra o link original — por isso o "clique" não acha o elemento
(`cliqueAtiva: null`, zero `[role=link]` na Home) e o "Espaço" parece "ativar" (está medindo
outra coisa, não o meu link).

**Como confirmei que NÃO é bug real:** script Playwright ad hoc (fora da ferramenta,
`garantirSessaoEDestino` de `lib/auth-bootstrap.mjs` pro bootstrap de sessão) testando CLIQUE
direto e ENTER direto, sem ciclo de `goBack`: os dois navegam corretamente pra `/` nos dois
links. Só quando reproduzi o padrão exato da sonda (Enter → `goBack()`) é que o `path` ficou
em `/` (a Home) e `[role=link]` sumiu — provando que o `goBack()` é quem falha, não o
componente.

**Regra pra próxima vez:** antes de "corrigir" um achado de `ativacaoLinks` num link que usa
`router.replace`, reproduzir o CLIQUE/ENTER isolado (1ª interação da página, sem ciclo de
desfazer) — se funcionar isolado, o achado é artefato da sonda com navegação terminal, não
defeito. Promover essa exceção pra dentro da sonda (ignorar `controleInvalido` quando
`goBack()` não voltou pro MESMO pathname) é melhoria de ferramenta, não desta fatia.

Ver também [[project_p07_p10_onda4_padrao_premium]], [[bug_rnweb_link_role_div_enter_nao_ativa]].
