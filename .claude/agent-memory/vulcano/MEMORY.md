# Memória — Vulcano (VuumBora)

- [Monorepo Expo + npm workspaces: hoisting de expo-router quebra após edições incrementais de package.json](expo-monorepo-hoisting.md) — reinstalação limpa (rm -rf node_modules + lockfile) resolve `Cannot find module 'expo-router/internal/testing'`.
- [Upgrade de SDK Expo: o que editar à mão vs. via CLI](expo-sdk-upgrade-fluxo.md) — só a âncora `expo` muda à mão; todo o resto via `npx expo install --fix`.
- [VuumBora: arquitetura do monorepo e convenções de infra](vuumbora-projeto.md) — estrutura, guarda de fronteiras, fonte única de tokens fora dos pacotes.
- [Expo CLI não sobe diretório para achar .env num monorepo](expo-monorepo-env-raiz.md) — corrigir em metro.config.js com `@expo/env`, nunca assumir que `.env` na raiz "simplesmente funciona".
- [@rnmapbox/maps não tem suporte web de verdade](rnmapbox-maps-sem-web.md) — usar mapbox-gl direto em `.web.tsx`; peer dependency não prova suporte.
- [VuumBora: empacotamento e deploy no Easypanel (site + admin)](vuumbora-deploy-easypanel.md) — Dockerfiles com contexto na raiz; admin: ARG de build do Vite, @types/node escondido por hoisting, Rolldown ≠ esbuild, admin. vs painel. no domínio.
- [VuumBora: CI e backup do Postgres (preparados, nao ativados)](vuumbora-ci-e-backup.md) — drill precisa imitar o runner (schema_migrations); sem script test na API; sem Docker aqui.
- [nginx do site/admin: cabeçalhos, herança do add_header e HSTS em etapas](nginx-cabecalhos-heranca-e-hsts.md) — add_header só no server; home do site passa por location de regex; HSTS 300 s sem includeSubDomains.
- [S1: textos legais, bcrypt vs CPU, chave do 2FA = chave do SMTP, eas.json](vuumbora-guias-legal-bcrypt-eas.md) — nginx do site dá 200 com a home p/ arquivo faltando (conferir pelo hash); validar eas.json offline com @expo/eas-json.
- [F09: ferramenta do portão de qualidade de tela](project_qualidade_tela_f09.md) — onde mora, decisão da linha de base, e a troca de export estático para Metro ao vivo (Q9 da Íris).
- [Armadilhas de Playwright sobre expo export --platform web (e por que trocar por Metro ao vivo)](feedback_gotchas_expo_export_web.md) — captura em branco sem erro, lazy=true quebra export estático, EINVAL/DEP0190 de spawn(.cmd) no Windows.
- [Portão onda 4: sem-rede, links com router.replace, waitForFunction, concorrência](feedback_portao_semrede_links_e_concorrencia.md) — setOffline não chega ao NetInfo; testar em portas/saída próprias.
- [Plugins automáticos do Expo e permissões](expo-plugins-automaticos-e-permissoes.md) — módulo sem entrada em `plugins` ganha textos em inglês e RECORD_AUDIO/"always"; provar com introspect; `-w` não existe no contêiner da API.
- [Usar pacote npm sem tocar package.json/lock: cache do npx](feedback_deps_sem_tocar_lockfile.md) — resolve-dep.mjs genérico; armadilha de revisão de navegador do Playwright.
- [Portão de qualidade de tela estendido ao admin (Vite+React)](project_qualidade_tela_admin_vite.md) — Vite escuta "localhost" não 127.0.0.1; .env.local pode forçar modo http; sessão mock via sessionStorage+addInitScript.
- [F06: diagnóstico pré-build Android](project_f06_diagnostico_build_android.md) — override novo não aplica com lock já travado (apagar entradas do lock); projectId não entra sozinho em app.config.ts dinâmico.
- [M5 R0/H0: homologação e flags de teste](project_m5_r0_h0_homologacao_e_flags.md) — corte da Cloudflare medido (~125s), ALLOW_TEST_FARES só avisava (corrigido), banco de homologação precisa ser cluster Postgres separado, rate-limit global só alcança rota registrada depois dele.
- [F05c: adiantar tudo sem o dono](project_f05c_adiantar_sem_dono.md) — maioria já pronta de sessões passadas; os 2 furos reais eram log_error_verbosity (PGC_SUSET) e DNS de e-mail, sem ferramenta; BACKUP_PASSPHRASE obrigatória é código fora da minha zona.
