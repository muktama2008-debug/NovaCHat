const BASE_TITLE = 'NOVA Messenger';

let dynamicFaviconLink: HTMLLinkElement | null = null;

function getOrCreateDynamicFaviconLink(): HTMLLinkElement | null {
  if (typeof document === 'undefined') return null;
  if (dynamicFaviconLink && document.head.contains(dynamicFaviconLink)) {
    return dynamicFaviconLink;
  }
  const existing = document.querySelector<HTMLLinkElement>(
    'link[rel="icon"][data-nova-dynamic="true"]'
  );
  if (existing) {
    dynamicFaviconLink = existing;
    return existing;
  }
  const link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/png';
  link.dataset.novaDynamic = 'true';
  dynamicFaviconLink = link;
  return link;
}

function renderFaviconBadgeDataUrl(unreadCount: number, muted: boolean): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Dark obsidian rounded base tile matching NOVA's icon
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.roundRect(4, 4, 56, 56, 14);
    ctx.fill();

    // Accent NOVA cube glyph
    ctx.fillStyle = '#4f8ef7';
    ctx.beginPath();
    ctx.moveTo(32, 13);
    ctx.lineTo(49, 22.5);
    ctx.lineTo(49, 41.5);
    ctx.lineTo(32, 51);
    ctx.lineTo(15, 41.5);
    ctx.lineTo(15, 22.5);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(15, 22.5);
    ctx.lineTo(32, 32);
    ctx.lineTo(49, 22.5);
    ctx.moveTo(32, 32);
    ctx.lineTo(32, 51);
    ctx.stroke();

    if (unreadCount > 0) {
      const label = unreadCount > 99 ? '99+' : String(unreadCount);
      const badgeW = label.length >= 3 ? 38 : label.length === 2 ? 32 : 26;
      const badgeH = 26;
      const bx = 64 - badgeW;
      const by = 0;

      ctx.fillStyle = muted ? '#71717a' : '#ef4444';
      ctx.beginPath();
      ctx.roundRect(bx, by, badgeW, badgeH, 13);
      ctx.fill();

      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + badgeW / 2, by + badgeH / 2 + 1);
    }

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function syncDocumentAndAppBadge(unreadCount: number, muted: boolean): void {
  if (typeof document === 'undefined') return;
  const count = Math.max(0, Math.floor(unreadCount));

  if (count > 0) {
    document.title = `(${count}) ${BASE_TITLE}`;
  } else {
    document.title = BASE_TITLE;
  }

  // Browser / OS Taskbar App Badging API (supported in Chromium Windows & Android PWAs)
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      if (count > 0 && typeof nav.setAppBadge === 'function') {
        void nav.setAppBadge(count).catch(() => {});
      } else if (count === 0 && typeof nav.clearAppBadge === 'function') {
        void nav.clearAppBadge().catch(() => {});
      }
    } catch {
      // ignore unsupported platform error
    }
  }

  // Tab & pinned shortcut favicon unread badge
  const link = getOrCreateDynamicFaviconLink();
  if (!link) return;
  if (count > 0 || muted) {
    const dataUrl = renderFaviconBadgeDataUrl(count, muted);
    if (dataUrl) {
      link.href = dataUrl;
      if (!document.head.contains(link)) {
        document.head.appendChild(link);
      }
      return;
    }
  }
  if (document.head.contains(link)) {
    link.remove();
  }
}

export function playIncomingMessageChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.055, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // ignore autoplay restriction
  }
}

export function isGlobalMuted(mutedUntil: number, now = Date.now()): boolean {
  if (mutedUntil === -1) return true;
  return mutedUntil > now;
}

export function formatMuteRemaining(
  mutedUntil: number,
  lang: 'en' | 'bn',
  now = Date.now()
): string | null {
  if (mutedUntil === 0) return null;
  if (mutedUntil === -1) {
    return lang === 'bn' ? 'আনমিউট না করা পর্যন্ত' : 'Until unmuted';
  }
  const diffMs = mutedUntil - now;
  if (diffMs <= 0) return null;
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) {
    return lang === 'bn' ? `${totalMins} মি.` : `${totalMins}m left`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (lang === 'bn') {
    return mins > 0 ? `${hours} ঘ. ${mins} মি.` : `${hours} ঘণ্টা`;
  }
  return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
}
