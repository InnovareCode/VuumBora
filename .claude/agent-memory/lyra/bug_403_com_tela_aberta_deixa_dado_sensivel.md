---
name: bug_403_com_tela_aberta_deixa_dado_sensivel
description: Recarga "que não pisca" mantinha o dado em QUALQUER erro, e filhos (visualizador, diálogos) engoliam o 403 localmente — papel retirado deixava nome/CPF/CNH na tela até o F5. Reprovação da Íris na D7, 27/11/2026.
metadata:
  type: project
---

**Causa raiz (duas metades):**
1. `useAdminDriverDetail` em modo `refresh` fazia `prev.data ? manter : limpar` para todo erro — certo para
   rede/5xx, errado para `403 forbidden`.
2. `DocumentViewer` e os diálogos tratavam o 403 como erro LOCAL (mensagem no cartão/diálogo); a página nunca
   soube que o acesso caiu.

**Correção:** `failedDriverDetailState` (pura, exportada): 403 → `data: null` + o mesmo `ErrorState` de
permissão, sem "Tentar de novo"; rede mantém. `revokeAccess()` no hook (bumpa o `requestId` para descartar
recarga em voo) e `onForbidden` descendo para cartão → visualizador e para os três diálogos (o catálogo de
motivos também). A página fecha o diálogo (ele cita o nome) e foca o erro. Avisos de decisão não citam o nome.

**Como não cair de novo:** em tela com dado sensível, todo filho que chama a API precisa de um caminho de
volta para "perdi o acesso". Teste: [[feedback_teste_render_mini_dom_admin]] — renderiza a página e confere que
o TEXTO do contêiner não tem nome/CPF depois do 403 de cada chamada. O roteiro da Íris tinha F-c/F-d escritos
sobre o comportamento antigo (mensagem dentro do cartão, F-d no mesmo cartão): adaptá-los foi necessário.
