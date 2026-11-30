---
name: bug_authheader_back_button_empurra_logo_320x568
description: AuthHeader (apps/passenger e apps/driver, cópias idênticas) reservava 52px de altura em FLUXO para o botão "voltar" — em 320x568, nas telas que usam onBack (login, cadastro, código, etc.), isso sozinho fazia o CTA terminar em y=599 (31px fora da tela). Corrigido 22/11/2026 (correção da onda 0, F09).
metadata:
  type: feedback
---

**Contexto:** no portão de qualidade da onda 0 (F09), a Íris reprovou por causa do `BrandLogo`
(ver [[project_f09_onda0_premium_componentes]]) com uma altura errada empurrando o CTA pra fora da
tela em P02a (login) e M01 (entrar, motorista). O Atlas corrigiu o `BrandLogo` (altura explícita via
`View` com `aspectRatio`, não mais `Image` sozinho). Fui chamada para achar o que ainda sobrava.

**Achado (medido, não deduzido):** montei um `git worktree` da `main` (antes da onda 0) com
`node_modules` por junção, subi `expo start --web` nos dois lados (candidata e baseline) e comparei
`getBoundingClientRect()` do mesmo jeito nos dois. Resultado: **depois do fix do `BrandLogo`, candidata
e baseline batem PIXEL A PIXEL** em P02a e M01 — ou seja, a regressão da onda 0 já estava 100%
resolvida. M01 (motorista) já cabia nos dois lados (y=547). **P02a (passageiro) excedia em AMBOS os
lados (y=599)** — não é regressão da onda 0, é um bug PRÉ-EXISTENTE em `main`, nunca pego antes porque
ninguém tinha medido 320×568 pixel a pixel nesta tela.

**Causa raiz do excedente em P02a:** `AuthHeader` (duas cópias idênticas, uma por app — documentado no
próprio arquivo que não importam uma da outra) renderiza o botão "voltar" como filho de FLUXO, antes da
logo: `{onBack ? <BackButton/> : null}`. Isso reserva 44px (altura do alvo de toque) + 8px (gap do
`root`) = **52px** só pra esse botão, empurrando logo/título/subtítulo pra baixo. M01 não usa `onBack`
(é a tela-âncora do motorista), então nunca pagou esse custo — só os fluxos com seta de voltar (login,
cadastro, código, esqueci senha, redefinir senha, reaceite de termos) pagavam.

**Correção:** tirar o botão do fluxo (`position:'absolute', top:0, left:-spacing['2']`) em vez de
empilhá-lo acima da logo — mesmo truque que o `ScreenHeader` genérico já usa (botão de voltar ao LADO
do conteúdo, não acima). Preservei a mesma posição horizontal final (`left: -spacing['2']`, igual ao
antigo `marginLeft`). Como a logo fica centralizada (x=80 em 320pt) e o botão fica à esquerda (x=8-52),
não colidem nem visualmente nem logicamente — confirmado por screenshot. `root` ganhou
`position:'relative'` pra ancorar o absoluto.

**Resultado medido:** P02a: y=599 → y=547 (cabe, com folga de 21px). Efeito colateral bom: P02b
(cadastro) também ganhou os mesmos 52px — não elimina o scroll dela (formulário é mesmo longo, sempre
precisou rolar), mas reduz a rolagem necessária. M01 (sem `onBack`) ficou **bit a bit idêntico** ao que
já era — zero regressão.

**Armadilha que custou uma rodada inteira:** medi a candidata com `CI=1 npx expo start --web` depois de
editar o arquivo e os números não mudaram — o Metro em modo CI **não observa arquivos**, serve o bundle
congelado da 1ª requisição (já registrado em [[feedback_provar_expo_web_armadilhas_b1]], reconfirmado
aqui). Tive que `taskkill` o processo e subir de novo SEM `CI=1` (`--offline` no lugar, pra não
precisar de rede) pra ver a mudança refletida.

**Lição maior:** quando o relato de regressão diz "antes cabia, agora não", não assuma — meça os DOIS
lados (`git worktree` + `node_modules` por junção, como em
[[feedback_medir_site_sem_browser_tool]]). Pode ser regressão real (era o caso do `BrandLogo`) ou pode
ser bug antigo que só ficou visível porque a régua de medição ficou mais rigorosa (era o caso deste
`AuthHeader`). As duas coisas pedem correção, mas a segunda não deveria ser descrita como "a onda 0
quebrou" — isso muda quem é responsável e onde a causa mora.
