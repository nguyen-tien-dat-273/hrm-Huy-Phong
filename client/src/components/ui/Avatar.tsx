import { getInitials } from '@/lib/utils';

interface AvatarProps {
  name: string;
  url?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function Avatar({ name, url, size = 'md' }: AvatarProps) {
  const sizes = {
    xs: 'w-6 h-6 text-[11px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-14 h-14 text-lg',
  };

  const ring = {
    xs: '',
    sm: '',
    md: 'ring-2 ring-white',
    lg: 'ring-2 ring-white shadow-card',
  };

  const hash = name.split('').reduce((a, b) => a + b.charCodeAt(0), 0);
  const colors = [
    'bg-[#2563eb]',
    'bg-[#059669]',
    'bg-[#d97706]',
    'bg-[#e11d48]',
    'bg-[#7c3aed]',
    'bg-[#0891b2]',
  ];
  const color = colors[hash % colors.length];

  if (url) {
    return <img src={url} alt={name} className={`${sizes[size]} ${ring[size]} rounded-full object-cover`} />;
  }

  return (
    <div className={`${sizes[size]} ${ring[size]} ${color} rounded-full flex items-center justify-center text-white font-semibold flex-shrink-0`}>
      {getInitials(name)}
    </div>
  );
}
