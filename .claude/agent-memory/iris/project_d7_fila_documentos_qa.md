---
name: project-d7-fila-documentos-qa
description: QA da fatia D7 (fila de documentos do motorista no admin) — dcc30bb REPROVADO (403 com detalhe aberto mantinha CPF); 5ebe919 APROVADO com ressalvas (mutante da corrida de recarga vive nos 76 testes; desvio de relógio 3-5 min encurta o link sem Date exposto; CSP do nginx ainda bloqueia bucket)
metadata:
  type: project
---

**Revalidação em 5ebe919 (27/11/2026): APROVADO com ressalvas.** 403 por SEIS portas (ver documento,
aprovar, recarga, recusar, suspender, catálogo) tira o cadastro, fecha diálogo e foca o erro; 500 na
recarga mantém o dado (regra de rede intacta); recarga em voo que volta 200 depois do 403 é descartada.
Diálogos com pé fixo: Confirmar visível sem rolar a 390x568, 390x844 e 1280 nos 3 motores. Os 76 testes
novos matam o mutante "pré-carrega no mount" (4 falhas) e o "403 mantém dado" (2), mas NÃO o
"revokeAccess sem descartar a recarga em voo" (76/76) — só o meu F-l pega. Validade do link: com
`Access-Control-Expose-Headers: Date` é exata; sem ele, relógio +4,5 min dá ~30 s de link e +2 min
~180 s (fecha cedo, nunca tarde; >5 min ou atrasado vale 300 s). Vega precisa expor Date na D5.

Veredito em dcc30bb: **REPROVADO** por um item da ficha. Todo o resto passou, medido.

**O defeito:** "403 com a tela aberta não mostra dado" vale para a FILA (troca de aba, "Carregar mais",
F5), mas NÃO para o DETALHE do motorista. Com o detalhe aberto, um 403 em `view-url`, em aprovar ou na
recarga depois de uma decisão deixa nome, e-mail, CPF, endereço, CNH e veículo na tela. Na recarga a tela
mostra até "Seu usuário não tem permissão para ver isto" AO LADO dos dados, e o cartão fica velho ("Em
análise" + Aprovar/Recusar de documento já aprovado). Causa: `useAdminDriverDetail` em modo `refresh`
mantém `prev.data` para QUALQUER erro (desenho pensado para rede caída); o `DocumentViewer` e os diálogos
não avisam a página. O 401 faz certo (vai para /login, dado some).
**Why:** a Lyra testou só "sem imagem" no 403 do visualizador; o dado já carregado ficou fora do roteiro.
**How to apply:** ao revalidar, rodar o cenário F de `scratchpad/pw/iris-d7-http.mjs` (F-c, F-d, F-e).

**Provado e que vale como linha de base para o M3:**
- Fronteira: 0 view-url em fila + detalhe + hover + foco + 40 Tabs; 1 POST por clique que ABRE (mouse,
  Space); Enter/clique que fecha = 0; duplo clique em voo = 1; reabrir = URL nova; sair com pedido em voo e
  voltar = nada reaparece. Contado no SERVIDOR (fake API real, não page.route) e no navegador.
- Mutante "pré-carrega no mount" passa nos 54 testes do admin e no typecheck: só os roteiros manuais
  pegam. Lacuna de teste automatizado da fronteira.
- Teto de 300 s provado com `page.clock`; vencer não pede URL nova.

**Achados para a integração (não bloqueiam a D7, que é sobre o mock):**
- `apps/admin/nginx.conf` tem `img-src 'self' data:` — com a CSP de produção replicada, a imagem do bucket
  é BLOQUEADA, o visualizador mostra "Não foi possível exibir" e cada "Pedir novo link" queima uma
  visualização auditada. Precisa do host do bucket no img-src quando o D2 for contratado.
- Relógio do computador do revisor >5 min ADIANTADO: o link "vence" na hora, toda vez, e cada clique
  registra visualização. A tela usa `Date.parse(expiresAt)` contra o relógio local.
- Dívidas da Lyra conferidas: diálogo de recusa a 390 rola por dentro (conteúdo 867 px em caixa de
  812 px; alcançável por roda e Tab nos 3 motores). O X do Dialog mede **40×40, não 32** (escala de
  espaçamento própria do admin: h-8 = 40 px).

Ver [[feedback-harness-d7]] e [[feedback-focus-trap-testar-os-dois-sentidos]].
