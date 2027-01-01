import type { ExpoConfig } from 'expo/config';
// Cores lidas da fonte única de tokens — nenhum HEX escrito aqui (docs/decisions.md, D-05).
import tokens from '../../VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json';
import { version } from './package.json';
import nativo from './nativo.json';

// Fonte única da versão (`docs/versoes.md`): 0.2.0 vira o código 200 do Android, que só pode crescer.
const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);

/** Atualização pelo nosso servidor (docs/atualizacao-dos-apps.md). Sem endereço (desenvolvimento) fica desligada. */
const apiUrl = process.env['EXPO_PUBLIC_API_URL']?.replace(/\/+$/, '');

const config: ExpoConfig = {
  name: 'VuumBora Motorista',
  slug: 'vuumbora-driver',
  scheme: 'vuumbora-motorista',
  version,
  // Número da parte nativa: atualização só chega a quem tem o mesmo. Muda em `npm run atualizacao -- nativo <app> --novo`.
  runtimeVersion: nativo.runtime,
  updates: {
    enabled: apiUrl !== undefined && apiUrl.startsWith('https://'),
    ...(apiUrl ? { url: `${apiUrl}/v1/app-updates/driver/manifest` } : {}),
    checkAutomatically: 'ON_LOAD',
    // Abre na hora com o que já tem; a novidade baixa por trás e entra na próxima abertura.
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: './certs/certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: tokens.color.background.base.$value,
  // Ícone e splash recortados da logomarca aprovada (Imagens/LogoMarca.png) pelo Apolo.
  // iOS: 1024×1024 opaco, sem cantos arredondados (a Apple aplica a máscara).
  icon: './assets/icon.png',
  ios: {
    // Confirmado pelo dono em 22/11/2026 (DN-07, docs/decisoes-do-dono.md): mudar depois exige app novo na loja.
    bundleIdentifier: 'com.vuumbora.driver',
    supportsTablet: false,
    infoPlist: {
      // Evita a pergunta de conformidade de exportação (criptografia) em toda submissão ao App Store Connect: o
      // app só usa a criptografia padrão do iOS (HTTPS/TLS do fetch, Keychain via expo-secure-store), que é
      // isenta por definição da Apple (https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations).
      // Nenhuma criptografia própria/custom é implementada no app. Ver docs/ios-quando-comprar.md.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    // Confirmado pelo dono em 22/11/2026 (DN-07).
    package: 'com.vuumbora.driver',
    versionCode: major * 10_000 + minor * 100 + patch,
    // Projeto do Firebase (avisos com o app fechado). O arquivo fica fora do Git: sem ele o app compila igual, sem push.
    ...(process.env['GOOGLE_SERVICES_FILE'] ? { googleServicesFile: process.env['GOOGLE_SERVICES_FILE'] } : {}),
    // Camada de frente 1024×1024 com o conteúdo dentro do círculo seguro de 66dp (de 108dp).
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: tokens.color.brand.navy.$value,
    },
  },
  plugins: [
    // `sitemap: false`: sem a rota `/_sitemap` (lista TODAS as rotas do app, versão do SDK e origem, e estava aberta no
    // export de produção). O app não tem uso para ela; a tela de rota inexistente é a nossa, `app/+not-found.tsx`.
    ['expo-router', { sitemap: false }],
    'expo-status-bar',
    'expo-font',
    'expo-image',
    // Cofre da sessão (A3). O plugin exclui o arquivo do SecureStore do backup automático do Android (sem isso o
    // backup restauraria dados cifrados sem a chave do Keystore). `faceIDPermission: false`: o app não usa
    // autenticação biométrica, então o plugin não deve declarar o `NSFaceIDUsageDescription` (texto em inglês).
    ['expo-secure-store', { faceIDPermission: false }],
    [
      'expo-splash-screen',
      {
        // SDK 58: splash só pelo plugin. Logo centralizada dentro do círculo inscrito do PNG,
        // para não ser cortada pela máscara circular do splash do Android 12+ (192dp visíveis).
        image: './assets/splash-icon.png',
        imageWidth: 192,
        resizeMode: 'contain',
        backgroundColor: tokens.color.brand.navy.$value,
      },
    ],
    // Mapbox (docs/decisoes-do-dono.md, item 1). Token público lido em runtime via
    // process.env.EXPO_PUBLIC_MAPBOX_TOKEN — nenhum token escrito aqui. O plugin só
    // configura o build nativo (baixa o SDK do Mapbox); desde que a Mapbox removeu a
    // exigência de auth no download, não precisa de token secreto para funcionar.
    // Detalhes: docs/mapbox.md.
    '@rnmapbox/maps',
    // Câmera e fotos para os documentos do cadastro (porta nativa: src/onboarding/documentPicker.ts).
    // Os textos precisam estar aqui: sem eles, o prebuild aplica o plugin sozinho (está na lista de plugins automáticos
    // do Expo) com os textos padrão em inglês e ainda declara o microfone (RECORD_AUDIO no Android).
    // `microphonePermission: false`: o app não grava vídeo; remove o texto do iOS e bloqueia RECORD_AUDIO no Android.
    // expo-document-picker e expo-file-system não pedem permissão de execução (o Android usa o seletor do sistema e
    // o iOS o UIDocumentPicker), então ficam sem entrada aqui.
    [
      'expo-image-picker',
      {
        cameraPermission:
          'O VuumBora Motorista usa a câmera para você tirar sua foto, confirmar sua identidade e fotografar a CNH, o documento do veículo e os outros documentos do seu cadastro.',
        photosPermission:
          'O VuumBora Motorista acessa suas fotos para você escolher a imagem de um documento e enviá-la no seu cadastro.',
        microphonePermission: false,
      },
    ],
    // Aviso de corrida nova com qualquer app na frente (src/ride/offerNotifier.ts).
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: tokens.color.brand.yellow.$value,
        sounds: ['./assets/sounds/corrida_nova.mp3'],
      },
    ],
    // Toque da tela da oferta, com o app aberto (src/ride/useOfferAlert.ts); nada de microfone nem serviço de áudio.
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false }],
    // Posição do motorista (F06, docs/plano-m5.md §5): só "durante o uso" — NUNCA "sempre"/em segundo
    // plano (decisão jurídica em aberto, ver src/location/driverLocationPort.ts). No Android, a captura
    // contínua roda como serviço de PRIMEIRO PLANO com notificação fixa ("Você está online"):
    // confirmado lendo o código nativo do pacote (node_modules/expo-location/android/.../LocationModule.kt,
    // `startLocationUpdatesAsync`) que esse modo NÃO exige `ACCESS_BACKGROUND_LOCATION` — só
    // `FOREGROUND_SERVICE`/`FOREGROUND_SERVICE_LOCATION` (`isAndroidForegroundServiceEnabled`, abaixo).
    // `isAndroidBackgroundLocationEnabled` fica de fora de propósito: adicioná-lo pediria a permissão
    // "o tempo todo" ao sistema, que este app nunca usa.
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'O VuumBora Motorista usa sua localização para te mostrar no mapa, calcular a chegada até o embarque e o destino, e te manter visível para os passageiros enquanto você está online.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  // Alvo web habilitado só para preview/screenshot em desenvolvimento (pedido do dono) — entrega continua Android/iOS.
  web: {
    bundler: 'metro',
  },
  extra: {
    profile: 'driver',
    eas: {
      // Projeto EAS criado em 01/12/2026 sob a conta de organizacao
      // `innovarecodes-team`. O `eas init` NAO escreve em config dinamica
      // (.ts): o id vem impresso por ele e e colado aqui a mao.
      projectId: '4aaabc9d-153e-44ce-93f5-ccfcd2632638',
    },
  },
  owner: 'innovarecodes-team',
};

export default config;
