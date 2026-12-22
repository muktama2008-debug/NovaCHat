import { Users } from 'lucide-react';
import { getInitials } from '../lib/format.ts';

interface AvatarProps {
  name: string;
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  isGroup?: boolean;
  showPresence?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'h-7 w-7 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-16 w-16 text-xl',
};

const DOT_MAP = {
  xs: 'h-2 w-2 border',
  sm: 'h-2.5 w-2.5 border-[1.5px]',
  md: 'h-2.5 w-2.5 border-2',
  lg: 'h-3 w-3 border-2',
  xl: 'h-3.5 w-3.5 border-2',
};

export function Avatar({
  name,
  color = '#1E3A8A',
  size = 'md',
  isOnline = false,
  isGroup = false,
  showPresence = false,
  className = '',
}: AvatarProps) {
  return (
    <div className={`relative inline-flex shrink-0 select-none ${className}`}>
      <div
        className={`flex items-center justify-center rounded-full font-semibold tracking-wide text-white ${SIZE_MAP[size]}`}
        style={{ backgroundColor: color }}
        aria-hidden="true"
      >
        {isGroup ? (
          <Users className={size === 'xs' || size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
        ) : (
          getInitials(name)
        )}
      </div>
      {showPresence && isOnline && !isGroup && (
        <span
          className={`absolute right-0 bottom-0 rounded-full border-[#09090b] bg-[#22c55e] ${DOT_MAP[size]}`}
          aria-label="Online"
          title="Online"
        />
      )}
    </div>
  );
}
