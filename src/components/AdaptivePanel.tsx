import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

interface AdaptivePanelProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}

/**
 * Enforces the PRD "no modal popup dialogs" rule:
 * - On desktop/tablet (>=768px): non-intrusive right-side slide-over drawer.
 * - On mobile (<768px): rounded-top drag-handle bottom sheet.
 */
export function AdaptivePanel({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  widthClass = 'md:w-[400px]',
}: AdaptivePanelProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:flex-row md:justify-end"
      role="region"
      aria-label={title}
    >
      {/* Subtle scrim for outside dismissal */}
      <button
        type="button"
        aria-label="Close panel"
        className="animate-fade-in absolute inset-0 bg-black/55 backdrop-blur-[2px] cursor-default"
        onClick={onClose}
      />

      {/* Mobile bottom sheet / Desktop right slide-over */}
      <div
        className={`relative z-10 flex max-h-[88vh] w-full flex-col rounded-t-3xl border-t border-white/10 bg-[#0d0d11] text-[#f5f5f7] animate-slide-up md:h-full md:max-h-full ${widthClass} md:rounded-none md:border-t-0 md:border-l md:animate-slide-in-right`}
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-3 pb-1 md:hidden">
          <span className="h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-white">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 truncate text-xs text-[#9ca3af]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9ca3af] transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {/* Optional pinned footer */}
        {footer && (
          <div className="border-t border-white/[0.08] bg-[#0d0d11] px-5 py-3.5 pb-safe">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
