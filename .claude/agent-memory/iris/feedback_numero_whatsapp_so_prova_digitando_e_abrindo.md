---
name: feedback-numero-whatsapp-so-prova-digitando-e-abrindo
description: número de telefone/WhatsApp em comentário de código pode estar certo enquanto a constante usada está errada — só interceptar a URL real (window.open) ou contar os dígitos prova
metadata:
  type: feedback
---

Na onda 5 (M14, `apps/driver/src/support/openSupportChannel.ts`), o comentário do arquivo citava o número
certo ("(84) 3113-2584") mas a constante `WHATSAPP_DIGITS` tinha um dígito a mais (`5584931132584` em vez de
`558431132584`) — um "9" inserido depois do DDD, transformando um número fixo de 8 dígitos num "celular" de
9. Ler só o comentário, ou só olhar a tela (o texto exibido também está certo, "(84) 3113-2584" nunca aparece
errado na UI — só o `wa.me/...` por trás), não pega esse bug.

**Como pegar:** (1) contar os dígitos da constante à mão e comparar com o número oficial documentado (aqui,
`docs/direcao-apresentar-a-marca.md`); (2) melhor ainda, interceptar `window.open` antes do clique
(`page.evaluate(() => { window.open = (url) => { window.__capturedOpen = url; }; })`) e ler a URL de verdade
que o botão tentaria abrir — prova sem depender de o WhatsApp real existir na máquina de teste.

**Por que importa:** é exatamente o tipo de erro que passa por uma QA que só lê código ou só confere a tela
— precisa "digitar" a conta de dígitos ou abrir de verdade. Comparar sempre com a fonte oficial do número
(aqui, dois apps e o site deveriam usar a MESMA constante — divergência entre apps é sinal de cópia manual
malfeita, não de decisão).

Ver [[project-portao-onda5-contas-e-historico-qa]].
