---
name: feedback-harness-d7-fluxo-real
description: Armadilhas do ambiente de ponta a ponta (03-04/12/2026) — .env compartilhado entre agentes mutado por outro npm test (role vira NOLOGIN no meio da passada), storage local é só memória do processo, teto de validade por tipo de documento, candidatura pública não devolve id, getByRole com sr-only no nome acessível, cuidado com import() de topo que roda main() em paralelo
metadata:
  type: feedback
---

Contexto: [[project-d7-fluxo-real-qa]].

**O MAIOR susto: sobrescrever `apps/api/.env` para apontar pro MEU Postgres descartável, e no meio da
passada o papel `vuumbora_api` virou `NOLOGIN` sozinho.** Causa: outro agente (ou um hook automático) rodou
`npm test` em `apps/api` nessa janela, o Vitest carrega o MESMO `.env` via dotenv, e a suíte oficial —
que PRECISA da credencial de DONO pra truncar tabela entre testes (ver
[[feedback-harness-f07b]]) — acabou mirando NO MEU banco descartável com a URL que eu tinha posto lá, e um
teste de segurança (`runtime-role`, provavelmente) resetou o papel. O log do Postgres (`pg.log`) mostrou
`STATEMENT`s claramente de fixtures de teste (ex. `UPDATE admin_audit_log SET action = 'adulterado'`,
`TRUNCATE admin_audit_log`) que eu nunca escrevi. **Como aplicar:** sobrescrever `.env`/`.env.local`
compartilhado é sempre um risco de COLISÃO com processos de OUTROS agentes rodando em paralelo na mesma
máquina — não só "quem usava aquele arquivo decide sobrescrever depois" (como já registrado em
[[project-admin-v0-ambiente-de-teste]]), mas **enquanto ele existe, qualquer `npm test`/`npm run build` de
outro agente pode ler e agir sobre ele**. Prova de que os dados sobreviveram: conferi `SELECT status FROM
driver_documents` antes de seguir — intactos (helper de recuperação: `ALTER ROLE vuumbora_api LOGIN
PASSWORD '...'` de novo, sem precisar remigrar).

**`DOCUMENT_STORAGE_DRIVER=local` guarda os arquivos só em MEMÓRIA do processo da API.** Reiniciar a API
(pra trocar uma variável, por exemplo) apaga todo documento já enviado — a linha no banco continua
"submitted", mas o `GET` do objeto dá 404 e qualquer decisão subsequente falha. Se precisar reiniciar a API
no meio de uma passada, reenvie os documentos depois.

**Porta de serviço interno pode colidir com processo de OUTRO agente sem aviso no boot: `document_storage_unavailable`
(`DOCUMENT_STORAGE_LOCAL_PORT: não foi possível escutar`) só aparece no LOG, a API sobe normal e some o motivo real atrás
de um 503 genérico em toda chamada de upload.** Sempre conferir `netstat` da porta ANTES de fixá-la no `.env`, e checar o
log de boot (não só o healthz) se um 503 "sem motivo aparente" aparecer.

**A resposta pública de `POST /v1/driver-applications` é só `{ok:true}`, de propósito (não vaza id).** Para
achar o id da candidatura recém-criada, logar como admin e listar por `?status=pending&q=<email>`.

**`expiresOnProblem` (back) e `ApproveDocumentDialog` (front) escondem o teto por tipo
(`max_validity_days`).** Uma data futura e bem formada ainda pode cair em `422 invalid_expires_on` se for
longe demais (CRLV: 731 dias do dia local da cidade). Usar uma data perto (tipo +6 meses) evita essa
armadilha ao testar aprovação.

**`getByRole('button', {name:'Aprovar', exact:true})` falha com `span.sr-only` dentro do botão** (acessível
inclui o texto escondido, ex. "Aprovar CNH com EAR..."). Usar `name: /^Aprovar/` (regex) em vez de
`exact:true` quando o botão tiver texto extra só pra leitor de tela.

**`import('./arquivo.mjs')` no topo de um one-liner de debug RODA o `main()` do arquivo se ele não tiver
guarda `if (import.meta.main)`.** Rodei sem querer uma 2ª instância do fluxo completo em paralelo enquanto
testava uma função isolada — inofensivo aqui (só criou um motorista extra), mas confunde o log.

**Nunca apague a pasta de capturas antes de reportar o caminho.** Apaguei `scratchpad/iris-fluxo-real` por
hábito de limpeza (boa prática no fim) ANTES de ter entregue o handoff com os caminhos das imagens — como o
storage é só memória (item acima), tive que refazer o fluxo inteiro (cadastro, upload, decisão) do zero pra
poder recapturar. Ordem certa: só limpar DEPOIS do handoff enviado, nunca durante.
