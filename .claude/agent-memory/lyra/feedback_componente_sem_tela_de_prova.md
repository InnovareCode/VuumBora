---
name: feedback_componente_sem_tela_de_prova
description: Como provar (ou honestamente não provar) um componente novo de packages/ui quando a tarefa proíbe editar telas em apps/*/app — o catálogo visual (`(dev)/catalogo.tsx`) É uma tela e fica fora do limite.
metadata:
  type: feedback
---

**O problema:** uma fatia que restringe a edição a `packages/ui`/`packages/tokens` ("não altere telas em
`apps/*/app`") também tira o único lugar onde dá pra RENDERIZAR o componente novo num navegador de verdade —
`apps/passenger/app/(dev)/catalogo.tsx` é uma tela, está debaixo de `apps/*/app`, e editá-la pra acrescentar o
componente novo (mesmo "só pra medir, eu reverto depois") viola a restrição.

**O que fazer:** não inventar uma prova que não existe, e não ficar em silêncio sobre a lacuna.
1. Meça tudo que JÁ está numa tela existente (sem editar nada) — ajuste em componente que o catálogo já usa
   (`ScreenHeader`, `ButtonCore`, `PasswordInput`, `AppShell`, `BrandLogo`, `EmptyState`, `ErrorState` no caso do F09
   onda 0) dá pra provar com `expo start --web` + Playwright, só lendo a tela como ela já é.
2. Componente 100% novo sem nenhum consumidor (`ListRow`, `SegmentedControl`, `Toast`, `ConfirmDialog`,
   `NetworkBanner`...) fica sem superfície de render nesta fatia. Isso é PENDÊNCIA explícita no handoff, não "dei
   por pronto porque o `tsc` passou" — `quem-valida-o-que` trata tipo verde como prova fraca pra layout/interação.
3. Variação de PROP num componente que já está na tela (ex.: `ScreenHeader align="left"`, `ButtonCore size=
   "prominent"`, rótulo longo o bastante pra quebrar linha) também fica sem prova se o catálogo não usa essa
   variação e você não pode acrescentar uma linha pra testar — mesma regra do item 2.
4. `.env`/`.env.example` E arquivos gerados (`.expo/`, `dist/`) NÃO são "telas" — criar um `.env` local (gitignorado)
   só pra conseguir rodar `expo start`/`expo export` e medir é uso legítimo de ambiente de dev, não uma edição de
   código. Apague o que você criou (`.env`, `dist/`) ao terminar, pra não deixar estado não documentado.

Relacionado: [[feedback_medir_expo_web_playwright]], [[project_f09_onda0_premium_componentes]].
