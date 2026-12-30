/**
 * Status para "um serviço externo falhou" (SMTP, Mapbox, gateway de pagamento).
 *
 * É 503, não 502: o proxy da hospedagem trata 502 (e 504) como "a API caiu" e troca a resposta por uma página dele, sem o
 * nosso corpo e sem CORS. No navegador isso vira erro de rede, e o painel dizia "Não foi possível conectar à API" no lugar
 * do motivo real (30/12/2026: o servidor de e-mail recusava com 554 e ninguém via). O 503 passa intacto; quem distingue o
 * caso é o `code` do corpo. `test/upstream-failure-status.test.ts` impede 502/504 de voltar às rotas.
 */
export const UPSTREAM_FAILURE_STATUS = 503;
