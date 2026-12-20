import type { ComponentChildren } from 'preact';

interface ChipProps {
  pressed: boolean;
  onClick: () => void;
  children: ComponentChildren;
  /** 地域の色などの小さな丸 */
  color?: string;
}

/** 押すと選択・解除が切り替わるチップ */
export function Chip({ pressed, onClick, children, color }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      class={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors ${
        pressed ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
      }`}
    >
      {color && (
        <span aria-hidden="true" class="inline-block size-2.5 rounded-full ring-1 ring-white" style={{ backgroundColor: color }} />
      )}
      {children}
    </button>
  );
}
