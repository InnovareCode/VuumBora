import { useEffect, useState } from 'react';
import { identity } from './identityClient';
import { safeCall } from './safeCall';

const MOCK_DRIVER_NAME = 'Carlos Santos';

/** Nome da conta (`me()`). `null` enquanto carrega ou se falhou: a tela omite o nome, nunca mostra um de exemplo em http. */
export function useDriverName(): string | null {
  const [name, setName] = useState<string | null>(identity.mode === 'mock' ? MOCK_DRIVER_NAME : null);
  useEffect(() => {
    if (identity.mode === 'mock') return undefined;
    let active = true;
    void safeCall(() => identity.me()).then((result) => {
      if (active && result.ok) setName(result.data.fullName);
    });
    return () => {
      active = false;
    };
  }, []);
  return name;
}
