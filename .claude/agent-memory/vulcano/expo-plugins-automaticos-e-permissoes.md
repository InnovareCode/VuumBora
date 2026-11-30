---
name: expo-plugins-automaticos-e-permissoes
description: Módulo nativo Expo instalado SEM entrada em `plugins` ainda recebe o plugin automático com textos em inglês e permissões extras; como provar as permissões com `expo config --type introspect`. Use ao instalar expo-location, expo-image-picker, expo-camera e afins, ou ao conferir permissões antes de build.
metadata:
  type: feedback
---

Medido em 27/11/2026 (pré-F06, SDK 58), instalando expo-image-picker/expo-document-picker/expo-file-system no
motorista e expo-location no passageiro.

**Armadilha:** `@expo/prebuild-config` tem uma lista de "legacy auto plugins" (expo-location, expo-image-picker,
expo-file-system, expo-camera, expo-media-library, expo-sensors...) que é aplicada SOZINHA se o pacote está
autolinkado no app, mesmo sem estar em `plugins`. Resultado sem configuração explícita:
- passageiro: `NSLocationAlwaysUsageDescription`, `NSLocationAlwaysAndWhenInUse...`, `NSMotionUsageDescription` e
  `NSLocationTemporaryUsageDescriptionDictionary`, tudo em inglês ("Allow $(PRODUCT_NAME)...");
- motorista: `NSMicrophoneUsageDescription` e `RECORD_AUDIO` no Android, sem o app gravar áudio.
O `expo install` não avisa nada disso. Não há contaminação cruzada entre apps do monorepo: o plugin automático só
roda se o pacote estiver nas dependências do app (`shouldSkipAutoPlugin` olha `_internal.autolinkedModules`).

**Why:** texto "always"/movimento sem uso real é motivo clássico de rejeição na revisão da Apple, e permissão
sobrando no Android aparece na ficha da Play.

**How to apply:**
- Sempre declarar o plugin com opções: texto em pt-BR para o que usa, `false` para o que não usa (no
  createPermissionsPlugin, `false` APAGA a chave do Info.plist; no image-picker, `microphonePermission: false`
  também bloqueia RECORD_AUDIO). Segundo plano: `android.blockedPermissions` gera `tools:node="remove"`.
- Provar com `npx expo config --type introspect --json` (mostra `ios.infoPlist` e o manifesto dos mods). Comparar
  antes/depois. Limite: o manifesto ali é o do app ANTES do merge das bibliotecas — a permissão que vem do
  `AndroidManifest.xml` da lib (CAMERA do image-picker, FINE/COARSE do expo-location E do @rnmapbox/maps) só se
  confere lendo esse arquivo em `node_modules/<pkg>/android/src/main/`; o merge real só no Gradle.
- `npx expo install --check` mostra deriva de patch já existente (expo 58.0.26 vs ~58.1.0 em 27/11); NÃO corrigir de
  carona numa tarefa que exige lockfile só com os pacotes pedidos.

Ver também [[expo-sdk-upgrade-fluxo]] e [[expo-monorepo-hoisting]].

**Dois itens que o introspect mostra e que NÃO são nossos (anotados em docs/build-e-deploy.md):**
- `SYSTEM_ALERT_WINDOW` vem do modelo de manifesto do Expo (`getAndroidManifestTemplate` em
  `@expo/config-plugins/.../withAndroidBaseMods.js`, "OPTIONAL PERMISSIONS"); só sai com `blockedPermissions`.
- `NSLocalNetworkUsageDescription` em inglês vem do expo-dev-launcher, que põe uma fase de build no Xcode que a APAGA
  em release só se o texto ainda contiver "Expo Dev Launcher". Traduzir o texto quebra a remoção. Não traduzir.

**Contêiner da API não tem workspace:** a imagem copia `apps/api/package.json` como raiz, então
`npm run <script> -w @vuumbora/api` dá `No workspaces found` lá dentro. Comando de cron/operador no contêiner é
`node scripts/<arquivo>.mjs` (ou `npm run <script>` sem `-w`). Vários docs/cabeçalhos da API escrevem com `-w`.
