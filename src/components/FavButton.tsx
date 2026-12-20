interface FavButtonProps {
  active: boolean;
  onToggle: () => void;
  name: string;
  /** 詳細ページでは文字付きのボタンにする */
  withLabel?: boolean;
}

export function FavButton({ active, onToggle, name, withLabel = false }: FavButtonProps) {
  const label = active ? `${name} をお気に入りから外す` : `${name} をお気に入りに追加`;
  if (withLabel) {
    return (
      <button
        type="button"
        aria-pressed={active}
        onClick={onToggle}
        class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:bg-slate-100"
      >
        <span aria-hidden="true" class={`text-lg ${active ? 'text-amber-600' : 'text-slate-500'}`}>
          {active ? '★' : '☆'}
        </span>
        {active ? 'お気に入りに追加済み' : 'お気に入りに追加'}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onToggle}
      class="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none hover:bg-slate-100"
    >
      <span aria-hidden="true" class={active ? 'text-amber-600' : 'text-slate-500'}>
        {active ? '★' : '☆'}
      </span>
    </button>
  );
}
