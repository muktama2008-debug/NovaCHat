import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type ClientPlatform = 'windows' | 'android' | 'ios' | 'other';

function detectPlatform(): ClientPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  if (/windows|win32|win64/.test(ua)) return 'windows';
  return 'other';
}

function checkStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

// Module-level store so `beforeinstallprompt` captured at initial page load is
// preserved even when SettingsView or InstallAppPanel mounts later.
let sharedPrompt: BeforeInstallPromptEvent | null = null;
let sharedInstalled = false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers(): void {
  for (const fn of subscribers) {
    fn();
  }
}

function ensureGlobalListeners(): void {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;
  sharedInstalled = checkStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedInstalled = true;
    sharedPrompt = null;
    notifySubscribers();
  });
}

if (typeof window !== 'undefined') {
  ensureGlobalListeners();
}

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [platform, setPlatform] = useState<ClientPlatform>('other');

  useEffect(() => {
    ensureGlobalListeners();
    setPlatform(detectPlatform());
    if (checkStandalone() && !sharedInstalled) {
      sharedInstalled = true;
    }

    const trigger = () => setTick((t) => t + 1);
    subscribers.add(trigger);
    return () => {
      subscribers.delete(trigger);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!sharedPrompt) return false;
    try {
      await sharedPrompt.prompt();
      const { outcome } = await sharedPrompt.userChoice;
      if (outcome === 'accepted') {
        sharedInstalled = true;
        sharedPrompt = null;
        notifySubscribers();
        return true;
      }
    } catch {
      // prompt failed or already consumed
    }
    return false;
  };

  const downloadWindowsShortcut = () => {
    if (typeof window === 'undefined') return;
    const url = window.location.origin + '/';
    const content = `[InternetShortcut]\r\nURL=${url}\r\nIconIndex=0\r\n`;
    const blob = new Blob([content], { type: 'application/internet-shortcut' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'NOVA Messenger.url';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 5000);
  };

  return {
    isInstallable: Boolean(sharedPrompt),
    isInstalled: sharedInstalled,
    platform,
    isIOS: platform === 'ios',
    install,
    downloadWindowsShortcut,
  };
}
