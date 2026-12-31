/**
 * Recolhido/expandido do painel da Home (M05) — "a escolha dura enquanto o app está aberto" (pedido
 * do dono, 30/12/2026). Precisa viver FORA da tela: a Home não é um grupo `Tabs` do expo-router (ver
 * `src/navigation/driverTabs.tsx`), é uma rota de `Stack` trocada por `router.replace` — trocar de aba
 * e voltar REMONTA a Home, e um `useState` local voltaria sempre para o padrão. Mesmo padrão de
 * `driverOnlineStore.ts` (zustand, valor pequeno e compartilhado, sem persistir em disco: fechar o app
 * zera, de propósito — só "enquanto aberto").
 */
import { create } from 'zustand';

interface HomePanelState {
  readonly collapsed: boolean;
}

export const useHomePanelStore = create<HomePanelState>(() => ({ collapsed: false }));

export function setHomePanelCollapsed(collapsed: boolean): void {
  useHomePanelStore.setState({ collapsed });
}

export function useHomePanelCollapsed(): boolean {
  return useHomePanelStore((state) => state.collapsed);
}
