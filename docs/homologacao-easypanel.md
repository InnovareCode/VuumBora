# Homologação (H0) — passo a passo no Easypanel

Escrito em 01/12/2026 (Vulcano). Tudo marcado **AÇÃO DO DONO** exige o painel
do Easypanel, onde a equipe não tem acesso direto — eu não cliquei em nada
aqui, só preparei o código e escrevi os passos. Os nomes de menu podem variar
entre versões do Easypanel; o que vale é o **teste de verificação** de cada
passo, não o nome exato do botão.

**O que isto entrega:** uma pilha separada de produção — banco próprio, API,
processo trabalhador, domínio próprio com HTTPS — com `ALLOW_TEST_FARES` e
`ALLOW_UNBILLED_TRIPS` ligadas de verdade, e a prova de que elas são
**impossíveis de ligar em produção por descuido** (trava em código, não em
disciplina — ver `apps/api/src/lib/homologation-flags.ts`).

**Nunca toca em produção.** Nenhum passo aqui muda `vuumbora-backend`,
`vuumbora-banco`, `vuumbora-frontend`, `vuumbora-admin` ou `vuumbora-redis`.

---

## 0. Por que um banco (Postgres) SEPARADO, não "mais um banco" no mesmo serviço

Seria mais barato criar só mais um *database* dentro do `vuumbora-banco` que
já existe. **Não faça isso** — achado ao revisar a migração 0012: o papel
restrito `vuumbora_api` é criado com `CREATE ROLE ... IF NOT EXISTS`. Papéis
do Postgres são **por cluster**, não por banco. Se a homologação rodar as
migrações no MESMO cluster de produção, a migração 0012 encontra o papel
`vuumbora_api` **já existente** (o de produção) e não cria um novo — a senha
que a homologação receberia seria a MESMA credencial de produção. Rotacionar
uma rotacionaria a outra; vazar uma vaza as duas.

**Decisão: um segundo serviço de Postgres no mesmo servidor** (D-14 continua
valendo — "mesmo servidor", não "mesmo cluster"), chamado aqui
`vuumbora-hml-banco`. Container separado, cluster separado, sem esse
compartilhamento.

## 1. Criar os três serviços novos no Easypanel

No projeto `vuumbora` já existente, criar (não reaproveitar nenhum dos já
existentes):

| Serviço novo | Tipo | A partir de |
|---|---|---|
| `vuumbora-hml-banco` | App > Postgres (imagem oficial, mesma versão do `vuumbora-banco` — confira em Ambiente/Logs do serviço de produção qual versão está rodando) | — |
| `vuumbora-hml-api` | App > Dockerfile | `apps/api/Dockerfile`, contexto = raiz do repositório |
| `vuumbora-hml-worker` | App > Dockerfile | `apps/api/Dockerfile.worker`, contexto = raiz do repositório |

Os dois últimos usam a MESMA branch `main` (sem branch própria: homologação
testa o que vai para produção, não uma versão paralela) — fonte Github, igual
ao `vuumbora-backend` (ver `docs/deploy-easypanel.md` seção 3 se precisar do
passo de autorizar o Github de novo; normalmente não precisa, a conexão já
existe).

## 2. Variáveis de ambiente

### `vuumbora-hml-banco`

Senha gerada pelo próprio Easypanel (ou `openssl rand -base64 32`). Anote a
`DATABASE_URL` interna que o Easypanel mostra — é o valor base para o passo
seguinte (ela já vem com um usuário "dono" desse banco, equivalente ao que a
produção usa em `MIGRATION_DATABASE_URL`).

### `vuumbora-hml-api`

| Variável | Valor |
|---|---|
| `NODE_ENV` | `test` **← o passo mais fácil de esquecer.** A imagem Docker tem `ENV NODE_ENV=production` como padrão (mesmo Dockerfile da produção); sem sobrescrever aqui, `ALLOW_TEST_FARES`/`ALLOW_UNBILLED_TRIPS` voltam `false` mesmo que as duas variáveis abaixo estejam `true` — é a trava de `lib/homologation-flags.ts` funcionando, só que no lugar errado. Confirme com o passo 4. |
| `PORT` | `3000` **← obrigatória.** Sem ela o servidor sobe na 80, o `HEALTHCHECK` do Dockerfile (que bate na 3000) falha, e o Traefik devolve 502 com o contêiner vivo. Ver a seção 5.2. |
| `DATABASE_URL` | a `DATABASE_URL` do `vuumbora-hml-banco` (passo 1) |
| `RUN_MIGRATIONS_ON_BOOT` | ausente (padrão `true` — aqui isso é o que você QUER: banco vazio, sem risco, migra sozinho no primeiro boot) |
| `ALLOW_TEST_FARES` | `true` |
| `ALLOW_UNBILLED_TRIPS` | `true` |
| `ALLOWED_ORIGINS` | `https://hml.vuumbora.com.br` (ou o domínio escolhido no passo 3) |
| `ADMIN_ALLOWED_ORIGINS` | mesma origem (sem painel admin de homologação por ora: pode repetir o valor sem problema, nada o usa) |
| `TRUST_PROXY` | `1` (mesmo valor da produção — um Traefik na frente) |
| `AUTH_PEPPER`, `AUTH_JWT_SECRET`, `QUOTE_SIGNING_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY` | gere valores PRÓPRIOS (nunca copie os de produção para aqui — ver `docs/publicar-o-backend.md` seção 3 para o comando de cada um) |
| `MAPBOX_SERVER_TOKEN` | pode reaproveitar o token de produção (é um custo por chamada da Mapbox, não um segredo de autenticação de conta) ou criar um token próprio se quiser medir o gasto separado |
| `ENABLE_R0_WS_ECHO` | só durante o teste do R0 (passo 5) — **`true` enquanto estiver medindo, depois apague a variável** (a rota é descartável, não é para ficar viva) |

Segredos de verificação de e-mail/2FA (`AUTH_*`, `ADMIN_TOTP_*`) só importam
se for testar a identidade dos apps em homologação também — não são
bloqueio para o aceite de H0 (só `/healthz`).

### `vuumbora-hml-worker`

Mesmas `NODE_ENV`, `DATABASE_URL` (idêntica à da API de homologação — é o
MESMO banco) e nada mais: o trabalhador (`src/worker.ts`) só confere a
conexão com o banco por enquanto (a fila de verdade é da fatia C3).

## 3. Domínio e HTTPS

1. DNS (Registro.br, mesmo lugar de sempre): registro `A`, nome `hml` →
   mesmo IP do servidor que `api`/`painel` já usam hoje (confirme com
   `nslookup api.vuumbora.com.br`). Resultado: `hml.vuumbora.com.br`.
2. Na aba Domínios do serviço `vuumbora-hml-api`, adicionar
   `hml.vuumbora.com.br`, com emissão automática de certificado Let's
   Encrypt (mesma opção já usada nos outros serviços).
3. **Não** passe este domínio pela Cloudflare (nuvem cinza/DNS only) — pelo
   menos não enquanto for só testar o Traefik puro. O passo 5.2 abaixo cobre
   o caso de também querer medir o corte de ociosidade da Cloudflare.
4. Esperar o DNS propagar (`nslookup hml.vuumbora.com.br` até aparecer o IP
   certo) antes de esperar o certificado — mesma lógica de sempre.

## 4. Confirmar o aceite de H0

Depois do deploy dos dois serviços (API e banco; o worker não expõe HTTP):

```bash
curl -s https://hml.vuumbora.com.br/healthz
```

Esperado: `{"status":"ok","testFaresAllowed":true,"unbilledTripsAllowed":true}`.

Se vier `false` em algum dos dois: o suspeito nº 1 é `NODE_ENV` não estar
`test`/`development` no serviço `vuumbora-hml-api` (ver tabela do passo 2) —
confira o log do boot, a linha `[env]` ou o evento `geo_config_problems`
mostra o nome da variável, nunca o valor.

Em paralelo, confirme que **produção continua recusando** (teste que já
existia, não é novo — só repetir para o registro):

```bash
curl -s https://api.vuumbora.com.br/healthz
# esperado: {"status":"ok","testFaresAllowed":false}  (unbilledTripsAllowed nem aparece — H0 não tocou produção)
```

## 5. Teste R0 — socket atrás do proxy real, com a pilha já de pé

Com `vuumbora-hml-api` no ar e `ENABLE_R0_WS_ECHO=true` só nela (passo 2),
rodar da própria máquina de trabalho (não precisa estar no servidor):

```bash
# 1) upgrade + sobrevive 30 min com o batimento do servidor (critério de aceite de R0)
node scripts/r0-ws-proxy-probe.mjs heartbeat wss://hml.vuumbora.com.br/v1/_r0/echo-ws 30

# 2) reconecta depois de uma queda provocada pelo próprio cliente
node scripts/r0-ws-proxy-probe.mjs reconnect wss://hml.vuumbora.com.br/v1/_r0/echo-ws 3

# 3) sem nenhum batimento do cliente: quanto tempo o Traefik puro deixa aberto antes de cortar
node scripts/r0-ws-proxy-probe.mjs idle wss://hml.vuumbora.com.br/v1/_r0/echo-ws 180
```

Os três imprimem um `RESUMO:` de uma linha — é o que entra no handoff/na
memória, com o número medido (não um valor citado de documentação).

### 5.1 Medir também o corte da Cloudflare (se `api.` for mesmo ficar atrás dela)

Hoje `api.vuumbora.com.br` NÃO está atrás da Cloudflare (resolve direto para
o IP do servidor — confirmado por `nslookup`, 01/12/2026); `admin.` e `www.`
já estão. Se a decisão for colocar `api.` atrás dela também (como o plano
deixa em aberto), repita o passo 5 com `hml.vuumbora.com.br` **com a nuvem
laranja ligada** nesse registro, só durante o teste:

1. Na Cloudflare, mude o registro `hml` de "DNS only" para "Proxied" (nuvem
   laranja).
2. Espere alguns minutos e repita os três comandos do passo 5, trocando
   `wss://` por `wss://` (a URL não muda — é o roteamento que muda).
3. **Desligue a nuvem laranja de novo** depois do teste (volte para "DNS
   only") — o domínio de homologação não precisa de CDN permanente, e manter
   ligado sem necessidade só soma uma camada a mais para cada diagnóstico
   futuro.

Como referência (não como prova desta zona): medi o corte de ociosidade da
borda da Cloudflare contra um eco público de terceiro já atrás dela
(`wss://ws.ifelse.io`, confirmado via `server: cloudflare`/`CF-RAY`), sem
nenhum quadro do cliente depois do upgrade — **~125s** em duas tentativas
(125.26s e 125.00s), fechamento abrupto código `1006` (sem frame de close,
a borda só derruba o TCP). É o mesmo comportamento de borda que `hml.` veria
se proxiada, mas o número de verdade para o domínio do VuumBora só vem do
passo 5.1. De qualquer forma, o batimento de 20s do N13 fica bem confortável
abaixo de qualquer um dos dois números (~100-125s).

## 5.2 Resultado MEDIDO em 01/12/2026 (a pilha de verdade, não citação)

Contra `wss://hml.vuumbora.com.br/v1/_r0/echo-ws`, Traefik puro (sem
Cloudflare), com a pilha de homologação de pé:

| Sonda | Resultado |
|---|---|
| `heartbeat ... 30` | **conexão viva por 30 min, 89 pings do servidor, sem queda** — critério de aceite do R0 BATIDO |
| `reconnect ... 3` | **3/3 reconexões ok**, upgrade bom em todas, fechamento limpo `code=1000` |
| `idle ... 180` | **sem corte em 180 s** — o Traefik puro aguenta pelo menos isso |

Aceite do H0 na mesma data: `hml` devolveu
`{"status":"ok","testFaresAllowed":true,"unbilledTripsAllowed":true}` e a
produção, no mesmo minuto, `{"status":"ok","testFaresAllowed":false}`.

### A armadilha que custou meia hora: `PORT`

O `Dockerfile` tem `EXPOSE 3000` e um `HEALTHCHECK` que bate em
`127.0.0.1:3000`, mas **sem a variável `PORT` o servidor sobe na 80**
(padrão de `env.ts`). O contêiner então roda, migra o banco e fica
escutando — e mesmo assim o Traefik devolve **502**, porque a verificação
de saúde falha e ele se recusa a rotear para um contêiner não saudável. O
log do contêiner não acusa nada: ele diz `Server listening` e pronto.

**`PORT=3000` é obrigatória em qualquer serviço novo desta imagem.** Já
está na tabela do passo 2 e em `.env.example`. Sintoma a reconhecer: 502
no domínio E no domínio automático `*.easypanel.host`, com o contêiner
vivo e consumindo memória.

## 6. Depois do teste

- Apague `ENABLE_R0_WS_ECHO` do ambiente de `vuumbora-hml-api` (a rota é
  descartável; ela mesma recusa registrar fora do caso explícito, mas não
  precisa ficar disponível sem uso).
- `vuumbora-hml-banco`, `vuumbora-hml-api` e `vuumbora-hml-worker` ficam no
  ar — são a pilha de homologação do M5 inteiro (C8, C14), não só do R0.
- Quando a fatia C1 (migração 0027) nascer, redeploy de `vuumbora-hml-api`
  aplica a migração sozinho (`RUN_MIGRATIONS_ON_BOOT` já está ligado aqui).
