---
name: project-portao-onda2-telas-casa-qa
description: QA do portão da onda 2 do padrão premium (P03 início, P04 origem/destino, M05 painel do motorista, perfil provisório) — APROVADO com ressalvas, 22/11/2026
metadata:
  type: project
---

Candidata: `main` (`b046474`) + `fatia/f09-onda2-passageiro` (`1cf7bf3`) + `fatia/f09-onda2-motorista`
(`07ed974`), merge octopus sem conflito (arquivos disjuntos). Veredito completo em
`docs/veredito-iris-portao-onda2.md`.

**Achados de triagem (pedido do Atlas sobre as sondas do Vulcano):**
- `ultrapassaViewport:2` em P03 = **falso positivo**. `<Image resizeMode="cover" style={absoluteFill}>` do RN
  Web sem `width`/`height` CSS mede o tamanho INTRÍNSECO do arquivo (`mapa-escuro-natal.jpg` = 1170×1560 de
  verdade) em vez do container, mas fica 100% contido por um ancestral `overflow:hidden` do tamanho certo — sem
  nenhum vazamento visual. Confirmado com um script à parte que lista o ancestral clipante e o rect dele.
  Mesma causa existe em `DriverMapPreview` (M05 online, não testado ao vivo). **G-09 da sonda oficial
  (`lib/probes/geometria.mjs`) não considera `overflow:hidden` de ancestral** — registrar isso como limitação
  conhecida da ferramenta antes de reabrir essa investigação de novo.
- `textoTruncado:3` em P04 = **defeito real**. `packages/ui/src/ListRow.tsx:69` tem `numberOfLines={1}` fixo no
  `value` — a ficha P04 §5 pede 2 linhas pro endereço. Afeta todo `PlaceRow` (Casa/Trabalho/recentes/resultados).

**Provado ao vivo (não só por leitura de código), reaproveitando `dev-server.mjs`/`auth-bootstrap.mjs` da
própria ferramenta `tools/qualidade-tela` com login mock via `window.__vuumboraIdentity`:**
- Preço igual Home→recibo: escolhi destino real na P04, a Home mostrou "VuumBora R$ 18,90", `/confirmacao`
  mostrou o mesmo valor. `useRideRequestStore.ts`/`confirmacao.tsx` não tocados por esta onda (confirmado por
  `git diff`), então a lógica da F08b segue intacta — só a casca da P03/P04 mudou.
- Logout do motorista pelo perfil: Cancelar mantém sessão, Esc fecha sem deslogar, Sair desloga e cai em
  `/entrar`, voltar manualmente pra `/` sem sessão é barrado pela guarda. Foco inicial cai em "Cancelar" (nunca
  no destrutivo); 6 Tabs alternam só entre os 2 botões (testei só pra frente, não Shift+Tab).

**Nota por tela (antes da auditoria 18/11 → esta rodada):** P03 7→9, P04 7,5→8, M05 4→9 (a pior virou quase a
melhor), M-perfil novo→8. Lacunas fechadas nesta onda: menu ☰ (D-06), banner de indicação removido (D-07),
mapa sangrando no pé (P03), motorista começa offline (metade do PP-5), avatar com iniciais (D-27), 4 abas (não
5), grade 2×2 sem truncar `R$ 247,90` em 430, "Sair da conta" saiu do painel pro perfil.

**Pendências que NÃO são regressão desta onda (pré-existentes, confirmado por `git show` do commit base):**
- Atalhos Casa/Trabalho/Favoritos na P03 sem `onPress` (G-19) — já era assim antes da onda 2.
- "Taxa de aceitação" não virou "Tempo online" (D-17) — lacuna já disclosed na própria ficha M05.
- `registrationApproved` continua hardcoded `true` — estado "sem aprovação" não é alcançável na UI sem editar
  código (o componente que o renderiza já está pronto, só não tem como ser acionado).

Ver [[feedback-cp-r-quebra-symlink-workspace]] (armadilha de ambiente desta rodada) e
[[feedback-focus-trap-testar-os-dois-sentidos]] (ficou devendo o Shift+Tab aqui).

**ATUALIZAÇÃO (ressalvas, `ea1ad77`, 23/11/2026): as 5 ficaram fechadas, APROVADO.** P04 valueLines=2
confirmado em lugar salvo E resultado de busca (mesmo `PlaceRow`/`ListRow`); P03 Casa/Trabalho cotam sem
navegar, Favoritos abre a P04, zero toque morto; M05b mostra o estado "sem aprovação" certo E o parâmetro
`devAprovado` some de verdade num build de produção real (`registrationApproved` hardcoded `true` no bundle
minificado — ver [[feedback-producao-devdev-eliminado-no-bundle]]); regressão preço Home→recibo provada de
novo com o fluxo novo (quick access); Shift+Tab no `ConfirmDialog` do perfil preso nos dois sentidos. Achei 2
falsos positivos no meu PRÓPRIO roteiro antes de reportar (seletor de line-clamp pegando ancestral errado,
expectativa mal escrita num teste de foco) — ver [[feedback-numberoflines-webkit-line-clamp-no-leaf]].
Veredito completo em `docs/veredito-iris-portao-onda2.md`, seção "Ressalvas ea1ad77".
