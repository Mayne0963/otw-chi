import type { ReactNode } from 'react';
import LaunchNotice from '@/components/LaunchNotice';

export const dynamic = 'force-dynamic';

export default function OrderLayout({ children }: { children: ReactNode }) {
  return <><div className="otw-container pt-4 empty:hidden"><LaunchNotice /></div>{children}</>;
}
