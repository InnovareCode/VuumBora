import { passengerRide } from '../ride/passengerRideClient';
import { MOCK_PAYMENT_METHODS, type MockPaymentMethod } from './mockPaymentMethods';

export type PaymentMethod = MockPaymentMethod;

/** O único método que `POST /v1/trips` aceita enquanto a cobrança não existe (`docs/plano-m5.md`). */
export const TEST_PAYMENT_METHOD: PaymentMethod = { id: 'test', label: 'Pagamento de teste', description: 'Nada é cobrado nesta fase de testes' };

/** Formas de pagamento oferecidas: as de demonstração no simulador; com a API real, só a que o servidor aceita. */
export const PAYMENT_METHODS: readonly PaymentMethod[] = passengerRide.mode === 'mock' ? MOCK_PAYMENT_METHODS : [TEST_PAYMENT_METHOD];
export const DEFAULT_PAYMENT_METHOD_ID: string = passengerRide.mode === 'mock' ? 'pix' : TEST_PAYMENT_METHOD.id;
