import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../context/ApiContext';
import type { ApiError, BackupRequest, Result } from '../api';

const POLL_MS = 2000;

/**
 * Acompanha UM pedido assíncrono de backup (copiar, conferir, testar, conectar/desconectar o Google,
 * atualizar a lista do Drive) até `done`/`failed` — consulta `GET /requests/:id` a cada 2 s (contrato,
 * aceite "pedido em andamento") e PARA ao desmontar ou quando o pedido termina. Cada seção da tela
 * instancia o seu: não há um "pedido atual" global, cada ação cuida só da própria.
 */
export function useBackupRequest(onSettled?: (request: BackupRequest) => void) {
  const api = useApi();
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  });
  const [request, setRequest] = useState<BackupRequest | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // Evita aplicar a resposta de uma consulta que já não importa mais (pedido trocado/limpo no meio do caminho).
  const requestIdRef = useRef<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!request || request.status === 'done' || request.status === 'failed') return undefined;
    requestIdRef.current = request.id;
    const timer = setTimeout(async () => {
      const result = await api.backup.getRequest(request.id);
      if (requestIdRef.current !== request.id) return; // o pedido foi trocado/limpo enquanto a consulta estava em voo.
      if (result.ok) setRequest(result.data);
      // Falha de rede ao CONSULTAR não derruba o pedido em andamento: sem mudar estado o efeito não rodaria de novo
      // e o acompanhamento morreria em silêncio, por isso o contador.
      else setRetryTick((v) => v + 1);
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [api, request, retryTick]);

  // Avisa o chamador UMA vez por pedido terminado. Nunca fazer isto durante a renderização (`renderDone`):
  // recarregar a tela ali renderiza de novo, que recarrega de novo, sem fim.
  const settledId = request && (request.status === 'done' || request.status === 'failed') ? request.id : null;
  useEffect(() => {
    if (settledId && request) onSettledRef.current?.(request);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledId]);

  /** Recebe o `Result` da chamada que INICIOU o pedido (run/verify/test-connection/google start-finish/disconnect/refresh-files). */
  const begin = useCallback((result: Result<BackupRequest>) => {
    if (result.ok) {
      setError(null);
      setRequest(result.data);
    } else {
      setRequest(null);
      setError(result.error);
    }
  }, []);

  const clear = useCallback(() => {
    requestIdRef.current = null;
    setRequest(null);
    setError(null);
  }, []);

  const pending = request != null && request.status !== 'done' && request.status !== 'failed';

  return { request, error, pending, begin, clear };
}
