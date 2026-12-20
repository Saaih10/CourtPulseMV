import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

export default function dynamic<P extends object>(load: () => Promise<ComponentType<P> | { default: ComponentType<P> }>, opts: { loading?: () => ReactNode; ssr?: boolean } = {}) {
  const L = lazy(async () => {
    const m = await load();
    return { default: (('default' in (m as object) ? (m as { default: ComponentType<P> }).default : m) as ComponentType<P>) };
  });
  return function Dynamic(props: P) {
    return (
      <Suspense fallback={opts.loading?.() ?? null}>
        <L {...props} />
      </Suspense>
    );
  };
}
