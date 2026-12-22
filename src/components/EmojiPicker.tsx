import data from '@emoji-mart/data';
import { Picker } from 'emoji-mart';
import { useEffect, useRef } from 'react';
import { useLanguage } from '../lib/i18n.tsx';
import type { LanguageCode } from '../shared/types.ts';

interface EmojiMartSelection {
  native?: string;
  id?: string;
  name?: string;
  shortcodes?: string;
}

const EMOJI_I18N: Record<LanguageCode, Record<string, unknown>> = {
  en: {
    search: 'Search emoji…',
    search_no_results_1: 'No matches',
    search_no_results_2: 'That emoji couldn’t be found',
    pick: 'Pick an emoji…',
    add_custom: 'Add custom emoji',
    categories: {
      activity: 'Activity',
      custom: 'Custom',
      flags: 'Flags',
      foods: 'Food & Drink',
      frequent: 'Frequently used',
      nature: 'Animals & Nature',
      objects: 'Objects',
      people: 'Smileys & People',
      places: 'Travel & Places',
      search: 'Search Results',
      symbols: 'Symbols',
    },
    categorieslabel: 'Emoji categories',
    skins: {
      choose: 'Choose default skin tone',
      1: 'Default',
      2: 'Light',
      3: 'Medium-Light',
      4: 'Medium',
      5: 'Medium-Dark',
      6: 'Dark',
    },
  },
  bn: {
    search: 'ইমোজি খুঁজুন…',
    search_no_results_1: 'কিছু পাওয়া যায়নি',
    search_no_results_2: 'এই ইমোজিটি খুঁজে পাওয়া যায়নি',
    pick: 'একটি ইমোজি বেছে নিন…',
    add_custom: 'কাস্টম ইমোজি যোগ করুন',
    categories: {
      activity: 'অ্যাক্টিভিটি',
      custom: 'কাস্টম',
      flags: 'পতাকা',
      foods: 'খাবার ও পানীয়',
      frequent: 'সম্প্রতি ব্যবহৃত',
      nature: 'প্রাণী ও প্রকৃতি',
      objects: 'বস্তু',
      people: 'হাসি ও মানুষ',
      places: 'ভ্রমণ ও স্থান',
      search: 'খোঁজার ফলাফল',
      symbols: 'প্রতীক',
    },
    categorieslabel: 'ইমোজি বিভাগ',
    skins: {
      choose: 'ডিফল্ট স্কিন টোন বেছে নিন',
      1: 'ডিফল্ট',
      2: 'হালকা',
      3: 'মাঝারি-হালকা',
      4: 'মাঝারি',
      5: 'মাঝারি-গাঢ়',
      6: 'গাঢ়',
    },
  },
};

export interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  /** Keep open for multi-emoji composing; close after selecting for reactions. */
  closeOnSelect?: boolean;
  /** 'popover' renders an elevated floating card; 'inline' fills its container (e.g. mobile bottom sheet). */
  variant?: 'popover' | 'inline';
  /** Popover positioning classes when variant === 'popover'. */
  className?: string;
  /** Optional ref of a toggle button to ignore inside outside-click dismissal. */
  ignoreRef?: React.RefObject<HTMLElement | null>;
}

export function EmojiPicker({
  onSelect,
  onClose,
  closeOnSelect = false,
  variant = 'popover',
  className = 'bottom-14 left-0',
  ignoreRef,
}: EmojiPickerProps) {
  const { lang } = useLanguage();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const onSelectRef = useRef(onSelect);
  const onCloseRef = useRef(onClose);
  const closeOnSelectRef = useRef(closeOnSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
    onCloseRef.current = onClose;
    closeOnSelectRef.current = closeOnSelect;
  }, [onSelect, onClose, closeOnSelect]);

  // Mount emoji-mart imperative web component (clean React 19 compatibility)
  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;

    const isInline = variant === 'inline';
    const picker = new Picker({
      data,
      theme: 'dark',
      locale: 'en',
      i18n: EMOJI_I18N[lang],
      set: 'native',
      autoFocus: !isInline,
      dynamicWidth: isInline,
      perLine: isInline ? 8 : 9,
      emojiSize: 22,
      emojiButtonSize: 34,
      emojiButtonRadius: '10px',
      emojiButtonColors: ['rgba(79, 142, 247, 0.22)'],
      maxFrequentRows: 2,
      navPosition: 'top',
      searchPosition: 'sticky',
      previewPosition: 'bottom',
      skinTonePosition: 'preview',
      onEmojiSelect: (selection: EmojiMartSelection) => {
        const native = selection?.native;
        if (!native) return;
        onSelectRef.current(native);
        if (closeOnSelectRef.current) {
          onCloseRef.current();
        }
      },
    }) as unknown as HTMLElement;

    host.innerHTML = '';
    host.appendChild(picker);

    return () => {
      host.innerHTML = '';
    };
  }, [lang, variant]);

  // Dismiss on outside click / Escape key (popover mode only; mobile sheet handles its own chrome)
  useEffect(() => {
    if (variant !== 'popover') return;

    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (wrapperRef.current?.contains(target)) return;
      if (ignoreRef?.current?.contains(target)) return;
      onCloseRef.current();
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    }

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [variant, ignoreRef]);

  if (variant === 'inline') {
    return (
      <div
        ref={wrapperRef}
        onClick={(e) => e.stopPropagation()}
        className="nova-emoji-inline w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#111114]"
      >
        <div ref={mountRef} className="w-full" />
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className={`animate-fade-in absolute z-50 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-white/[0.12] bg-[#111114] shadow-[0_24px_60px_rgba(0,0,0,0.68)] ${className}`}
    >
      <div ref={mountRef} />
    </div>
  );
}
