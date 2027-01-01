# Versões

Pedido do dono em 31/12/2026: cada produto tem a sua versão, o seu histórico e o número visível no rodapé.

| Produto | Número (fonte única) | Histórico | Onde aparece |
|---|---|---|---|
| Site | `apps/site/package.json` | `apps/site/CHANGELOG.md` | rodapé da página |
| Painel | `apps/admin/package.json` | `apps/admin/CHANGELOG.md` | entrada, menu lateral, menu do celular |
| Passageiro | `apps/passenger/package.json` | `apps/passenger/CHANGELOG.md` | boas-vindas, entrada, menu, perfil, Sobre |
| Motorista | `apps/driver/package.json` | `apps/driver/CHANGELOG.md` | entrada, perfil |
| Servidor | `apps/api/package.json` | `apps/api/CHANGELOG.md` | não tem tela |

## Como numerar (`grande.novidade.correção`)

- **correção** (1.0.0 → 1.0.1): só conserta o que já existia.
- **novidade** (1.0.1 → 1.1.0): tem alguma função nova.
- **grande** (1.1.0 → 2.0.0): muda muito o produto. Os apps passam a 1.0.0 no lançamento nas lojas.

## No dia a dia

1. Mudou um produto? Escreva no `CHANGELOG.md` dele, embaixo de `## Em preparação` (no topo), em linguagem de usuário. Mudança em `packages/` entra no histórico de cada produto que ela afeta.
2. Vai entregar (APK para o dono, publicação)? `npm run versao -- motorista correcao` (ou `site`, `painel`, `passageiro`, `servidor`; `correcao`, `novidade`, `grande`). O comando troca "Em preparação" pelo número novo com a data de hoje e atualiza o `package.json` e o `package-lock.json`.
3. Entrega pelos apps instalados, sem APK: `docs/atualizacao-dos-apps.md`.
4. `npm run check:versoes` (roda no CI) reprova número diferente do histórico e código mudado sem linha no histórico.

O código de versão do Android sai do mesmo número (`0.2.0` → `200`), então nunca é editado à mão. Nunca duas entregas com o mesmo número.

O repositório é público: histórico não descreve falha de segurança aberta nem percentual de comissão.
