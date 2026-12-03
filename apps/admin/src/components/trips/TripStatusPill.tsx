import { memo } from 'react';
import type { TripStatus } from '../../api';
import styles from '../StatusPill.module.css';

type Tone = 'pending' | 'approved' | 'rejected' | 'neutral';

/** Rótulo de tela para cada `TripStatus` — a tela nunca mostra o valor cru do servidor. */
export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  requested: 'Pedida',
  searching_driver: 'Procurando motorista',
  driver_assigned: 'Motorista atribuído',
  driver_en_route: 'Motorista a caminho',
  driver_arrived: 'Motorista chegou',
  in_progress: 'Em andamento',
  completed: 'Concluída',
  cancelled: 'Cancelada',
  failed: 'Sem motorista disponível',
};

const TRIP_STATUS_TONE: Record<TripStatus, Tone> = {
  requested: 'pending',
  searching_driver: 'pending',
  driver_assigned: 'neutral',
  driver_en_route: 'neutral',
  driver_arrived: 'neutral',
  in_progress: 'approved',
  completed: 'approved',
  cancelled: 'rejected',
  failed: 'rejected',
};

/** Mesmo visual do `StatusPill` das candidaturas (mesmo CSS), com o vocabulário de corrida. */
export const TripStatusPill = memo(function TripStatusPill({ status }: { readonly status: TripStatus }) {
  return <span className={`${styles['pill']} ${styles[TRIP_STATUS_TONE[status]]}`}>{TRIP_STATUS_LABEL[status]}</span>;
});
