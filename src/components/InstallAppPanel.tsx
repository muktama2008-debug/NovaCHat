import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import { usePWAInstall } from '../lib/usePWAInstall.ts';
import { formatBytes } from '../shared/types.ts';
import { AdaptivePanel } from './AdaptivePanel.tsx';

type UnavailableReason = 'not_configured' | 'misconfigured_url' | 'corrupted_binary' | null;

interface ReleaseEntry {
  available: boolean;
  fileName: string;
  sizeBytes: number | null;
  downloadUrl: string | null;
  reason?: UnavailableReason;
  detail?: string | null;
}

interface DownloadsStatus {
  android: ReleaseEntry;
  windows: ReleaseEntry;
  checkedAt: number;
}

interface InstallAppContentProps {
  onInstalled?: () => void;
}

export function InstallAppContent({ onInstalled }: InstallAppContentProps) {
  const { t } = useLanguage();
  const {
    isInstallable,
    isInstalled,
    platform,
    isIOS,
    install,
    downloadWindowsShortcut,
  } = usePWAInstall();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [releases, setReleases] = useState<DownloadsStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const appUrl =
    typeof window !== 'undefined' ? window.location.origin + '/' : '';

  const fetchReleaseStatus = useCallback(async (forceRefresh = false) => {
    setChecking(true);
    try {
      const endpoint = forceRefresh
        ? '/api/downloads/status?refresh=1'
        : '/api/downloads/status';
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as DownloadsStatus;
        setReleases(data);
      }
    } catch {
      // ignore network error
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void fetchReleaseStatus(false);
  }, [fetchReleaseStatus]);

  useEffect(() => {
    if (!appUrl) return;
    let active = true;
    QRCode.toDataURL(appUrl, {
      width: 200,
      margin: 2,
      color: {
        dark: '#09090b',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [appUrl]);

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard error
    }
  }

  async function handleInstallClick() {
    const ok = await install();
    if (ok) onInstalled?.();
  }

  const winAvailable = Boolean(releases?.windows.available && releases.windows.downloadUrl);
  const apkAvailable = Boolean(releases?.android.available && releases.android.downloadUrl);
  const winBlocked =
    releases?.windows.reason === 'misconfigured_url' ||
    releases?.windows.reason === 'corrupted_binary';
  const apkBlocked =
    releases?.android.reason === 'misconfigured_url' ||
    releases?.android.reason === 'corrupted_binary';

  return (
    <div className="space-y-4">
      {/* Status Banner */}
      {isInstalled ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 px-4 py-3 text-xs font-medium text-[#bbf7d0]">
          <Check className="h-4 w-4 shrink-0 text-[#4ade80]" />
          <span>{t('appAlreadyInstalled')}</span>
        </div>
      ) : (
        isInstallable && (
          <div className="flex flex-col gap-3 rounded-2xl border border-[#4f8ef7]/35 bg-[#4f8ef7]/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-white">
                {t('readyToInstall')}
              </p>
              <p className="mt-0.5 text-xs text-[#cfe0ff]">
                {platform === 'android'
                  ? t('installAndroidSub')
                  : t('installWindowsSub')}
              </p>
            </div>
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 text-xs font-semibold text-black whitespace-nowrap transition-colors hover:bg-[#659cf8]"
            >
              <Download className="h-4 w-4" />
              <span>{t('installNow')}</span>
            </button>
          </div>
        )
      )}

      {/* Windows Desktop Card */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4f8ef7]/15 text-[#4f8ef7]">
              <Laptop className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('windowsAppTitle')}
              </h3>
              <p className="text-[11px] text-[#9ca3af]">
                Windows 10 / 11 · .exe installer or desktop app
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchReleaseStatus(true)}
            disabled={checking}
            aria-label="Refresh download status"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Real-time Windows .exe Download Status */}
        {winAvailable ? (
          <a
            href={releases!.windows.downloadUrl!}
            download={releases!.windows.fileName}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 text-xs font-semibold text-black transition-colors hover:bg-[#659cf8]"
          >
            <Download className="h-4 w-4" />
            <span>
              {t('downloadExeBtn')} ({releases!.windows.fileName}
              {releases!.windows.sizeBytes ? ` · ${formatBytes(releases!.windows.sizeBytes)}` : ''})
            </span>
          </a>
        ) : winBlocked ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('exeInvalidTarget')}</span>
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-[#9ca3af]">
            {checking && !releases ? t('checkingReleases') : t('exeNotReady')}
          </div>
        )}

        <ol className="space-y-1.5 pl-4 text-xs leading-relaxed text-[#d1d5db] list-decimal">
          <li>{t('winStep1')}</li>
          <li>{t('winStep2')}</li>
          <li>{t('winStep3')}</li>
        </ol>

        <div className="flex flex-wrap gap-2 pt-1">
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-3.5 text-xs font-semibold text-black whitespace-nowrap hover:bg-[#659cf8]"
            >
              <Download className="h-3.5 w-3.5" />
              {t('installWindowsBtn')}
            </button>
          )}
          <button
            type="button"
            onClick={downloadWindowsShortcut}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 text-xs font-medium text-white whitespace-nowrap hover:bg-white/[0.09]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('downloadShortcutBtn')}
          </button>
        </div>
      </div>

      {/* Android Mobile Card with Real-Time APK + QR Code */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[#4ade80]">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {t('androidAppTitle')}
              </h3>
              <p className="text-[11px] text-[#9ca3af]">
                Android · .apk release or installable mobile app
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchReleaseStatus(true)}
            disabled={checking}
            aria-label="Refresh Android download status"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Real-time Android .apk Download Status */}
        {apkAvailable ? (
          <a
            href={releases!.android.downloadUrl!}
            download={releases!.android.fileName}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 text-xs font-semibold text-black transition-colors hover:bg-[#4ade80]"
          >
            <Download className="h-4 w-4" />
            <span>
              {t('downloadApkBtn')} ({releases!.android.fileName}
              {releases!.android.sizeBytes ? ` · ${formatBytes(releases!.android.sizeBytes)}` : ''})
            </span>
          </a>
        ) : apkBlocked ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-[11px] leading-relaxed text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('apkInvalidTarget')}</span>
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-[#9ca3af]">
            {checking && !releases ? t('checkingReleases') : t('apkNotReady')}
          </div>
        )}

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          {qrDataUrl && (
            <div className="flex shrink-0 flex-col items-center gap-1.5">
              <img
                src={qrDataUrl}
                alt="QR code to install NOVA Messenger on Android"
                className="h-32 w-32 rounded-xl border border-white/[0.1] bg-white p-1.5"
              />
              <span className="text-[10px] text-[#9ca3af]">
                {t('scanWithPhone')}
              </span>
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-2.5">
            <ol className="space-y-1.5 pl-4 text-xs leading-relaxed text-[#d1d5db] list-decimal">
              <li>{t('androidStep1')}</li>
              <li>{t('androidStep2')}</li>
              <li>{t('androidStep3')}</li>
            </ol>
            <div className="flex flex-wrap gap-2 pt-1">
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-3.5 text-xs font-semibold text-black whitespace-nowrap hover:bg-[#659cf8]"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t('installAndroidBtn')}
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 text-xs font-medium text-white whitespace-nowrap hover:bg-white/[0.09]"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[#4ade80]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? t('linkCopied') : t('copyAppLink')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* iOS Safari compact note */}
      <div
        className={`rounded-2xl border p-3.5 text-xs leading-relaxed ${
          isIOS
            ? 'border-[#4f8ef7]/40 bg-[#4f8ef7]/10 text-[#cfe0ff]'
            : 'border-white/[0.06] bg-[#0b0b0e] text-[#9ca3af]'
        }`}
      >
        <p className="font-medium text-white">{t('iosInstallTitle')}</p>
        <p className="mt-1">{t('iosInstallSteps')}</p>
      </div>
    </div>
  );
}

interface InstallAppPanelProps {
  open: boolean;
  onClose: () => void;
}

export function InstallAppPanel({ open, onClose }: InstallAppPanelProps) {
  const { t } = useLanguage();
  return (
    <AdaptivePanel
      open={open}
      title={t('downloadAppsTitle')}
      onClose={onClose}
    >
      <InstallAppContent onInstalled={onClose} />
    </AdaptivePanel>
  );
}

interface InstallAppButtonProps {
  collapsed?: boolean;
  onOpenGuide: () => void;
  className?: string;
}

export function InstallAppButton({
  collapsed = false,
  onOpenGuide,
  className = '',
}: InstallAppButtonProps) {
  const { t } = useLanguage();
  const { isInstalled, isInstallable, install } = usePWAInstall();

  if (isInstalled) return null;

  async function handleClick() {
    if (isInstallable) {
      const ok = await install();
      if (!ok) onOpenGuide();
      return;
    }
    onOpenGuide();
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={t('downloadAppsTitle')}
      className={`flex items-center gap-2.5 rounded-xl border border-[#4f8ef7]/35 bg-[#4f8ef7]/12 px-2.5 py-2 text-xs font-medium text-[#cfe0ff] transition-colors hover:bg-[#4f8ef7]/20 hover:text-white ${
        collapsed ? 'justify-center' : ''
      } ${className}`}
    >
      <Download className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
      {!collapsed && <span className="truncate whitespace-nowrap">{t('installAppShort')}</span>}
    </button>
  );
}
