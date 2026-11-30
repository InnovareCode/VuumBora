---
name: project-plano-mestre
description: Plano mestre de execução (22/11/2026) — marcos M2-M10 sobre S1-S9, bloco iOS M8i, pipeline P0-P7 com commit candidato em branch+PR antes do QA, zonas de arquivo, F01-F10
metadata:
  type: project
---
Escrito em docs/plano-mestre.md a pedido do dono (diretriz de qualidade de 22/11: organizado, premium, layout tela a tela).

Escolhas que tomei e o porquê:
- Marcos: M1 fechado (6a3ff24); M2 = publicação fechada do S1 (fecha com Android real); M3..M10 = S2..S9. **M8i = bloco iOS concentrado**, porque o dono decidiu contas Apple só no fim → o teste de campo do S4 vira só Android e a parte iPhone migra para o M8i; beta Android-first proposto como DN-08.
- Pipeline: o pedido do dono era "ficha → implementação → QA → segurança → commit", mas a cópia limpa da Íris precisa de SHA. Resolvi com **commit candidato em branch `fatia/<id>` + PR (CI já roda em pull_request)** e integração na main só depois dos portões. Muda a prática anterior de commit direto na main.
- Órion obrigatória para fatias que tocam identidade/dados/dinheiro/admin/infra; fatias só visuais vão num lote por marco.
- Decisões ganharam códigos novos DN-01..DN-09 (textos legais, audience, hash IP, unicidade/29-02, risco residual da 3c, tolerância do refresh, identificadores de loja, beta Android, limites por IP).
- Achados que o Atlas não tinha no PROGRESSO: aprovar/recusar candidatura já existe (da9db50) sem veredito próprio da Íris; não há vínculo candidatura ↔ conta de motorista; máquina de estados ainda mata corrida no cancelamento do motorista.

**Why:** dono quer processo robusto e visível; sem prazo (D-02 aberta), então nada com data.
**How to apply:** ao planejar próximas fatias, partir da seção 7 (F01-F10) e do calendário da seção 6; se docs/padrao-premium-telas.md já existir, ele manda nos critérios visuais e o portão 4.3 do plano é só o piso. Relatório da Órion com achado aberto: citar só a existência, nunca o conteúdo (repo público).
