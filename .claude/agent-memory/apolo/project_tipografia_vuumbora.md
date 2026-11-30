---
name: project-tipografia-vuumbora
description: VuumBora typography — Plus Jakarta Sans in apps and admin (owner, confirmed again 22/11 closing PP-1), Poppins only on the site; Poppins lacks tnum
metadata:
  type: project
---
Apps e painel: **Plus Jakarta Sans**. Confirmada pelo dono em 18/11/2026 (`docs/decisoes-do-dono.md:273`) e de novo em
22/11/2026, quando ele fechou a PP-1 ("no app diferente do site", `docs/decisoes-do-dono.md:1009-1010`). Está implementada
(4 TTF estáticos via @expo-google-fonts, `typography.family` por peso). Site: **Poppins** (dono, 19/11).

**Why:** a PP-1 nasceu porque o Atlas e o `docs/plano-mestre.md` §4.3 tinham escrito "Poppins" para os apps. O critério que
decidiu é `tnum` real (preço, ETA e placa não podem dançar): a Poppins não tem (medido no site,
`docs/especificacao-formulario-e-secoes.md:57-59`).

**How to apply:**
- Fichas e briefings falam por papel (`textStyle(peso, papel)`), nunca por família; todo número que muda leva `tabularNums`.
- Se alguém voltar a escrever "Poppins nos apps", é erro de documento: a decisão está fechada.
- App em Expo/RN: TTF estático por peso, nunca o variável. Montserrat Alternates reprovada para o app (placa).
- Ver também [[project-paleta-vuumbora]] e [[padrao-premium-telas]].
