import type { ReactNode } from 'react';
import { useApi } from '../../context/ApiContext';
import { BrandLogo } from '../BrandLogo';
import { DemoModeBanner } from '../DemoModeBanner';
import { AuthSplitLayout, type AuthHeroFeature } from '../auth/AuthSplitLayout';

export interface AuthHero {
  readonly heroTitle: string;
  readonly heroSubtitle: string;
  readonly heroFeatures: readonly AuthHeroFeature[];
}

interface StandaloneFrameProps {
  /** 'split' = marca à esquerda + cartão (Login, Ativar). 'center' = coluna única centralizada (status). */
  readonly variant: 'split' | 'center';
  /** Só obrigatório em 'split': o conteúdo do lado da marca. */
  readonly hero?: AuthHero;
  readonly children: ReactNode;
}

/**
 * Casca das telas fora do `AppShell` (docs/padrao-layout-admin.md §5.3): dona
 * de `min-h-dvh flex flex-col bg-screen` e do `DemoModeBanner` — decide por
 * conta própria pelo `api.mode`, como o `AppShell` já faz. Antes desta peça,
 * Login e Ativar repetiam essa mesma casca cada um por conta própria.
 */
export function StandaloneFrame({ variant, hero, children }: StandaloneFrameProps) {
  const api = useApi();
  return (
    <div className="flex min-h-dvh flex-col bg-screen">
      {api.mode === 'mock' ? <DemoModeBanner /> : null}

      {variant === 'split' && hero ? (
        <AuthSplitLayout heroTitle={hero.heroTitle} heroSubtitle={hero.heroSubtitle} heroFeatures={hero.heroFeatures}>
          {children}
        </AuthSplitLayout>
      ) : (
        // `my-auto` (não `justify-center`): centraliza quando sobra espaço, mas se o conteúdo for
        // mais alto que a tela o topo continua alcançável por rolagem — mesmo cuidado do
        // `AuthSplitLayout` (ver nota ali).
        <div className="relative flex flex-1 flex-col overflow-y-auto px-(--admin-gutter) py-(--admin-gutter)">
          <div className="flex justify-center">
            <BrandLogo className="h-8" />
          </div>
          <div className="mx-auto my-auto w-full max-w-focus py-6">{children}</div>
        </div>
      )}
    </div>
  );
}
