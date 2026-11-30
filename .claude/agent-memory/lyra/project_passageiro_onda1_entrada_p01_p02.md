---
name: project_passageiro_onda1_entrada_p01_p02
description: Onda 1 do padrão premium no passageiro (P01 boas-vindas, P02a-e entrar/criar conta) — o que mudou, o que ficou de fora e as notas antes/depois (22/11/2026).
metadata:
  type: project
---

Zona: `apps/passenger/app/(auth)` e `apps/passenger/src/components/auth`. Base: `main` em
`b8b41bb` (onda 0 do padrão premium já dentro, veredito [[feedback_leaf_detection_button_nao_e_div]]
não se aplica aqui — ver `docs/veredito-iris-portao-onda0.md`, reabertura `a03961e`, APROVADO).

## O que mudou

1. **P01 (`boas-vindas.tsx`):** `SecondaryButton` ("Cadastrar") ganhou `size="prominent"` —
   agora tem a mesma altura do `PrimaryButton` ("Entrar"), lacuna que o próprio veredito da
   onda 0 já apontava como pendente ("o recurso já existe, só falta adotar"). O título ganhou
   `accessibilityRole="header"` (faltava, ficha item 3 da seção 8). Removido o
   `minHeight: 480` do `content` (número fora da escala de 4pt, G-01) — ver
   [[bug_minheight_magico_redundante_apos_flexgrow_fix]] para a prova de que é redundante.
2. **P02a-e (login, cadastro, código, esqueci-senha, redefinir-senha):** `AppShell` ganhou
   `glow` (brilho de topo, L1 da ficha P02 — faltava nas 5 telas, confirmado lendo o código
   antes de editar). `AuthHeader` ganhou a prop `showLogo` (default `true`); só o login
   (P02a) mantém a logo — as outras 4 passam `showLogo={false}`, seguindo a recomendação da
   ficha ("a prancha não tem logo em 'Criar conta'", lacuna P02 item 4).

## O que NÃO mudou (fora do escopo desta onda, fica registrado)

- **D-01 (login social) continua oculto.** `SOCIAL_SIGN_IN_ENABLED = false`
  (`apps/passenger/src/config/featureFlags.ts`) não foi tocado — decisão do dono ainda em
  aberto, conforme o prompt desta missão.
- **Ordem dos campos do cadastro vs. a prancha** (prancha pede celular antes do e-mail) e o
  **estilo do ícone do campo** (caixa separada na prancha, inline no nosso `InputCore`) são
  divergências já documentadas na ficha/veredito — pertencem à onda de REDESENHO do P02b, não
  a esta entrada. Não toquei.
- **`server_busy` sem texto próprio** (F10) mora em
  `apps/passenger/src/identity/authErrors.ts`, fora da minha zona (`app/(auth)` e
  `src/components/auth` só) — pendência pra quem mexer em identity/Vega.
- **"possível legado" (2 caixas sem assinatura premium) em P02b**, achado pela sonda de
  estilo — mora em `apps/passenger/src/components/legal/LegalConsentFields.tsx`, fora da
  minha zona. Registrar para quem mexer nela.
- **P02c/d/e (código, esqueci-senha, redefinir-senha) não têm captura automática** —
  `tools/qualidade-tela/screens.config.mjs` só cobre P01/P02a/P02b. Typecheck passou e o
  mecanismo (`AuthHeader showLogo`/`AppShell glow`) é idêntico ao do cadastro (confirmado
  visualmente), mas ninguém abriu essas 3 telas no navegador nesta tarefa.
- **4px de `ultrapassaViewport` em P01/320 e P01/360** (sonda de geometria): pré-existente,
  confirmado **byte-idêntico** ao PNG de antes da minha mudança — não é regressão, não mexi.
- **Contagem de `semIndicadorDeFoco`** (anel de foco ausente em alguns elementos): pré-
  existente, já registrado no veredito da onda 0 como pendência de uma rodada dedicada de
  acessibilidade — não tentei consertar aqui (fora do recorte da ficha P01/P02 desta onda).

## Notas antes/depois (minha estimativa — não é veredito da Íris)

| Tela | Antes (veredito onda 0, `a03961e`) | Depois (minha estimativa) | Por quê |
|---|---|---|---|
| P01 boas-vindas | 7 | ~8 | Botões com altura igual, cabeçalho com papel de `header`, sem número mágico fora de token |
| P02a login | 7 | ~8 | Só faltava o brilho de topo (o próprio veredito já dizia "só falta isso") — adicionado |
| P02b cadastro | 6 | ~7 | Brilho de topo adicionado; logo removido (bate com a prancha); os gaps que restam (ordem de campo, ícone) são de redesenho, não desta onda |

**Como medi:** `node tools/qualidade-tela/cli.mjs capturar/sondas/lado-a-lado --telas
P01,P02a,P02b` com `expo start --web` ao vivo (portas 8311-8326, acima de 8300 como pedido),
abri os PNGs a olho, rodei `npm run typecheck --workspace=apps/passenger` e
`node scripts/check-boundaries.mjs` (ambos limpos). Zero sobreposição, zero texto truncado,
zero contraste reprovado, zero excesso de amarelo nas 24 combinações capturadas.
