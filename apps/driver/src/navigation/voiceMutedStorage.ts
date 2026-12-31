/** Preferência "voz da navegação no mudo", guardada só no aparelho. No web (prévia) vale até recarregar. */
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

const FILE_NAME = 'navegacao-voz-muda';
let inMemory = false;

/** Falha de leitura conta como "com voz": é o padrão do app. */
export async function loadVoiceMuted(): Promise<boolean> {
  if (Platform.OS === 'web') return inMemory;
  try {
    return new File(Paths.document, FILE_NAME).exists;
  } catch {
    return false;
  }
}

/** O arquivo existir É a escolha: nada para interpretar nem para corromper. */
export async function saveVoiceMuted(muted: boolean): Promise<void> {
  inMemory = muted;
  if (Platform.OS === 'web') return;
  try {
    const file = new File(Paths.document, FILE_NAME);
    if (muted && !file.exists) file.create({ intermediates: true, overwrite: true });
    if (!muted && file.exists) file.delete();
  } catch {
    // Sem gravar, a escolha vale só até fechar o app.
  }
}
