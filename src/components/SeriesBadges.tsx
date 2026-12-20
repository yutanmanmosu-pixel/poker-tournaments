// シリーズ詳細ページのバッジ。ビルド時の日時で描いたあと、閲覧時の日時で描き直す
import { useEffect, useState } from 'preact/hooks';
import { seriesBadges, type BadgeInput } from '../lib/status.ts';
import { Badges } from './Badges.tsx';

export default function SeriesBadges({ series, buildNow }: { series: BadgeInput; buildNow: number }) {
  const [now, setNow] = useState(buildNow);
  useEffect(() => setNow(Date.now()), []);
  return <Badges badges={seriesBadges(series, now)} />;
}
