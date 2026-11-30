---
name: feedback_tela_mesma_rota_params_key
description: Expo Router — `router.replace` para a MESMA rota com outro parâmetro (ex.: "Enviar próximo documento" de /cadastro/documento?tipo=cnh para ?tipo=crlv) NÃO remonta a tela; o estado local (arquivo escolhido, fase "enviado") vaza para o próximo item. Montar a tela interna com `key` pelo parâmetro.
metadata:
  type: feedback
---

**Regra:** tela que é "a mesma rota para itens diferentes" (`?tipo=`, `?id=`) e tem estado local que pertence ao item
(formulário, arquivo, progresso, "concluído") separa em `export default` (lê o parâmetro) + componente interno com
`key={parametro}`. Assim a troca de item recomeça o estado do zero.

**Why:** no Expo Router (web e nativo) a navegação para a mesma tela só troca os parâmetros; `useState` sobrevive. Na D6
(27/11/2026) o "Enviar próximo documento" levaria o aviso "Documento enviado" e o arquivo do anterior para o próximo.
Feito preventivamente em `apps/driver/app/(app)/cadastro/documento.tsx` (`DocumentUploadView key={tipo}`), provado pelo
roteiro de clique (cnh → crlv → antecedentes → inss → foto, cada um começa sem arquivo).

**How to apply:** ao escrever `router.replace({ pathname: <a mesma tela>, params })`, conferir se há estado local por item.
Relacionado: [[project_d6_cadastro_motorista_m02_m03_m04]].
