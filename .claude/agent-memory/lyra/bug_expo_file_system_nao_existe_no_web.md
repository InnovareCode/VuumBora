---
name: bug_expo_file_system_nao_existe_no_web
description: expo-file-system (API nova, File/Directory/Paths, SDK ~58) não funciona no react-native-web — o construtor só avisa "not supported on web" e não faz nada de verdade. Qualquer storage persistente baseado em arquivo precisa de um fallback de memória no web, igual à sessão. E expo-secure-store tem teto de poucos KB por chave no Android — não serve para filas/listas grandes.
metadata:
  type: feedback
---

Ao montar `apps/driver/src/ride/locationQueueStorage.ts` (fila de posição do motorista, C10),
precisei de um `SessionStoragePort`-compatible (`getItem`/`setItem`/`removeItem`) que aguentasse
até ~60KB (600 fixes de GPS serializados em JSON) — tamanho que `expo-secure-store` (Keychain/
Keystore) NÃO aguenta bem no Android (teto de poucos KB por chave; é o que `createDeviceSessionStorage`,
`@vuumbora/ui`, usa para a SESSÃO, que é pequena e cabe — fila de posição não).

**Por quê:** a sessão (tokens) é pequena e sensível (precisa do cofre); a fila de posição é maior e
não é segredo de autenticação — a pergunta certa não é "qual storage é mais seguro", é "qual
storage aguenta o tamanho E persiste entre reinícios do app". `expo-file-system` (API nova,
`File`/`Directory`/`Paths`, confirmado nesta versão ~58.0.15) resolve isso em iOS/Android — mas
**não tem NENHUM suporte no web**: `src/ExpoFileSystem.web.ts` do próprio pacote define
`FileSystemFile`/`FileSystemDirectory` como classes que só fazem `console.warn('expo-file-system is
not supported on web')` no construtor e não escrevem nada de verdade.

**Como aplicar:** qualquer storage baseado em `expo-file-system` (ou qualquer módulo nativo sem
porta web) precisa de um branch explícito por `Platform.OS === 'web'` que caia para memória pura —
MESMA regra já estabelecida para a sessão (`deviceSessionStorage.ts`: "web é prévia de
desenvolvimento, a sessão some ao recarregar a página"). Não existe meio-termo: tentar instanciar
`File`/`Directory` no web não lança exceção (não quebra o build), só silenciosamente não persiste
nada — um bug fácil de não notar até testar de verdade no navegador.

Relacionado: [[project_c10_driver_mock_http]].
