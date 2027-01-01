import { router } from 'expo-router';
import { AppearanceScreen } from '@vuumbora/ui';

export default function Aparencia() {
  return <AppearanceScreen onBack={() => router.back()} />;
}
