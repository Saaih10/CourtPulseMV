import { useMemo } from 'react';
import { navigate, useLoc } from '@/lib/router';

const router = {
  push: (h: string) => navigate(h),
  replace: (h: string) => navigate(h, true),
  back: () => navigate('/'),
  forward: () => {},
  refresh: () => {},
  prefetch: () => {},
};
export const useRouter = () => router;
export const usePathname = () => useLoc().path;
export const useSearchParams = () => {
  const { search } = useLoc();
  return useMemo(() => new URLSearchParams(search), [search]);
};
export const redirect = (h: string) => navigate(h, true);
