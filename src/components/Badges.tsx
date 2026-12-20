import { BADGE_CLASSES, type Badge } from '../lib/status.ts';

export function Badges({ badges }: { badges: Badge[] }) {
  if (badges.length === 0) return null;
  return (
    <ul class="flex flex-wrap gap-1" aria-label="状態">
      {badges.map((b) => (
        <li key={b.key} data-badge={b.key} class={`rounded px-1.5 py-0.5 text-xs font-bold ${BADGE_CLASSES[b.key]}`}>
          {b.label}
        </li>
      ))}
    </ul>
  );
}
