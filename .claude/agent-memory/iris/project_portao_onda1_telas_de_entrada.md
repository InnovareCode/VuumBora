---
name: project-portao-onda1-telas-de-entrada
description: Portão da onda 1 (telas de entrada, P01/P02a-e/M01/M02) — APROVADO em 22/11/2026, merge de f09-onda1-passageiro+motorista sobre main; os dois achados que o Atlas pediu para investigar, com causa raiz
metadata:
  type: project
---

Candidata: `main` (`4ae190b`) + `fatia/f09-onda1-passageiro` (`47ef082`) + `fatia/f09-onda1-motorista` (`2ba6e2c`).
Merge limpo, sem conflito; nenhuma das duas fatias toca `packages/` nem `apps/admin/`. Veredito completo:
`docs/veredito-iris-portao-onda1.md`.

**Resultado: todas as 5 telas tocadas (P01, P02a, P02b, M01, M02) subiram de nota e ficaram ≥7**, sem nenhuma
regressão encontrada. Ganhos reais: `AuthHeader` do passageiro ganhou `showLogo` (fecha a lacuna "tirar logo de
P02b/c/d/e" da ficha P02, e de brinde resolve um G-11 que já estava quebrado em P02c/código e P02e/redefinir-senha
antes da onda 1 — CTA que não cabia em 320×568 passou a caber só por sobrar mais altura sem o logo). `AuthHeader` do
motorista ganhou `logoVariant` (fecha o pendente da onda 0: "ficha pede selo, código usa lockup" em M02) e
`titleAlign`. M02 estreou o `FooterActions` (C-04) de verdade, fechando G-11 nas 4 larguras (antes só cabia depois de
rolar o formulário inteiro). `glow` entrou em quase todas as telas de auth (fecha "sem brilho de topo", lacuna 1 de
várias fichas).

**Os dois achados que o Atlas pediu para investigar:**

1. **Contraste do ícone "i" do `RegistrationNotice`/M02 (1,92:1).** Medido pela sonda real (não só lendo código): é o
   glifo "i" em si, um `<Text>` literal (`InlineAlert.tsx:75`, `glyphStyle(bold,'body')` = 16px/700 — não qualifica
   como "texto grande", que precisaria de 24px ou negrito+≥18,66px), cor `role.info` contra o fundo composto do
   aviso. Por ser TEXTO (não ícone vetorial/borda), o limiar que vale é 4,5:1 (não 3:1). É informativo, não
   decorativo (reforça o tom por cor+forma, não está `aria-hidden`). Confirmado pré-existente: mesma razão, mesmo
   seletor, em `main` puro antes da onda 1 — raiz é o token `role.info`, fora da fronteira desta fatia (a Lyra já
   tinha apontado isso no handoff dela).
2. **`FooterActions` do M02 com "teclado aberto" em 320×568.** RN Web não tem o comportamento nativo
   (`automaticallyAdjustKeyboardInsets`/`adjustResize`) que o próprio `AppShell.tsx` já comenta como dependência
   nativa — simular encolhendo a viewport depois de focar um campo é só uma aproximação (o campo focado fica coberto
   pelo rodapé fixo nessa simulação), mas não prova bug real em aparelho, porque a correção nem existe no código que
   a Web roda. Só aparelho/emulador resolve de verdade — registrar isso sempre que alguém pedir essa checagem via
   ferramenta web.

**Pendências que sobram (pré-existentes, não desta fatia):** G-11 do P02b continua quebrado em 320/360/390×* (só
cabe sem rolar em 430×932 — ficha já pede `FooterActions`, não entrou nesta rodada); caixas do `LegalConsentFields`
fora do conjunto de tokens (checkbox nativo).

Ver também [[feedback-ferramenta-qualidade-tela-export-quebrado]] (a ferramenta está mesmo consertada),
[[feedback-geometria-scroll-vs-overflow]], [[project-portao-onda0-brandlogo-regressao]].
