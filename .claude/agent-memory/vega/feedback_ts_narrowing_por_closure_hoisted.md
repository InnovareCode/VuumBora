---
name: feedback-ts-narrowing-por-closure-hoisted
description: TypeScript não confia na narração de `if (!x) return` dentro de `function` ANINHADA (hoisted) referenciando `x` do escopo de fora — só através de uma ligação cujo tipo já nasceu não-nulo. Usar ao escrever qualquer rota/serviço que faz `const cfg = load(); if (!cfg) {...; return;} ` e depois declara `function` (não `const fn = () => {}`) que usa `cfg`.
metadata:
  type: feedback
---

Regra: depois de um guarda `if (!authConfig) { ...; return; }` no topo de uma função, declarar `function
handleX(...) { usa authConfig }` MAIS ABAIXO na mesma função NÃO herda a narração — o TypeScript ainda
vê `authConfig: AuthConfig | null` dentro de `handleX`, porque `function` aninhada é HOISTED (existe,
em teoria, antes do guarda rodar) e o compilador não assume que ela só vai ser chamada depois.

**Por quê isto importa**: não é um erro óbvio de tipo — compila normal até alguém usar `authConfig.algumCampo`
dentro da função aninhada, e o erro (`Type 'X | null' is not assignable...`) aponta para o USO, não para
a causa real (a declaração `function`). Fácil perder tempo tentando "melhorar o guarda" quando o guarda
já está certo.

**Correção que funciona**: criar uma NOVA `const` logo depois do guarda, atribuída a partir da variável
já estreitada: `const config: AuthConfig = authConfig;` (ou renomear a variável original). O tipo de
`config` nasce não-nulo PELA ATRIBUIÇÃO (inferência normal), não por narração persistida através de uma
closure — então qualquer `function` aninhada que use `config` em vez de `authConfig` compila.

**Como aplicar**: sempre que uma rota seguir o padrão "`loadX()` pode devolver `null`; se `null`, registra
uma rota de fallback (503) e `return`; senão, segue com `handleY`/`handleZ` DECLARADOS como `function`
(não arrow assignado a `const`) usando o valor carregado" — rebatize a variável narrada numa `const` nova
logo após o guarda, ANTES de declarar qualquer `function` que a use. Alternativa equivalente: trocar as
funções aninhadas de `function nome(...) {}` para `const nome = (...) => {}` — arrow/function
EXPRESSION não hoisteia, então a narração do guarda sobrevive sem precisar da `const` extra. Qualquer
uma das duas resolve; a `const` extra foi a escolhida em [[project-m5-c6-websocket-realtime]] por pedir
a MENOR mudança (uma linha, sem renomear nada mais abaixo).
