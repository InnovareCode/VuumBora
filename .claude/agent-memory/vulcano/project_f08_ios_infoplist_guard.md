# F08 — forçar chave do Info.plist é seguro contra os plugins do Expo

Achado do Vulcano na fatia F08 (01/12/2026). Gravado pelo Atlas porque o handoff
prometeu a memória e ela não foi escrita.

## O achado

Definir `ios.infoPlist.<chave>` à mão no `app.config.ts` **não é sobrescrito** pelos
plugins do Expo que também gerenciam aquela chave. O embrulho
`createInfoPlistPluginWithPropertyGuard`
(`@expo/config-plugins/build/plugins/ios-plugins.js`) confere
`modRawConfig.ios.infoPlist` antes de agir e pula a própria lógica quando o valor já
está lá.

Usado no `apps/driver/app.config.ts` para `ITSAppUsesNonExemptEncryption: false`, que
evita a pergunta de conformidade de exportação em toda submissão à App Store.

## O erro de leitura que quase passou

A primeira leitura foi do `UsesNonExemptEncryption.js` isolado, e ela **sugeria o
contrário** — que o plugin sobrescreveria. A conclusão só virou depois de ler o
*guard* que embrulha a função. Ler a função sem ler quem a chama dá a resposta errada
com a mesma confiança.

## Relacionado

- `@rnmapbox/maps` **não** toca o Info.plist (nenhum `withInfoPlist` em
  `withMapbox.js`) — então não disputa chave com ninguém.
- `expo-image-picker` com `false` numa permissão **remove** a chave, em vez de cair no
  texto padrão em inglês.
- `npx expo prebuild --platform ios` **não roda no Windows** (recusa sem gerar nada).
  Confirmar o Info.plist de verdade exige Mac/Linux ou um build real do EAS.
- Roteiro do dia da compra da conta Apple: `docs/ios-quando-comprar.md`.
