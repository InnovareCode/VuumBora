import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { getDriverSummaryPort } from '../../ride/driverRideClient';
import { dailySummaryLabels, type DailySummaryLabels, type ReceivedSummary } from './dailySummary';

const REFRESH_MS = 60_000;

/**
 * Ganhos, corridas, avaliação e tempo online de hoje, do servidor (`GET /v1/driver/summary/today`): contado no aparelho,
 * zerava a cada vez que o app abria. Busca ao abrir a tela, ao voltar para o app, ao ligar/desligar e a cada minuto
 * (é também o que faz o tempo online andar). Falhou, fica o último valor.
 */
export function useDailySummary(online: boolean): DailySummaryLabels {
  const [received, setReceived] = useState<ReceivedSummary | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const result = await getDriverSummaryPort().today();
    const at = Date.now();
    setNowMs(at);
    if (result.ok) setReceived({ summary: result.data, receivedAtMs: at });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [refresh]),
  );
  useEffect(() => void refresh(), [online, refresh]);

  return dailySummaryLabels(received, nowMs, online);
}
