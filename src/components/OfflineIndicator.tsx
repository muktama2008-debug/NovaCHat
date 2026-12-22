import { WifiOff } from 'lucide-react';
import { useLanguage } from '../lib/i18n.tsx';
import { useOnlineStatus } from '../lib/useOnlineStatus.ts';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const { t } = useLanguage();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-[#f59e0b]/40 bg-[#1a1409]/95 px-3.5 py-2 text-xs font-medium text-[#fde68a] shadow-xl backdrop-blur-md md:bottom-5"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
      <span>{t('offlineCachedMode')}</span>
    </div>
  );
}
