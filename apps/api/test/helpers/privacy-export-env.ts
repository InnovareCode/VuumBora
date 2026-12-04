/** Importar ANTES de `setup.ts`: sem isto, `loadPrivacyExportConfig()` fica `null` e a rota de exportação
 * responde sempre 503 `unavailable` (fail-closed por desenho — `lib/privacy-export-config.ts`). */
process.env['PRIVACY_EXPORT_BASE_URL'] = 'https://api.teste.vuumbora.dev';
// Teto alto: a rota pública tem limite PRÓPRIO (padrão 10/min) e um arquivo de teste faz várias chamadas
// do mesmo IP (127.0.0.1) numa única janela. O teste do próprio limite (se um dia existir) fixa um valor
// baixo antes de importar isto, mesmo padrão de `ip-limit-env.ts`.
process.env['PRIVACY_EXPORT_ROUTE_RATE_LIMIT_MAX'] = '1000';
