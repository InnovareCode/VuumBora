# Plano — entrar e cadastrar com a conta Google (app do passageiro)

Nova · 30/12/2026 · só desenho, nenhum código de produto.

**Pedido do dono (30/12):** cadastro e login com Google no app do **passageiro**, para reduzir atrito. Isso antecipa a
decisão 8 de `docs/decisoes-do-dono.md` (estava "pós-MVP") **só para o Google e só no Android**. Apple e motorista
ficam fora desta frente (motivos nas seções 5 e 3.7).

**Contexto assumido:** pré-lançamento, base de contas perto de zero, um servidor, squad pequena, Android primeiro
(iOS é o bloco M8i). Por isso o desenho reaproveita o que existe (sessão, aceite, exclusão, limites) e não cria
serviço novo nem provedor de identidade de terceiros.

**O que não muda:** contas separadas por tipo, e-mail verificado obrigatório para ter sessão (regra do banco, 0011),
recuperação só por e-mail, 18+ e aceite com versão na mesma transação da conta, sessão de 15 min + refresh de 30 dias.

---

## 1. Fluxo de tela

Onde o botão aparece (o componente `SocialSignInSection` já existe e hoje nem renderiza, por causa do
`SOCIAL_SIGN_IN_ENABLED = false`):

| Tela | Posição |
|---|---|
| `(auth)/boas-vindas` | "Continuar com o Google" acima de "Criar conta com e-mail" e "Já tenho conta" |
| `(auth)/login` | no topo, divisor "ou", depois o formulário de e-mail/ID e senha |
| `(auth)/cadastro` | no topo, divisor "ou", depois o formulário atual |

O botão segue a identidade visual do Google (logo e texto oficiais em pt-BR, sem recolorir o "G"). O app pede ao
servidor um `nonce` antes de abrir o seletor de contas do Android.

Depois que a pessoa escolhe a conta Google, o servidor responde uma de três coisas:

1. **Já tem conta ligada a este Google:** entra direto na home. Nenhuma tela a mais.
2. **Conta nova:** tela curta **"Falta pouco"** (rota nova, `(auth)/google-completar`):
   - nome (pré-preenchido com o do Google, editável);
   - e-mail (mostrado, **não editável**: é o do Google, já verificado);
   - data de nascimento (18+, mesma regra e mesmo componente do cadastro);
   - celular opcional, como hoje;
   - aceite de Termos e Privacidade com as versões de `GET /v1/legal/current`.
   - **Não tem senha nem tela de código de 6 dígitos.** Botão "Criar conta" já devolve a sessão.
3. **Já existe conta com senha neste e-mail:** tela **"Você já tem conta"** (rota nova, `(auth)/google-vincular`):
   mostra o e-mail, pede a senha **uma vez** e oferece "Esqueci a senha". Acertou: o Google fica ligado e a pessoa
   entra. Daí em diante, entra pelo Google sem senha.

Outros caminhos que a tela precisa tratar:

- Cancelou o seletor: volta para onde estava, sem mensagem.
- Celular sem conta Google: o botão abre o fluxo do sistema para adicionar uma (o próprio Android oferece).
- Tentou e-mail e senha numa conta criada pelo Google: recebe o `invalid_credentials` de sempre. A tela de login ganha
  uma linha fixa: "Criou a conta com o Google? Use o botão Continuar com o Google." (texto fixo, não depende da conta).
- Tentou se cadastrar por e-mail com um endereço que já tem conta Google: `409 email_taken`, como hoje. A mensagem
  passa a dizer "Entre com a senha ou com o Google".

Fora do login:

- **Excluir conta** (`(app)/excluir-conta`): quem tem senha confirma com a senha (como hoje). Quem só tem Google
  confirma com o Google (abre o seletor de novo). Quem tem os dois escolhe.
- **Perfil > Dados**: linha "Entrar com o Google: conectado" (só leitura nesta frente; desconectar fica para a fatia
  opcional G7).

---

## 2. Contrato da API e banco

### 2.1 Como o servidor confia no Google

O app recebe do Android um **ID token** (JWT assinado pelo Google) e o manda à API. A API nunca aceita nome, e-mail
ou "id do Google" vindos do app: tudo sai do token **depois** de verificado.

Verificação (fonte: Google, "Verify the Google ID token on your server side"):

| Conferência | Regra |
|---|---|
| Assinatura | RS256 com as chaves públicas do Google (`https://www.googleapis.com/oauth2/v3/certs`), em cache pelo `Cache-Control` da resposta |
| `iss` | `accounts.google.com` ou `https://accounts.google.com` |
| `aud` | um dos client IDs do tipo **Web** da lista em `GOOGLE_OAUTH_AUDIENCES` (env) |
| `exp` | não vencido (folga de relógio de no máximo 60 s) |
| `nonce` | igual a um nonce **emitido pela API**, deste tipo de conta, não usado, com menos de 5 min; é consumido na hora (uso único) |
| `email_verified` | `true`; senão `403 google_email_unverified` |
| Identificador | **só o `sub`** identifica a pessoa. O e-mail é dado de contato e serve para achar conta existente, nunca para entrar |

Biblioteca do servidor: **`jose`** (`createRemoteJWKSet` + `jwtVerify` com `issuer` e `audience`), sem
dependências próprias. Alternativa: `google-auth-library` (oficial, mais pesada). Escrever a verificação à mão com
`node:crypto`: não.

**Não existe segredo nesta frente.** Com Credential Manager o app só precisa do client ID Web (é público por
natureza). Não se cria, não se baixa e não se guarda o "client secret": a API não troca código por token.

### 2.2 Rotas novas (`/v1/auth/google/*`)

Mesmo envelope, `Cache-Control: no-store`, mensagens fixas e limites da classe **credenciais e códigos** do
contrato atual. Nesta frente só `accountType: "passenger"` é aceito; `"driver"` responde `403 provider_not_enabled`.
Sem `GOOGLE_OAUTH_AUDIENCES` configurada, todas as rotas abaixo respondem `503 google_unavailable` (o resto do login
segue funcionando).

**`POST /v1/auth/google/nonce`** `{ accountType }` → `200 { nonce, expiresAt }`.
Nonce de 32 bytes aleatórios em base64url; o banco guarda só o hash (HMAC com `AUTH_PEPPER`), com validade de 5 min.

**`POST /v1/auth/google`** `{ accountType, idToken, nonce, device? }` → um de três sucessos, por `data.status`:

- `"signed_in"` → `{ status, account, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt }`
  (mesma forma do `/login`, mesma família de sessão, mesmo `device`).
- `"signup_required"` → `{ status, signupTicket, signupTicketExpiresAt, profile: { fullName, email } }`.
  **Nada foi criado ainda.** O ticket vale 15 min, uso único, e amarra `sub` + e-mail + tipo de conta.
- `"link_required"` → `{ status, linkTicket, linkTicketExpiresAt, email }`. Existe conta **verificada com senha**
  neste e-mail e tipo. Ticket de 15 min, uso único, amarra `sub` + conta.

Erros: `401 invalid_google_token` (assinatura, `iss`, `aud`, `exp` ou nonce, sempre a mesma resposta);
`403 google_email_unverified`; `401 invalid_credentials` (conta **bloqueada**: mesma resposta do login de hoje);
`403 provider_not_enabled`; `503 google_unavailable` (sem configuração ou chaves do Google inalcançáveis);
`429 rate_limited`.

**`POST /v1/auth/google/complete`** `{ signupTicket, fullName, birthDate, phone?, termsAccepted, privacyAccepted,
termsVersion, privacyVersion, device? }` → `201` com a sessão (mesma forma do `signed_in`).
Cria, numa transação só: a conta com `email_verified_at = now()`, o vínculo Google e o aceite (mesma função de
aceite do cadastro). **Não cria linha em `account_credentials`.**
Erros: os do `register` (`invalid_birth_date`, `underage`, `consent_required`, `consent_outdated`,
`consent_unavailable`, `invalid_phone`, `invalid_body`); `400 ticket_invalid` (vencido, usado ou inexistente);
`409 email_taken` (corrida: alguém verificou uma conta com senha neste e-mail entre o ticket e o envio; o app volta
ao `POST /google`, que agora responde `link_required`).

**`POST /v1/auth/google/link`** `{ linkTicket, password, device? }` → `200` com a sessão; o vínculo é gravado e o
titular recebe o e-mail "O Google foi conectado à sua conta VuumBora" (sem link, em segundo plano).
Erros: `400 ticket_invalid`; `403 wrong_password` (403 e não 401, pelo mesmo motivo do `delete-account`: o cliente
não pode renovar e repetir sozinho); `429 too_many_attempts` com `retryAfterSeconds`, **na mesma espera progressiva
do login e no mesmo par (tipo + e-mail + IP)**, para esta rota não virar um segundo lugar de adivinhar senha;
`503 server_busy` (pista do bcrypt).

### 2.3 Rotas que mudam

- **`POST /v1/auth/delete-account`**: aceita `{ "password" }` **ou** `{ "google": { idToken, nonce } }`. No caminho
  Google, o `sub` do token tem que ser o do vínculo desta conta e o token tem que ter sido emitido há menos de 5 min
  (`iat`). Erro do caminho Google: `403 reauth_failed` (403 pelo mesmo motivo do `wrong_password`). Conta sem senha
  que manda `password`: `403 wrong_password` (não revela que não há senha).
- **`GET /v1/auth/me`**: ganha `signInMethods: { password: boolean, google: boolean }`. É o que decide qual
  confirmação a tela de exclusão mostra.
- **`POST /v1/auth/reset-password`** numa conta sem senha **cria** a senha (o código por e-mail prova o e-mail, como
  hoje). O e-mail de aviso diz "senha criada". `forgot-password` continua igual para quem chama.
- `register`, `login`, `refresh`, `logout*`, `verify-email`: sem mudança de contrato.

### 2.4 Banco (migração nova, `0059`, do Cronos)

- **`account_credentials.password_hash` continua `NOT NULL`.** Conta só-Google simplesmente **não tem linha** em
  `account_credentials`. O código já foi escrito assim: `findLoginCandidate` faz `INNER JOIN` ("conta sem credencial
  não loga"). Assim nenhum hash nulo passa por `bcrypt.compare`, a 0010 não é tocada e a `CHECK` de formato do hash
  segue valendo. Alternativa considerada e descartada: tornar a coluna anulável (mexe na regra que protege o hash e
  espalha `NULL` por quem lê a senha).
- **`account_federated_identities`**: `account_id`, `account_type`, `provider` (`'google'`), `provider_subject`
  (o `sub`), `email_at_link`, `linked_at`, `last_used_at`. Únicos: `(provider, account_type, provider_subject)` e
  `(account_id, provider)`. `account_type` amarrado ao da conta (FK composta ou gatilho, escolha do Cronos): o mesmo
  Google pode ter uma conta de passageiro e uma de motorista, como o e-mail.
- **Desafios de uso único** (nonce, ticket de cadastro, ticket de vínculo): uma tabela só, com finalidade, hash do
  valor, tipo de conta, `sub`, conta (quando houver), validade e `used_at`. Consumo por `UPDATE ... WHERE used_at IS
  NULL AND expires_at > now() RETURNING`. Entra na rotina de retenção (fechados ou vencidos há mais de 1 dia).
- **`delete_account()`** (versão vigente na 0055): passa a **apagar** o vínculo Google da conta (o `sub` é
  identificador pessoal e, sem apagar, a pessoa não conseguiria criar conta nova com o mesmo Google). Como a função é
  `SECURITY DEFINER`, o papel da API continua sem `DELETE` direto.
- **Conta pendente (nunca verificada) no mesmo e-mail:** o `complete` a substitui pela função
  `reclaim_unverified_account` (0020), como o recadastro I-4. O Google provou o e-mail; a conta pendente não.
- `access_log`: eventos novos `google_signin`, `google_signup`, `google_linked`, `google_reauth`.
- Privilégios mínimos (padrão 0017): `SELECT, INSERT` no vínculo, `UPDATE` só em `last_used_at`; `SELECT, INSERT,
  UPDATE (used_at)` nos desafios. Com `GRANT` novo, a suíte inteira roda (lição registrada da squad).

---

## 3. Regras

1. **E-mail já cadastrado com senha → vínculo só com a senha.** Nunca se liga um Google a uma conta existente só
   porque o e-mail bate. O Google só é "autoritativo" para `@gmail.com` e Workspace; para os outros endereços, ele
   mesmo recomenda pedir senha, porque o dono do e-mail pode ter mudado. Como a base hoje é quase zero, pedir a senha
   uma vez custa pouco e fecha a porta de tomada de conta. Esqueceu a senha: "Esqueci a senha" (código por e-mail),
   depois volta e vincula.
2. **Conta sem senha** é normal: entra só pelo Google. Pode criar senha a qualquer momento por "Esqueci a senha".
   Sem tela de "definir senha" nesta frente (o caminho por código já cobre e já tem todos os limites).
3. **Recuperação continua só por e-mail.** Perdeu o acesso ao Google: "Esqueci a senha" no e-mail da conta cria uma
   senha. Perdeu o Google **e** o e-mail: suporte (mesmo caminho de hoje para quem perde o e-mail).
4. **Exclusão de conta e trocas que pedem senha:** "reautenticar" passa a significar **senha OU Google recente**
   (token com menos de 5 min e `sub` do vínculo). Hoje só `delete-account` pede senha no app do passageiro; qualquer
   troca futura sensível (e-mail, senha) segue a mesma regra. Exportação de dados (LGPD) já usa código por e-mail e não
   muda. A exclusão apaga o vínculo Google.
5. **Conta bloqueada** pela operação: o Google não fura o bloqueio. Mesma resposta do login (`invalid_credentials`).
   Conta excluída: o vínculo já não existe, então o mesmo Google cai em "conta nova" (como o e-mail, que a exclusão
   libera).
6. **Dados do Google guardados:** só `sub`, e-mail no momento do vínculo e o nome (que vira o `full_name`, editável).
   **Foto do perfil não é guardada** (minimização). Nenhum token do Google é guardado no servidor, nem no aparelho
   depois do login (o que fica no aparelho é a sessão VuumBora, no SecureStore, como hoje).
7. **Contas separadas:** o vínculo é por tipo de conta. Nesta frente só o passageiro usa. O motorista tem
   candidatura, documentos e aprovação antes de existir; levar o Google para lá é outra decisão.
8. **Troca de e-mail no Google** não muda nada aqui: a conta é achada pelo `sub`. O `accounts.email` continua o que
   era (é o canal de recuperação).

---

## 4. Biblioteca no app (Expo SDK 58, React Native 0.88, Android)

Fato que decide: o Google **removeu** o "Google Sign-In for Android" antigo do `play-services-auth` a partir da
versão 22.0.0 e manda migrar para o **Credential Manager** (developer.android.com, "About the migration from legacy
Google Sign-In", atualizado em 18/12/2026). A documentação da Expo (atualizada em 02/11/2026) lista duas bibliotecas.

| Opção | Base no Android | Licença e custo | Sinais (conferidos em 30/12) | Veredito |
|---|---|---|---|---|
| **A.** `react-native-nitro-google-signin` | Credential Manager | MIT, grátis | Indicada pela Expo; plugin de config; aceita `nonce`; versão 2.4.0; primeira versão em 06/2026, 66 estrelas, depende de `react-native-nitro-modules` | **Recomendada** |
| **B.** `@react-native-google-signin/google-signin`, "Universal" | Credential Manager | Licença paga, pacote em registro npm privado (token de leitura) | A mais usada (1,5 mi+ downloads), madura, aceita `nonce`, tem web e iOS, "config doctor" | Plano B |
| **C.** a mesma, versão gratuita "Original" | SDK antigo (removido na 22.0.0) | MIT | Presa a uma versão antiga do Play Services; o próprio autor avisa que o Google pode tirar | Não |
| **D.** `expo-auth-session` (provedor Google) | navegador | MIT | Marcado como **descontinuado** na documentação da Expo | Não |

**Recomendação: A.** É grátis, usa a API atual do Google, aceita o `nonce` que o servidor emite e a Expo a indica.
O risco é ser nova. Três travas para isso não virar problema:

1. **Porta própria no app** (`src/auth/googleSignInPort.ts`, no padrão mock/http que o projeto já usa): a tela não
   importa a biblioteca. Trocar A por B vira mudar um arquivo.
2. **Versão fixa** (sem `^`) e checagem de procedência do pacote pela Órion antes de ligar em produção.
3. **Spike no celular do dono** como primeira fatia de app (L0). Se A não fechar o fluxo no React Native 0.88 com a
   nova arquitetura, vamos para B e o dono decide a licença.

Precisa de build de desenvolvimento (não roda no Expo Go); o projeto já usa `expo-dev-client`.

---

## 5. iOS: quando o login da Apple é exigido (só registro)

Fonte: App Store Review Guidelines, **4.8 Login Services** (lida em 30/12/2026). App que usa login de terceiro
(o texto cita o Google Sign-In) para criar ou entrar na conta principal **tem que oferecer, como opção equivalente,
outro serviço de login** que: (a) colete só nome e e-mail; (b) deixe a pessoa esconder o e-mail; (c) não colete
interações para publicidade sem consentimento. Exceções: app que usa **só** o login da própria empresa, e casos que
não são o nosso (educação/empresa, identidade governamental, cliente de serviço de terceiro, loja alternativa).

O que isso quer dizer para nós:

- O texto atual da decisão 8 ("a Apple obriga oferecer o login dela") está **desatualizado**: a regra hoje é "outro
  login com aquelas três propriedades". Na prática, o "Entrar com a Apple" é o que cumpre; o nosso e-mail e senha não
  cumpre o item (b).
- **Enquanto não houver "Entrar com a Apple", o botão do Google fica escondido no iOS.** Android não tem regra
  equivalente.
- Quando a Apple entrar (bloco M8i): ela tem o "e-mail oculto" (relay), o que muda o casamento por e-mail; e a
  exclusão de conta tem de revogar o token da Apple. Fica para o plano do M8i.
- A regra 5.1.1(v) (exclusão de conta dentro do app) já é cumprida e continua valendo para conta criada pelo Google.

---

## 6. Passo a passo do dono no Google Cloud

Nada disto vai para o repositório. O que a equipe precisa receber são só os **client IDs** (públicos). Feito pelo
dono, logado na conta Google da empresa.

1. **Projeto:** console.cloud.google.com → criar projeto "VuumBora" (ou usar o existente da empresa).
2. **Plataforma de autenticação do Google** (menu "Google Auth Platform"):
   - **Marca (Branding):** nome "VuumBora", e-mail de suporte, logo, página inicial, links da Política de Privacidade
     e dos Termos (os mesmos publicados para o app), domínio autorizado `vuumbora.com.br`.
   - **Público (Audience):** tipo **Externo**. Enquanto estiver em "Teste", só os e-mails cadastrados como
     testadores conseguem entrar: cadastrar o seu. Antes de abrir ao público, **publicar o app** (botão "Publicar").
   - **Acesso a dados:** só `openid`, `email` e `profile`. São escopos básicos: não há auditoria de segurança. A
     verificação da marca (para o nome e o logo aparecerem na tela do Google) pode levar alguns dias: pedir com
     antecedência ao lançamento.
3. **Clientes (Clients) → criar:**
   - **1 cliente "Aplicativo da Web"** chamado "VuumBora API". **É o client ID que o app e a API usam.** Não precisa
     de origem nem de redirecionamento. Ignorar o segredo que ele mostra: não baixar, não guardar, não mandar.
   - **1 cliente "Android" por assinatura do app**, todos com o pacote `com.vuumbora.passenger`:
     - **Debug/APK local** (o que foi instalado no seu celular): SHA-1 do `apps/passenger/android/app/debug.keystore`.
       A equipe tira e manda o número (`keytool -list -v -keystore ... -alias androiddebugkey`, senha `android`). Esse
       certificado é o padrão público do modelo do React Native: **só para teste**, nunca para produção.
     - **EAS (builds da Expo):** SHA-1 que aparece em `eas credentials` → Android → `preview`/`production`.
     - **Play Store:** SHA-1 da **chave de assinatura do app** (Play Console → o app → Integridade do app → Assinatura
       de apps). Sem ele, o login funciona no APK e **falha na versão da loja** (o seletor abre e volta "cancelado").
   - O cliente Android não tem ID que a gente use no código: ele existe para o Google reconhecer o app assinado.
4. **Mandar à equipe** só o client ID Web (termina em `.apps.googleusercontent.com`). A equipe coloca:
   - no **Easypanel**, variável `GOOGLE_OAUTH_AUDIENCES` da API;
   - no **EAS**, variável `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (ambientes development, preview e production) e no
     `.env.local` do build local, que já é ignorado pelo git.
5. **Custo:** login com Google não é cobrado.

---

## 7. Fatias

Ordem: **C1 → V1 → L1 → I1 → O1**, com **L0** e os passos do dono correndo em paralelo desde o começo.

| Fatia | Dono | O que entrega | Precisa das credenciais? | Aceite |
|---|---|---|---|---|
| **D0** | dono | Seção 6 + decisões da seção 8 | — | client ID Web e as 3 SHA-1 cadastradas |
| **C1** | Cronos | Migração 0059 (vínculo, desafios, `delete_account()` apagando o vínculo, retenção, GRANTs) + rollback | Não | Migração sobe e desce em banco descartável; mesmo `sub` em passageiro e motorista passa, repetido no mesmo tipo falha; exclusão apaga o vínculo; papel da API sem `DELETE` direto; suíte inteira verde |
| **V1** | Vega | Porta `GoogleTokenVerifier` (real com `jose`; de teste com par de chaves gerado no próprio teste e JWKS local), as 4 rotas, `delete-account` com Google, `signInMethods` no `/me`, "criar senha" no reset, contrato atualizado **e** a camada `packages/api-client` | Não (teste com chaves próprias) | Cada linha da tabela 2.1 tem teste que falha sem a regra; teste de integração por rota (HTTP, não só serviço); `link` compartilha a espera do login; nonce não reutilizável e preso ao tipo de conta |
| **L0** | Lyra | Spike: biblioteca A instalada, plugin no `app.config.ts`, porta `googleSignInPort` com versão mock, build local | Instala sem; fecha o fluxo só com D0 | Seletor de contas abre no celular do dono e devolve um ID token com o nonce pedido |
| **L1** | Lyra | Botão nas 3 telas, "Falta pouco", "Você já tem conta", exclusão com Google, linha no perfil, flag separada `GOOGLE_SIGN_IN_ENABLED` (Android) e Apple desligada, botão escondido no iOS | Não (modo mock); a ponta real com D0 + V1 | Os 3 desfechos e os erros da seção 1 navegáveis no mock; com a API real, os 3 desfechos no celular, com imagem para o dono |
| **I1** | Íris | Testes negativos da API (aud, iss, exp, nonce repetido/de outro tipo/vencido, `email_verified` falso, conta bloqueada, excluída e recriada, corrida no `complete`, senha errada no `link` caindo na espera) e o fluxo real no Android | API sem; aparelho com D0 | Veredito com evidência; fluxo no APK **e** num build assinado pelo EAS |
| **O1** | Órion | Revisão antes de ligar em produção: tomada de conta pelo vínculo, uso único dos tickets, procedência e versão fixa da biblioteca, nada sensível em log | Não | Sem achado alto aberto |
| **G7** (opcional) | Vega + Lyra | Desconectar o Google no perfil (só se houver senha; senão `409 last_sign_in_method`) | Não | — |

O que **dá para fazer já, sem credencial nenhuma:** C1, V1 inteira (a verificação é testada com chaves geradas no
teste), L0 até o build, L1 no modo mock, I1 na API, O1 no desenho. Só a ponta "celular real falando com o Google"
espera o D0.

---

## 8. Decisões do dono (com a recomendação da Nova)

1. **Ligar o Google só no Android agora e esconder no iOS até existir "Entrar com a Apple".** Recomendo **sim**:
   cumpre a 4.8 sem comprar nada antes da hora.
2. **Biblioteca:** começar pela gratuita (A) com plano B pago. Recomendo **A**; licença da B só se o spike falhar.
3. **Vínculo com conta que já tem senha exige a senha uma vez.** Recomendo **sim** (custo quase zero hoje, fecha
   tomada de conta).
4. **Texto da Política de Privacidade:** passa a citar o Google como meio de login e os dados recebidos (nome, e-mail,
   identificador). Precisa de nova versão publicada (o app pede reaceite sozinho) e, se o dono quiser, olhar do
   advogado. Recomendo **publicar antes de ligar em produção**.
5. **Atualizar a decisão 8** em `docs/decisoes-do-dono.md`: Google antecipado para o MVP no passageiro; Apple junto
   com o iOS; o texto da regra da Apple corrigido conforme a seção 5.
6. **Motorista com Google:** recomendo **não** nesta frente. **Atualização 31/12/2026: o dono pediu e foi feito** (motorista
   0.5.0, servidor 1.3.0).
