// シリーズ詳細ページの★ボタン
import { useEffect, useState } from 'preact/hooks';
import { onFavoritesChange, readFavorites, toggleFavorite } from '../lib/favorites.ts';
import { FavButton } from './FavButton.tsx';

export default function FavIsland({ seriesId, name }: { seriesId: string; name: string }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const sync = () => setActive(readFavorites().has(seriesId));
    sync();
    return onFavoritesChange(sync);
  }, [seriesId]);
  return <FavButton active={active} name={name} withLabel onToggle={() => setActive(toggleFavorite(seriesId).has(seriesId))} />;
}
