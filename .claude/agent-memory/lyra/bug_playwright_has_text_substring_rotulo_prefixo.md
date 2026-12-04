---
name: bug_playwright_has_text_substring_rotulo_prefixo
description: 'locator com has-text/text= casa por SUBSTRING — rótulo "Desbloquear X" contém "bloquear X" e quebra o seletor do botão "Bloquear X". Usar getByRole com exact:true.'
metadata:
  type: feedback
---

Achado medindo o A-BLOQ (admin, `TripDetailPage`, 04/12/2026): `page.locator('button:has-text("Bloquear
passageiro")')` resolveu para DOIS elementos — o botão "Bloquear passageiro" E o botão "Desbloquear
passageiro", porque "Desbloquear passageiro" CONTÉM a substring "bloquear passageiro" (prefixo "Des" não
impede o match). `has-text`/`text=` do Playwright casam por substring por padrão; qualquer par de
rótulos onde um é prefixo/sufixo textual do outro (ativar/desativar, bloquear/desbloquear,
suspender/reativar) tem esse risco.

**Correção:** `page.getByRole('button', { name: 'Bloquear passageiro', exact: true })` — `exact: true`
compara o texto acessível INTEIRO, não substring. Vale como hábito permanente ao escrever QUALQUER
seletor por texto neste projeto quando os dois rótulos do par partilham uma raiz comum, não só quando o
erro já apareceu (o "strict mode violation" do Playwright pelo menos AVISA — pior seria um seletor que
resolve para 1 elemento errado sem erro nenhum, ex. `first()` encadeado sem perceber).
