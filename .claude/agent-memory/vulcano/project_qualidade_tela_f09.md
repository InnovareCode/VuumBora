---
name: project-qualidade-tela-f09
description: Ferramenta do portão de qualidade de tela (F09 onda 0a) — onde mora, decisão de linha de base, e o contrato de build que mudou no meio da tarefa
metadata:
  type: project
---

`tools/qualidade-tela/` (CLI `node cli.mjs <comando>`) implementa `docs/padrao-premium-telas.md`
§14 para login/cadastro/boas-vindas dos dois apps: matriz de captura (320/360/390/430),
comparação contra linha de base (pixelmatch caseiro com `pngjs`), as 5 sondas do §14.2
(estilo/geometria/texto/contraste/foco), o G-07b (lado a lado com a prancha) e um
autoteste de controle negativo. Documentação completa: `docs/qualidade-tela.md`.

**Linha de base:** decidida como NÃO versionada no git (volume: ~260 PNGs só nas
primeiras 11 fichas, >1000 no inventário completo). Fica em
`tools/qualidade-tela/.baseline/` local por padrão, ou em `QUALIDADE_TELA_BASELINE_DIR`
(bucket/LFS/rede) — decisão de onde usar em produção ainda em aberto para o Atlas/dono.

**Contrato de build (fatia F02, 22/11/2026):** removeu o escape
`VUUMBORA_ALLOW_MOCK_IDENTITY_IN_PRODUCTION`. `VUUMBORA_BUILD_PROFILE=development`
+ `NODE_ENV` != production é a única combinação que libera identidade simulada.

**MUDANÇA DE ARQUITETURA (22/11/2026, rodada seguinte — achado Q9 da Íris, passada
8):** a ferramenta NÃO exporta mais (`expo export --dev` + servidor estático
próprio). A Íris achou que isso quebra em qualquer rota com "Requiring unknown
module NNN" ao navegar de verdade — causa raiz: o bundle `--dev` pede módulos em
`lazy=true`, protocolo que só um Metro VIVO sabe responder (servido estaticamente,
não há a quem perguntar "o que é o módulo 847"). Como `expo export` sem `--dev`
força `NODE_ENV=production` (não dá pra ter "development" sem `--dev`), e `--dev` é
exatamente o que mantém o `lazy=true` quebrado, não existe caminho de export
estático limpo sem mexer em `metro.config.js` (fora da fronteira desta ferramenta).
**Solução:** `lib/dev-server.mjs` sobe `expo start --web --port <fixa>` de verdade
por app (porta 8201 passageiro / 8202 motorista, acima de 8100 para não colidir com
outra sessão de QA), `CI=1` + `VUUMBORA_BUILD_PROFILE=development`, espera
responder, mata a árvore ao fechar. `lib/server.mjs` (o servidor estático) foi
deletado; `cli.mjs exportar` e `APPS_DIST` também saíram — `capturar`/`sondas` agora
sobem e derrubam o Metro sozinhos. Ver [[feedback-gotchas-expo-export-web]] para o
detalhe técnico e os dois problemas de `spawn` no Windows encontrados ao implementar
isso (`.cmd` sem shell dá EINVAL; array de args com `shell:true` dá o aviso
DEP0190 — resolvido passando o comando inteiro como UMA string).

**Bloqueio do `mode.ts` (histórico, já resolvido):** entre a primeira rodada desta
ferramenta e esta, outro agente (B4) terminou o resolver de identidade em
`metro.config.js` (`./mode` -> `mode.http`/`mode.mock` por troca de módulo). Não era
a causa do Q9 — mesmo com o `mode.ts` funcionando, o export estático `--dev`
continua quebrado pelo motivo acima.

**Onda 4 (27/11/2026, achados da Íris):** `lib/abrir-tela.mjs` passou a ser a ÚNICA forma
de abrir tela×estado×tamanho (captura, sondas e a reabertura da sonda de links usam a mesma);
`lib/sem-rede.mjs` faz o corte de rede chegar ao NetInfo web; `lado-a-lado`/`tudo` pulam tela
sem prancha com aviso (`temPrancha` em side-by-side.mjs) e juntam erros em vez de abortar.
Detalhes e armadilhas em [[feedback-portao-semrede-links-e-concorrencia]].

**Onda 5 (30/11/2026): as duas sondas (foco e sem-rede) saíram do "confiar no olho humano".**
Achei o trabalho de 27/11 (331 linhas) já no disco sem commit — `autoteste-foco.mjs` e
`autoteste-semrede.mjs` já existiam, cada um provando os dois lados com página falsa (sem Metro):
tela boa passa, tela quebrada reprova (ver detalhe técnico em
[[feedback-portao-semrede-links-e-concorrencia]]). Rodei os dois (`node cli.mjs autoteste-foco`,
`autoteste-semrede`, `autoteste` agregador) e todos saíram OK. Faltava só a prova em tela REAL
(o aceite pede, não deduzir pelo código):
- `sondas --telas P01` (boas-vindas, sem NetworkBanner): `bannerSemRede=false` nas 4 larguras —
  esperado, a tela não tem o componente.
- `sondas --telas P04-resultados` (destino, TEM NetworkBanner): `bannerSemRede=true`,
  `soComSetOffline=true`, `soReageAoChange=false` — o banner aparece com o que o navegador faz
  de verdade, sem precisar do `change` sintético. Prova real de que o conserto do DS (c87ac9b)
  está de pé.
- A mesma rodada achou um alvo de verdade sem anel de foco: o campo de busca de P04-resultados
  (`input` dentro de 4 `div`s) sai com `temIndicadorVisivel:false` nos dois níveis medidos
  (próprio `<input>` e o contêiner). Não é bug da sonda — é achado de produto; passei para o
  Atlas delegar o conserto (Lyra/Vega), não é escopo de infra.
`npm run check` na raiz (boundaries, docker-context, support-channels, sem-cifra, typecheck×8
workspaces) ficou verde depois da rodada. Nenhum arquivo da ferramenta precisou de ajuste — só
verificação.

**Lição de projeto com vários agentes simultâneos:** `dist/` de export (quando a
ferramenta ainda usava) sumia/mudava sozinho enquanto eu trabalhava — outro agente
mexendo no monorepo ao vivo. Com o Metro ao vivo isso deixou de importar (não há
mais `dist/` nesta ferramenta), mas a lição vale para qualquer artefato de build
descartável: sempre regenerar antes de confiar, nunca assumir que sobrevive entre
duas chamadas.
