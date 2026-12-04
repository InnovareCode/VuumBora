# Padrão de layout do painel admin

Autora: Nova (arquitetura) · 03/12/2026 · estado: **spec, nada implementado**.
Escopo: o **quadro** de cada tela do `apps/admin` (padding externo, largura, ritmo vertical, quem é dono de cada
espaço). Fora de escopo: cor, tipografia, componentes internos (cards, tabelas, diálogos). Complementa o
`docs/padrao-premium-telas.md` §16, que já fixa os tamanhos-alvo do painel: **1280×800, 1440×900, 768×1024 e 390×844**.

---

## 0. Contexto e hipóteses

- Painel interno, equipe pequena (dono + revisores), poucas dezenas de usuários. Não é escala, é **acabamento**: o
  dono quer o admin no patamar premium, e o que mais denuncia amadorismo num painel é **a borda esquerda e o título
  pulando de lugar** quando se troca de tela. Este padrão existe para isso não acontecer.
- Hoje cada tela monta o próprio quadro: `max-w-3xl` (Email), `max-w-2xl` (Segurança), sem largura (listas), CSS
  Module próprio (detalhe da candidatura), `mb-6`/`mb-5`/`mb-4` soltos entre blocos, e quatro telas fora da casca cada
  uma com seu frame.
- **"13 telas"** = as 11 páginas de `src/pages` + `SessionUnavailable` (tela cheia quando `GET /me` falha) + o
  carregamento inicial "Verificando sessão…" (`App.tsx`, `RequireAuth` e rota `/`). As etapas de 2FA do login
  (`SecondFactorStep`, `EnrollmentStep`) vivem dentro do mesmo frame do Login e não contam como tela à parte.
- Breakpoints são os padrões do Tailwind v4 (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). A sidebar de 272 px aparece
  em `lg`. Nada disso muda.

> **Armadilha que a Lyra precisa ter em mente:** o `@theme` do admin sobrescreve `--spacing-0..10` com a escala do
> design system. Então `p-8` aqui vale **40 px**, não os 32 px do Tailwind padrão; `p-7` = 32, `p-9` = 48, `p-10` = 64.
> Classes acima de 10 (`h-16`, `h-20`) caem na escala padrão (0,25 rem × n). Todo número deste documento está em px reais.

---

## 1. Escala de padding (uma só, dona: a casca)

O `<main>` do `AppShell` continua sendo o **único** dono do padding externo. Nenhuma página põe padding ou margem na
própria raiz.

| Faixa | Lateral (inline) | Topo | Base | Origem |
|---|---|---|---|---|
| < 640 (celular) | 16 | 16 | 48 | `--space-4` / `--space-4` / `--space-9` |
| 640 a 1023 (tablet) | 24 | 24 | 48 | `--space-6` / `--space-6` / `--space-9` |
| ≥ 1024 (desktop, com sidebar) | 40 | 40 | 64 | `--space-8` / `--space-8` / `--space-10` |

Por quê:

- **Lateral = topo** até o desktop: o primeiro elemento da tela fica no mesmo "canto" visual que a borda lateral, o
  que dá o enquadramento limpo. Os valores laterais são exatamente os de hoje (`p-4 sm:p-6 lg:p-8`); só o topo e a
  base passam a ser explícitos.
- **Base maior que o topo:** o último bloco (botão "carregar mais", rodapé de formulário) não pode encostar no fim
  da rolagem. Hoje encosta a 16/24/40. 48/64 é o "respiro de fim de página" de painel bem acabado.
- **A barra superior usa o mesmo lateral** (hoje `px-4 sm:px-6 lg:px-8`, já igual). Para nunca divergirem, os dois
  leem a mesma variável (`--admin-gutter`, §4.2). A borda esquerda do título da barra, do `PageHeader` e do conteúdo
  ficam na mesma vertical em todas as telas.

---

## 2. Largura máxima de conteúdo por tipo de tela

> ## ⚠️ REVOGADA EM 04/12/2026 PELO DONO
>
> **"As páginas precisam usar 100% do espaço horizontal."** `form`, `detail` e `list` **não têm mais
> teto**: ocupam toda a largura que a casca dá, com o mesmo gutter de sempre. Só `focus` continua
> estreita e centralizada (448), porque são as telas de uma decisão só — login, ativar conta, sem
> acesso, não encontrada, sessão indisponível — que não têm vizinho com quem alinhar. **Confirmado
> pelo dono em 04/12/2026**, perguntado diretamente: "mantenha estreito".
>
> A regra está num lugar só: `MAX_WIDTH` em `apps/admin/src/components/layout/Page.tsx`. O tipo
> continua sendo declarado por cada tela (`width="list"` etc.) porque ainda diz o que a tela é, e
> porque voltar atrás em qualquer um dos tipos é editar uma linha.
>
> **O que o dono trocou, sabendo:** os argumentos abaixo (medida de leitura de ~75 caracteres no
> formulário, e o olho perdendo a linha da tabela acima de ~1280) continuam válidos como teoria
> tipográfica — e valem cada vez mais quanto maior o monitor. Medido em 04/12 a 1440 px, a diferença
> é de 768 para 1073 px de conteúdo; num monitor de 2560 o formulário passaria de 768 para ~2200, e
> aí a leitura piora de verdade. Se isso incomodar quando houver um monitor desses, é esta nota que
> explica por quê.
>
> **O resto deste documento continua valendo**: a escala de padding (§1), o alinhamento à esquerda
> (§2.1) e o ritmo vertical. Foi só o teto de largura que caiu.

Quatro tipos, quatro larguras, todas múltiplas de 64 (`--space-10`), para a grade ficar coerente com a escala.

| Tipo | Largura | Telas |
|---|---|---|
| `focus` (status, acesso, autenticação) | **448** | Login, Ativar conta, Não encontrada, Sem acesso, Sessão indisponível, Verificando sessão |
| `form` (configuração, formulário) | **768** | E-mail, Segurança |
| `detail` (detalhe de um registro) | **1152** | Detalhe da candidatura, Documentos do motorista |
| `list` (tabela, fila, lista) | **1280** | Pré-cadastro, Usuários, Fila de documentos |

O porquê de cada valor:

- **`focus` 448.** Tela de uma decisão só (entrar, tentar de novo, voltar). Coluna estreita segura o olhar no único
  botão que importa. Três das quatro telas de status **já usam 448** (`max-w-md` em NotFound, NoAccess,
  SessionUnavailable): o valor é o que o código já convergiu sozinho. O cartão do login hoje tem 384 (`max-w-sm`) com
  40 de padding interno, o que deixa 304 úteis, apertado para o QR do 2FA e para os códigos de recuperação; passa a
  448 (368 úteis).
- **`form` 768.** Cabe a grade de duas colunas do formulário de e-mail (`EmailSettingsForm`, `sm:grid-cols-2`) com
  folga: 2 × 320 de campo + 20 de vão + 2 × 24 de padding do cartão = 708. E segura a medida de leitura das
  descrições em ~75 caracteres a 16 px. Acima disso, campo de texto de 600 px para um e-mail vira linha vazia. É o
  valor que o E-mail já usa; a Segurança (672) cresce 96 px e passa a ter a mesma borda direita do E-mail.
- **`detail` 1152 = 768 + 24 + 360.** O detalhe tem uma coluna principal e, quando há, uma lateral de ações/contexto
  (a fila de documentos do motorista usa lateral de 360 em `xl`). A coluna principal fica com a **mesma largura de um
  formulário**, e o leitor que vem das configurações reconhece a medida. Sem lateral (detalhe da candidatura), a grade
  de campos em 2 colunas fica com ~550 por coluna, bom para rótulo + valor.
- **`list` 1280.** Tabela ganha com largura, mas só até o ponto em que o olho ainda percorre a linha sem perder qual
  ação é de qual nome. Acima de ~1280 o vão entre a primeira coluna (nome) e a última (ação) faz a pessoa errar a
  linha. Nos tamanhos-alvo o teto nunca morde (ver tabela abaixo); ele existe para monitor de 1920+.

Largura útil real (calculada, não medida; a medição é da Íris, §7):

| Janela | Área útil do `<main>` | `list` | `detail` | `form` | `focus` |
|---|---|---|---|---|---|
| 1920 | 1920 − 272 − 80 = 1568 | 1280 | 1152 | 768 | 448 |
| 1440 | 1440 − 272 − 80 = 1088 | 1088 | 1088 | 768 | 448 |
| 1280 | 1280 − 272 − 80 = 928 | 928 | 928 (lateral de 320 em `lg`) | 768 | 448 |
| 768 | 768 − 48 = 720 | 720 | 720 (empilha) | 720 | 448 |
| 390 | 390 − 32 = 358 | 358 | 358 | 358 | 358 |

### 2.1 Alinhamento: à esquerda, não centralizado

Dentro da casca, o container é **alinhado à esquerda** (`margin-inline: 0`), não `mx-auto`. Motivo: com
`mx-auto`, o título de uma tela de formulário (768 centralizado) aparece 160 px à direita do título de uma lista na
mesma janela de 1440. Trocar de tela faria o cabeçalho pular. Alinhado à esquerda, ícone, título e primeira coluna
ficam no mesmo x em todas as telas da casca, alinhados com a barra superior. É o que fazem os painéis de referência
(Stripe, Linear, GitHub settings): sobra à direita, não dos dois lados.

Exceção: `focus` **é centralizado** (horizontal), dentro e fora da casca. É tela de status, sem vizinho com quem
alinhar, e o centro é a leitura certa para "uma coisa só aconteceu aqui".

Isso muda E-mail e Segurança, que hoje são `mx-auto`. É a única mudança visível grande deste padrão; ver
Pendência P1.

---

## 3. Ritmo vertical

Quem aplica é o container (`Page`), nunca a página. **Proibido `mb-*`/`mt-*` em filho direto do `Page`** e
`className="mb-6"` no `PageHeader`.

| Entre | < 640 | ≥ 640 | Token |
|---|---|---|---|
| Link "voltar" e cabeçalho | 8 | 8 | `--space-2` (o link mantém alvo de 44 com margem negativa, como o CSS atual) |
| Cabeçalho e conteúdo | 24 | 32 | `--space-6` / `--space-7` |
| Barra de ferramentas (busca, filtros, abas) e o conteúdo que ela filtra | 16 | 16 | `--space-4` |
| Seção e seção (inclui alerta de página, cartão, tabela) | 20 | 24 | `--space-5` / `--space-6` |
| Título de seção (`h2`) e o corpo da seção | 12 | 12 | `--space-3` |

Regras que derivam disso:

- **Cabeçalho → conteúdo é sempre maior que seção → seção.** É o que faz o cabeçalho "pertencer à página" e não
  parecer mais uma seção. Hoje é 24 = 24 (indistinguível).
- **A barra de ferramentas cola no que filtra** (16, menor que o vão entre seções): busca e tabela são um grupo.
- **Alerta de página é uma seção.** O aviso de conflito do detalhe (`mb-5`), o de suspensão (`mb-6`) e o de prazo da
  fila (`mb-4`) deixam de ter margem própria e passam a receber o vão de seção do container.
- Espaço **dentro** de cartão, tabela e formulário (padding de cartão, vão entre campos) não é deste padrão. Segue o
  `padrao-premium-telas.md` §3; o admin já usa 20/24 de padding de cartão e 20 entre campos.

---

## 4. Tokens: o que falta e onde mora

### 4.1 Decisão: grupo novo `layoutDesktop` no `vuumbora.tokens.json` (v1.3.0 → **v1.4.0**)

Opções consideradas:

| | Onde | Prós | Contras |
|---|---|---|---|
| A | Dentro do grupo `layout` existente do JSON | Uma fonte só | `packages/tokens` lê `raw.layout` inteiro (`dimensions(raw.layout)`) e os apps React Native passariam a carregar `theme.layout.contentList = 1280`, medida que não existe no celular. Polui o tema mobile e convida uso errado |
| B | Literal só no `@theme`/`:root` do admin | Zero mudança no design system | Quebra a regra escrita no topo do `global.css`: "cada variável é só um ALIAS, nunca um literal novo". Medida de produto escondida num app, fora da fonte única |
| **C** | **Grupo novo `layoutDesktop` no JSON**, emitido só pelo gerador do admin | Fonte única preservada; `tokens.css` continua 100 % gerado; RN não enxerga (o `packages/tokens` só lê os grupos que nomeia; `tools/qualidade-tela` só lê cores) | Exige 4 linhas no `generate-tokens-css.mjs` e um bump de versão do JSON |

**Recomendação: C.** É a única que mantém as duas regras do projeto ao mesmo tempo: fonte única de tokens (D-01) e
"`tokens.css` é gerado, não se edita". Mudança **aditiva** → minor (1.4.0). Não mexe em cor, então não depende de
aprovação de paleta do dono.

O que entra no JSON (só medidas que **não existem** na escala `spacing`):

```
layoutDesktop.sidebarWidth   272px   (hoje literal w-[272px] no AppShell)
layoutDesktop.contentFocus   448px
layoutDesktop.contentForm    768px
layoutDesktop.contentDetail 1152px
layoutDesktop.contentList   1280px
```

Cada um com `$type: "dimension"`, valor em `px` (o mesmo formato que `packages/tokens` exige, caso um dia leia o
grupo) e `$description` apontando para este documento. Gerado no CSS como:

```
--layout-desktop-sidebar-width, --layout-desktop-content-focus, --layout-desktop-content-form,
--layout-desktop-content-detail, --layout-desktop-content-list
```

### 4.2 O que fica no `global.css` do admin (só alias, nenhum literal)

Padding e ritmo **não** viram token novo no JSON: são valores da escala `spacing` que já existe. Viram papéis
semânticos no `:root` do admin, apontando para `--space-*`, com troca por media query:

```
--admin-gutter            space-4 → space-6 (≥640) → space-8 (≥1024)     lateral e topo do <main> e da barra
--admin-page-end          space-9 → space-10 (≥1024)                     base do <main>
--admin-gap-header        space-6 → space-7 (≥640)                       cabeçalho → conteúdo
--admin-gap-section       space-5 → space-6 (≥640)                       seção → seção
--admin-gap-toolbar       space-4                                        ferramentas → conteúdo
--admin-gap-heading       space-3                                        h2 → corpo
```

E no `@theme`, para virar utilitário Tailwind (o namespace de `max-w-*` no v4 é `--container-*`):

```
--container-focus:  var(--layout-desktop-content-focus)    → max-w-focus
--container-form:   var(--layout-desktop-content-form)     → max-w-form
--container-detail: var(--layout-desktop-content-detail)   → max-w-detail
--container-list:   var(--layout-desktop-content-list)     → max-w-list
```

Prefixo `--admin-*` (e não `--layout-*`) de propósito: `--layout-*` é o espaço do arquivo gerado, e um alias com
nome de token gerado vira referência circular (a mesma armadilha já documentada no `global.css`).

---

## 5. Componentes (para a Lyra)

Três peças, em `apps/admin/src/components/layout/`. Nenhuma página monta quadro à mão depois disso.

### 5.1 `Page`: o container de toda tela dentro da casca

```ts
type PageWidth = 'focus' | 'form' | 'detail' | 'list';

interface PageProps {
  /** Obrigatório, sem padrão: cada tela declara o tipo (mesma regra do `mode` do api-client). */
  readonly width: PageWidth;
  /** Link de volta acima do cabeçalho (telas de detalhe). */
  readonly back?: { readonly to: string; readonly label: string };
  /** Normalmente um <PageHeader/>. O Page aplica o vão cabeçalho → conteúdo. */
  readonly header?: ReactNode;
  /** Busca, filtros, abas. Fica a 16 do conteúdo, não a 24. */
  readonly toolbar?: ReactNode;
  /** As seções. O Page aplica o vão entre filhos diretos. */
  readonly children: ReactNode;
}
```

Comportamento:

- Raiz `div` (não `section`: o `<main>` já é o marco, e `section` sem nome acessível não acrescenta nada) com
  `w-full max-w-{width}`, alinhada à esquerda; `focus` ganha `mx-auto` e `padding-block: var(--space-9)`.
- Ordem fixa: `back` → `header` → `toolbar` → corpo. Os vãos da §3 são do `Page`; filhos não têm margem externa.
- Corpo é `flex flex-col` com `gap: var(--admin-gap-section)`.
- Sem variante de cor, sem `className` livre na raiz. Porta de escape vira exceção registrada neste documento, não
  prop. É o que impede o padrão de erodir tela a tela.

### 5.2 `PageSection`: seção com título (opcional, recomendado)

```ts
interface PageSectionProps {
  readonly title?: string;          // vira <h2> text-subtitle bold; com title, a seção ganha aria-labelledby
  readonly actions?: ReactNode;     // à direita do título
  readonly children: ReactNode;
}
```

Aplica `--admin-gap-heading` entre título e corpo. Substitui os `h2` com `mb-3` soltos (ex.: Documentos do motorista).

### 5.3 `StandaloneFrame`: telas fora da casca

```ts
interface StandaloneFrameProps {
  /** 'split' = marca à esquerda + cartão (Login, Ativar). 'center' = coluna única centralizada (status). */
  readonly variant: 'split' | 'center';
  /** Só 'split': o conteúdo do lado da marca (hoje heroTitle/heroSubtitle/heroFeatures do AuthSplitLayout). */
  readonly hero?: AuthHero;
  readonly children: ReactNode;
}
```

- Dono de `min-h-dvh flex flex-col bg-screen` e do `DemoModeBanner` (decide sozinho pelo `api.mode`, como o
  `AppShell` faz). Some a duplicação do Login e do Ativar.
- `center`: logo no topo, coluna `max-w-focus` centralizada, padding `--admin-gutter`, centralização vertical por
  `my-auto` (não `justify-center`: conteúdo alto precisa continuar rolável, o mesmo cuidado que o
  `AuthSplitLayout` já documenta).
- `split`: reaproveita o `AuthSplitLayout` atual como corpo; a coluna do cartão troca `max-w-sm` por `max-w-focus`.

### 5.4 Ajustes em peças existentes

- **`AppShell`:** `<main>` passa a `px-(--admin-gutter) pt-(--admin-gutter) pb-(--admin-page-end)` (ou um
  `@utility` equivalente); a barra superior usa o mesmo `--admin-gutter`; a sidebar usa
  `w-(--layout-desktop-sidebar-width)`.

  > ⚠️ **Parênteses, não colchetes.** No Tailwind v4 (4.3.5, o desta instalação) `px-[--admin-gutter]` gera
  > `padding-inline:--admin-gutter` — CSS **inválido**, que o navegador ignora em silêncio. `typecheck` e
  > `build` passam limpos; a tela sai sem padding nenhum. Para referenciar uma custom property use
  > `px-(--var)`. A primeira versão desta spec trazia a forma errada; a Lyra pegou medindo no navegador
  > (03/12/2026), não lendo o CSS.
- **`PageHeader`:** ganha `badge?: ReactNode` (ao lado do título, para `StatusPill`), o que permite aos dois
  detalhes usarem o cabeçalho padrão em vez de cabeçalho próprio. O `className` deixa de ser usado para margem.
  **Anatomia revisada (03/12/2026, decisão do dono):** o selo do ícone sai da linha do título e passa a ficar
  **acima** dele, na mesma borda esquerda — não mais ao lado. Isso resolve o recuo que o `h1` tinha quando o
  selo entrava na mesma linha (icone + gap empurravam o título para a direita, e o `h1` deixava de alinhar com
  a primeira coluna do conteúdo abaixo). Consequências:
  - `h1.x` passa a ser **igual ao x do container de conteúdo** (`Page`) em toda largura — não só quando o selo
    estava escondido.
  - O selo **deixa de desaparecer no mobile** (`hidden … sm:flex`): como não compartilha linha com o título,
    não compete por espaço horizontal nele, e desktop/mobile passam a ter a mesma anatomia.
  - O vão selo → título usa o mesmo papel do vão "título de seção → corpo" (§3): `--admin-gap-heading` (12 px),
    não um valor solto — é a mesma relação (rótulo curto introduzindo o que vem a seguir).
- **CSS Modules em página:** proibidos. O `DriverApplicationDetailPage.module.css` é migrado para Tailwind e apagado.
  Módulos em **componentes** (`StatusPill`, `RequestState`, `CopyButton`, `DemoModeBanner`) ficam: não são quadro,
  e migrá-los é dívida separada.

---

## 6. Tela por tela

| # | Tela (arquivo) | Fica em | Passa a usar | O que muda de fato |
|---|---|---|---|---|
| 1 | Login (`LoginPage.tsx`) | fora | `StandaloneFrame variant="split"` | Cartão 384 → 448. Banner demo sai da página. 2FA e cadastro do autenticador ganham 64 px |
| 2 | Ativar conta (`ActivateAccountPage.tsx`) | fora | `StandaloneFrame variant="split"` | Idem Login |
| 3 | Não encontrada (`NotFoundPage.tsx`) | fora | `StandaloneFrame variant="center"` | Mesma largura (448); padding passa a seguir o gutter |
| 4 | Sessão indisponível (`SessionUnavailable.tsx`) | fora | `StandaloneFrame variant="center"` | Mesma largura; ganha logo, como a Não encontrada |
| 5 | Verificando sessão (`App.tsx`, `RequireAuth` e rota `/`) | fora | `StandaloneFrame variant="center"` + `LoadingState` | Hoje é um bloco solto no canto; passa a ter frame e logo, e não "pisca" de layout ao entrar na Sessão indisponível |
| 6 | Sem acesso (`NoAccessPage.tsx`) | casca | `Page width="focus"` | Sai `mx-auto max-w-md py-12` à mão (448 e 48 continuam) |
| 7 | Pré-cadastro (`DriverApplicationsListPage.tsx`) | casca | `Page width="list"`, busca + filtros em `toolbar` | Teto 1280; vão ferramentas → lista 20 → 16; `mb-6` do header sai |
| 8 | Usuários (`UsersPage.tsx`) | casca | `Page width="list"`, linha de filtro em `toolbar`, "Novo usuário" em `PageHeader.actions` | Teto 1280; `mb-6`/`mb-4` saem |
| 9 | Fila de documentos (`DocumentReviewQueuePage.tsx`) | casca | `Page width="list"`, `FilterTabs` em `toolbar`; aviso de prazo vira seção | Teto 1280; `mb-6`/`mb-4` saem |
| 10 | Detalhe da candidatura (`DriverApplicationDetailPage.tsx`) | casca | `Page width="detail"`, `back`, `PageHeader` com `badge` (status) e `description` (recebida em… · origem) | CSS Module apagado; aviso de conflito vira seção; teto 1152 |
| 11 | Documentos do motorista (`DocumentReviewDriverPage.tsx`) | casca | `Page width="detail"`, `back`, `PageHeader` com `badge` (pílulas), `description` (e-mail), `actions` (Suspender) | Cabeçalho próprio vira o padrão; grade principal + lateral (320 `lg` / 360 `xl`) fica como está, dentro do corpo; `h2` vira `PageSection` |
| 12 | E-mail (`EmailSettingsPage.tsx`) | casca | `Page width="form"` | Mesma largura (768); deixa de ser centralizada |
| 13 | Segurança (`SecuritySettingsPage.tsx`) | casca | `Page width="form"` | 672 → 768; deixa de ser centralizada |

O `Suspense fallback` das rotas preguiçosas continua um `LoadingState` dentro do `<main>`. Ele já herda o gutter e não
precisa de `Page`.

---

## 7. Plano em fases

| Fase | O quê | Quem | Depende de |
|---|---|---|---|
| L0 | Grupo `layoutDesktop` no JSON (1.4.0) + 4 linhas no gerador + aliases `--admin-*` e `--container-*` no `global.css` | Lyra | esta spec aprovada |
| L1 | `Page`, `PageSection`, `StandaloneFrame`; `PageHeader.badge`; `AppShell` lendo os aliases | Lyra | L0 |
| L2 | Migrar as 6 telas da casca que são lista/form/focus (6, 7, 8, 9, 12, 13) | Lyra | L1 |
| L3 | Migrar os 2 detalhes (10, 11), apagar o CSS Module | Lyra | L1 (pode correr junto com L2) |
| L4 | Migrar as 5 fora da casca (1 a 5) | Lyra | L1 |
| L5 | Medição: nos 4 tamanhos-alvo + 1920, conferir com `getBoundingClientRect` que (a) o x do `h1` é igual nas 8 telas da casca, (b) a largura do container bate com a tabela da §2, (c) os vãos batem com a §3; captura de cada tela para o dono | Íris | L2 a L4 |

Aceite do padrão inteiro: `grep` sem resultado para `mx-auto max-w-`, `className="mb-` em `PageHeader` e
`.module.css` em `src/pages`; o x do `h1` idêntico (±0 px) em todas as telas da casca na mesma janela.

---

## 8. Riscos e dívidas conscientes

- **Mudança visível em tela que o dono já viu:** Login (cartão mais largo), E-mail e Segurança (deixam de ser
  centralizadas). Precisa de captura antes/depois para o dono, não só teste verde.
- **Ritmo depende de disciplina:** o `Page` não tem como impedir um `mb-*` dentro de um filho. A trava é o `grep` do
  aceite (§7). Se escorregar duas vezes, vira sonda automática no `tools/qualidade-tela`.
- **`--container-*` no `@theme`** registra utilitários `max-w-focus` etc. Conferir que não colidem com nomes padrão
  do Tailwind (`max-w-md`, `max-w-3xl` continuam existindo; os novos nomes não coincidem com nenhum).
- **Dívida:** CSS Modules em componentes (4 arquivos) continuam. Não afetam o quadro; migração fica para quando um
  desses componentes for tocado por outro motivo.
- **Fora daqui:** a barra superior repete o título da tela que o `PageHeader` já mostra (`h1`). Não é layout, mas é
  o tipo de redundância que pesa no "premium". Fica registrado, não decidido.

## 9. Pendências do dono

- **P1:** E-mail e Segurança alinhadas à esquerda (recomendado, borda estável entre telas) ou centralizadas, como hoje.
- **P2:** cartão do login 448 (recomendado, folga para QR e códigos de recuperação) ou manter 384.
