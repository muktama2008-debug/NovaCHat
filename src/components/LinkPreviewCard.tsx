import { ExternalLink, Globe } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchLinkPreviewClient } from '../lib/api.ts';
import { isValidExternalUrl, type LinkPreviewData } from '../shared/types.ts';

const urlRegex = /(https?:\/\/[^\s<>"{}|\\^`[\]]{4,})/i;
const clientCache = new Map<string, LinkPreviewData | null>();

export function extractFirstUrl(text: string): string | null {
  const match = urlRegex.exec(text);
  if (!match?.[1]) return null;
  const cleaned = match[1].replace(/[.,;:!?)]+$/, '');
  return isValidExternalUrl(cleaned) ? cleaned : null;
}

export function LinkPreviewCard({ text }: { text: string }) {
  const targetUrl = extractFirstUrl(text);
  const [data, setData] = useState<LinkPreviewData | null>(() =>
    targetUrl ? clientCache.get(targetUrl) ?? null : null
  );
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!targetUrl) {
      setData(null);
      return;
    }
    if (clientCache.has(targetUrl)) {
      setData(clientCache.get(targetUrl) ?? null);
      return;
    }
    let active = true;
    setImgFailed(false);
    fetchLinkPreviewClient(targetUrl)
      .then((res) => {
        clientCache.set(targetUrl, res);
        if (active) setData(res);
      })
      .catch(() => {
        clientCache.set(targetUrl, null);
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [targetUrl]);

  if (!targetUrl || !data) return null;

  return (
    <a
      href={data.url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 block overflow-hidden rounded-xl border border-white/[0.1] bg-black/30 transition-colors hover:bg-black/45"
    >
      {data.imageUrl && !imgFailed && (
        <div className="h-32 w-full overflow-hidden bg-white/[0.04]">
          <img
            src={data.imageUrl}
            alt={data.title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      )}
      <div className="flex items-start gap-2.5 px-3 py-2">
        {(!data.imageUrl || imgFailed) && (
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] text-[#9ca3af]">
            <Globe className="h-4 w-4" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] text-[#9ca3af]">{data.siteName}</p>
          <p className="line-clamp-1 text-xs font-semibold text-white">{data.title}</p>
          {data.description && (
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#b4bac4]">
              {data.description}
            </p>
          )}
        </div>
        <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 text-[#6b7280]" />
      </div>
    </a>
  );
}
