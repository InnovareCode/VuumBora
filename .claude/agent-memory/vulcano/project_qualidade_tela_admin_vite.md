---
name: project-qualidade-tela-admin-vite
description: Extensão do portão de qualidade de tela para cobrir o admin (Vite+React) — dois achados reais que custaram tempo (Vite escuta "localhost", não 127.0.0.1; .env.local pode forçar modo http) e como a sessão mock foi resolvida sem tocar o app
metadata:
  type: project
---

`tools/qualidade-tela/` (ver [[project-qualidade-tela-f09]]) passou a cobrir 4 telas do
painel admin (`apps/admin`, Vite+React — login, fila de revisão de documentos,
candidaturas de motorista, usuários — IDs A01-A04 em `screens.config.mjs`) além das
telas Expo. Detalhe técnico completo em `docs/qualidade-tela.md` ("Admin (Vite+React)").

**Dois achados reais ao estender (30/11/2026):**

1. **O Vite, sem `--host`, escuta em "localhost" — não necessariamente `127.0.0.1`.**
   `aguardarPronto()` (dev-server.mjs) conecta explicitamente em `127.0.0.1:<porta>`; o
   log do processo mostrava "VITE ready" e "Local: http://localhost:8203/" normalmente,
   mas a ferramenta estourava os 90s de timeout do mesmo jeito — o servidor estava de
   pé, só não respondia na interface que eu perguntava. Corrigido passando
   `--host 127.0.0.1` no comando do Vite, igual à URL que `aguardarPronto` usa. **Como
   aplicar:** qualquer servidor novo que a ferramenta aprenda a subir precisa ter seu
   host E a URL de checagem combinando explicitamente — nunca confiar que "localhost" e
   "127.0.0.1" são a mesma coisa para o bind de um processo filho.

2. **Um `.env.local` de um app pode conter configuração que não serve à automação**
   (aqui: `apps/admin/.env.local` tinha `VITE_API_MODE=http`, de alguém testando contra
   a API real) — sem contornar isso, a ferramenta tentaria abrir telas chamando uma API
   fora do ar. Resolvido passando `VITE_API_MODE=mock` no `env` do processo filho
   (`spawn`). Confirmado ANTES de rodar qualquer servidor, isolando só a função
   `loadEnv` do próprio Vite instalado no repo:
   ```bash
   VITE_API_MODE=mock node -e "import('vite').then(v => console.log(v.loadEnv('development', 'apps/admin', 'VITE_')))"
   ```
   devolveu `VITE_API_MODE: 'mock'` mesmo com o arquivo dizendo `http` — variável de
   ambiente do processo GANHA do arquivo `.env.local` do diretório. **Como aplicar:**
   antes de assumir que um `.env.local` de dev não vai atrapalhar uma automação, teste a
   função de resolução de env isoladamente (sem subir nada) — é rápido e tira a dúvida
   sem arriscar 90s de timeout tentando descobrir por tentativa e erro.

**Sessão mock sem tocar o app:** o admin guarda sessão em `sessionStorage`
(`MOCK_SESSION_KEY`), diferente dos apps Expo (sessão só em memória da página). Isso
permite injetar via `browserContext.addInitScript()` ANTES de `context.newPage()` — mais
simples que o `auth-bootstrap.mjs` dos apps Expo (que precisa logar pelo CLIENTE depois
do load, porque a sessão RN não sobrevive a um `page.goto`). A chave do
`sessionStorage` foi DUPLICADA em `admin-bootstrap.mjs` (não importada do app) — decisão
deliberada para não criar dependência de import entre a ferramenta e o código do
produto; se a chave mudar no app, o pior caso é a sessão parar de ser lida (telas caem
no login), não um erro silencioso.

**Achado de produto encontrado (não corrigido, fora do escopo):** a sonda de ativação de
links (`[role="link"]`) acha ZERO candidatos nas 4 telas do admin, porque o admin navega
com `<Link>` do react-router (`<a href>` nativo, sem `role="link"` explícito) — a sonda
foi desenhada para o padrão RN Web (`Pressable` com `role="link"` sintético). Não é bug
da sonda nem do admin; é uma lacuna de cobertura documentada em
`docs/qualidade-tela.md`. A sonda de foco (G-22, Tab-walk + anel) continua funcionando
normalmente (genérica sobre o DOM) e achou reprovações reais na tela de usuários (4
"anéis de mouse", até 3 alvos sem indicador de foco) — reportado em PENDÊNCIAS, não
corrigido (não é escopo de infra mexer em UI).
