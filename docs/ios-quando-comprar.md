# iOS: o que fazer no dia que a conta Apple Developer for comprada

Escrito em 01/12/2026 (Vulcano, fatia F08). Objetivo: no dia em que o dono comprar a conta Apple Developer
Program, não sobrar nenhuma descoberta — só executar esta lista, na ordem. Tudo que dava para preparar **sem**
a conta já está pronto no código (seção 1). O resto (seção 3) é o passo a passo do dia, com o que custa e o que
trava cada item.

## 1. O que já está pronto, sem precisar da conta Apple (feito agora)

- **Perfis iOS nos dois `eas.json`** (`apps/passenger/eas.json`, `apps/driver/eas.json`):
  - `development`: `ios.simulator: true` — gera um `.app` de simulador. **Não pede conta Apple** (simulador não
    é assinado: sem certificado, sem provisioning profile). É o único build iOS possível hoje.
  - `preview` e `production`: herdam `distribution` do perfil (`internal`/`store`) para as duas plataformas;
    `production` tem `ios.autoIncrement: true` (o EAS sobe o `buildNumber` sozinho a cada build, evita a
    rejeição "mesmo número de build da vez anterior" no `eas submit`). **Rodar estes dois perfis em iOS exige a
    conta** (certificado de distribuição + provisioning profile).
  - Validado offline (sem `eas login`) com `@expo/eas-json` (`EasJsonUtils.getBuildProfileAsync`/`getSubmitProfileAsync`
    para os dois apps × `ios`/`android` × os três perfis): os seis perfis de build e os dois de submit resolvem sem erro
    contra o schema oficial.
- **Textos de permissão do Info.plist, em português, sem nenhum padrão em inglês escapando:**
  - `expo-location` (só no passageiro) — `apps/passenger/app.config.ts`: `locationWhenInUsePermission` e
    `locationFullAccuracyPermission` em PT; `locationAlwaysPermission`/`motionUsagePermission: false` tiram os
    textos de "sempre" e de movimento que a Apple questiona quando o app não usa.
  - `expo-image-picker` (só no motorista) — `apps/driver/app.config.ts`: `cameraPermission`/`photosPermission`
    em PT; `microphonePermission: false` remove `NSMicrophoneUsageDescription` (confirmado lendo
    `node_modules/expo-image-picker/plugin/build/withImagePicker.js`: passar `false` tira a chave em vez de usar
    o texto padrão em inglês).
  - `expo-secure-store` (os dois apps) — `faceIDPermission: false`: nenhum dos apps usa biometria, então o
    plugin não declara `NSFaceIDUsageDescription`.
  - `@rnmapbox/maps` (os dois apps) — **não injeta nenhuma chave de Info.plist.** Confirmado lendo
    `node_modules/@rnmapbox/maps/plugin/build/withMapbox.js`: o plugin só toca Podfile e Gradle (token de
    download, repositório Maven, flags nativas); não existe nenhum `withInfoPlist`/`infoPlist` no arquivo. Não
    há texto em inglês para vazar aqui.
- **Declaração de criptografia de exportação** (evita a pergunta de "Export Compliance" em toda submissão ao App
  Store Connect): `apps/driver/app.config.ts` → `ios.infoPlist.ITSAppUsesNonExemptEncryption: false`. Confirmado
  que esse valor **não é sobrescrito** pelo plugin do Expo (`@expo/config-plugins/build/plugins/ios-plugins.js`,
  `createInfoPlistPluginWithPropertyGuard`): quando `ios.infoPlist.ITSAppUsesNonExemptEncryption` já está
  definido no config, o plugin pula a própria lógica — é um "guarda" desenhado exatamente para isso. `false` é a
  resposta correta porque os dois apps só usam a criptografia padrão do iOS (HTTPS/TLS do `fetch`, Keychain via
  `expo-secure-store`), que é isenta por definição da Apple
  (https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations); nenhum dos
  dois implementa criptografia própria.
  **Pendência:** o mesmo bloco falta em `apps/passenger/app.config.ts` — essa fatia restringiu minha zona a
  `apps/passenger/eas.json` (a Lyra está em `apps/passenger/app`/`src`), então não editei. Quem tocar
  `apps/passenger/app.config.ts` depois deve acrescentar, dentro de `ios`:
  ```ts
  infoPlist: {
    ITSAppUsesNonExemptEncryption: false,
  },
  ```
- **Bundle identifiers confirmados (DN-07, 22/11/2026):** `com.vuumbora.passenger` e `com.vuumbora.driver`, já
  em `app.config.ts` dos dois apps. **Depois de publicados, não mudam** — trocar exige um app novo na loja
  (`docs/decisoes-do-dono.md`, DN-07).

## 2. Achados que não travam hoje, mas travam a loja (não é desta fatia, deixo registrado)

- `NSLocalNetworkUsageDescription` em inglês nos dois apps, vindo do `expo-dev-client` — **intencional, não
  traduzir**: o plugin do `expo-dev-launcher` só remove essa chave em builds de release se o texto ainda for o
  padrão em inglês. Falta confirmar no primeiro `.ipa` de produção que a chave de fato sai (`docs/build-e-deploy.md`,
  seção "Pendências para antes da loja").
- `SYSTEM_ALERT_WINDOW` no Android (não é iOS, mas é achado da mesma rodada) — mesmo documento.

## 3. O passo a passo do dia da compra

### Antes de pagar (grátis — pode fazer hoje, não trava nada)

1. **Decidir o tipo de conta Apple Developer: Individual ou Organização.**
   - Individual: mais rápida (normalmente liberada no mesmo dia), mas o nome do desenvolvedor exibido na loja é
     o nome da pessoa física, não "VuumBora".
   - Organização: exige um **número D-U-N-S** (Data Universal Numbering System, da Dun & Bradstreet) vinculado
     ao CNPJ do VuumBora. Se a empresa ainda não tem um D-U-N-S, o cadastro pode levar de alguns dias a algumas
     semanas antes mesmo de a Apple analisar a inscrição — vale checar/solicitar o D-U-N-S **antes** de comprar,
     em https://www.dnb.com, para não perder esse tempo no dia que importa.
2. **Checar se o nome do app está livre na App Store** ("VuumBora" e "VuumBora Motorista", busca pelo app), já
   que o nome de exibição precisa ser único por região — grátis, e evita descobrir o conflito só na submissão.

### No dia (ação do dono — conta paga)

1. **Comprar o Apple Developer Program** (~US$ 99/ano, cartão, conta Apple ID do dono) em
   https://developer.apple.com/programs/enroll/. Com conta Organização, a Apple ainda faz uma verificação depois
   do D-U-N-S confirmado, que pode levar até 2 dias úteis adicionais.
2. **Autenticar o EAS CLI com a Apple ID**, uma vez por app:
   ```
   cd apps/passenger && npx eas credentials
   ```
   Escolher iOS → deixar o EAS gerenciar automaticamente (gera certificado de distribuição + provisioning
   profile, registra o App ID `com.vuumbora.passenger` no portal da Apple sozinho). Repetir em `apps/driver`
   (`com.vuumbora.driver`) — são contas/App IDs separados, mesma conta Apple Developer.
3. **Primeiro build de produção real:**
   ```
   cd apps/passenger && npx eas build --platform ios --profile production
   ```
   (repetir em `apps/driver`). Usa o perfil que já está pronto na seção 1. Verificação: o build termina com um
   `.ipa` baixável; não é preciso mais nenhuma resposta manual sobre criptografia (seção 1).
4. **Criar o registro de cada app no App Store Connect** (https://appstoreconnect.apple.com → Apps → "+" → New
   App): plataforma iOS, nome ("VuumBora" / "VuumBora Motorista" — já checado na etapa pré-compra), idioma
   principal pt-BR, Bundle ID (selecionar da lista — já registrado pelo passo 2), SKU interno (ex.:
   `vuumbora-passenger-ios`).
5. **Enviar para revisão:**
   ```
   npx eas submit --platform ios
   ```
   Pede o `ascAppId` (ID numérico do app no App Store Connect, criado no passo 4) e autenticação — interativa
   (Apple ID + senha de app específica) ou, melhor para repetir sem digitar senha, uma **App Store Connect API
   Key** (App Store Connect → Users and Access → Keys → gerar, e apontar `ascApiKeyPath`/`ascApiKeyId`/
   `ascApiKeyIssuerId` em `submit.production.ios` do `eas.json`).
6. **Confirmar o achado da seção 2** (`NSLocalNetworkUsageDescription`) no `.ipa` real antes de enviar — só dá
   para provar com build de produção de verdade, que só existe a partir do passo 3.
7. **"Entrar com Apple" (decisão 8, `docs/decisoes-do-dono.md`) — só se o login social for ligado.** Hoje
   `SOCIAL_SIGN_IN_ENABLED` está `false` nos dois apps (`apps/passenger/src/config/featureFlags.ts`) e os botões
   de "Continuar com Google/Apple" ficam desabilitados (`SocialSignInSection.tsx`) — nenhuma ação é necessária
   agora. **Mas a regra da Apple é obrigatória, sem meio-termo:** se um dia o login com Google for implementado
   e habilitado num app iOS, a Apple exige oferecer também "Sign in with Apple" (App Store Review Guideline
   4.8) — senão a submissão é rejeitada, não só questionada. Quando essa decisão for tomada, antes de reenviar:
   adicionar `expo-apple-authentication` aos plugins, habilitar a capability "Sign In with Apple" no App ID
   (via `npx eas credentials` ou no portal da Apple) e implementar o botão de verdade nos dois lados.

## Custos — resumo

| Item | Custo | Quando |
|---|---|---|
| Apple Developer Program | ~US$ 99/ano | Antes do primeiro build de produção/submissão iOS |
| D-U-N-S (se conta Organização e a empresa ainda não tiver um) | Grátis, mas pode levar dias/semanas | Antes de abrir a inscrição da conta |
| EAS Build (cota gratuita mensal) | Grátis até o limite do plano Free da Expo | Builds de simulador e de produção, dentro da cota |
| App Store Connect API Key | Grátis | Opcional, para `eas submit` sem digitar senha a cada vez |

## O que eu NÃO consegui verificar (falta a conta Apple)

- Se o `.ipa` de produção de verdade some com `NSLocalNetworkUsageDescription` (seção 2) — só se prova com build
  real assinado, que depende da conta.
- Se `npx eas credentials` registra o App ID sem nenhuma pergunta extra além da assinada aqui — o fluxo
  interativo da Apple pode mudar; segui a documentação oficial do EAS, não um build real.
- Tempo real de verificação de uma conta Organização nova (D-U-N-S + revisão da Apple) — a Apple não publica um
  prazo garantido, só o processo; o "dias a semanas" acima é o que a documentação da Apple e da D&B descrevem,
  não uma medição nossa.
- Qualquer exigência de App Store Connect que só aparece depois de logado (capturas de tela por tamanho de
  tela, classificação de conteúdo, categoria do app) — fora do alcance de quem não tem a conta.
