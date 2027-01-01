import Constants from 'expo-constants';
import { AppUpdateNotice, useAppUpdate } from '@vuumbora/ui';
import { decideAppUpdate, fetchAppUpdateStatus } from '@vuumbora/api-client/app-updates';

const loadStatus = () => fetchAppUpdateStatus(process.env['EXPO_PUBLIC_API_URL'] ?? '', 'passenger');

/** Aviso de versão nova da tela inicial (docs/atualizacao-dos-apps.md). `visible`: a tela
 * inicial está na frente (nunca durante a corrida). `canRestart`: nada em andamento que um reinício atrapalhe. */
export function AppUpdate({ visible, canRestart }: { readonly visible: boolean; readonly canRestart: boolean }) {
  const update = useAppUpdate(loadStatus, visible && canRestart);
  if (!update.active || !visible) return null;
  const notice = decideAppUpdate({ version: Constants.expoConfig?.version ?? '', runtime: update.runtime, ready: update.ready, status: update.status });
  return <AppUpdateNotice notice={notice} checking={update.checking} onRestart={update.restart} onCheck={update.check} />;
}
