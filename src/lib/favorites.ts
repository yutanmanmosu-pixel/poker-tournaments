// ★お気に入り。ログイン不要で端末（localStorage）に保存する。
// localStorage が使えない環境（プライベートモードや保存容量の超過など）でも画面が壊れないよう、失敗はすべて握りつぶし、
// そのページを開いているあいだはメモリ上で覚えておく

const STORAGE_KEY = 'poker-tournaments:favorites:v1';
const CHANGE_EVENT = 'poker-tournaments:favorites-changed';

let memory: Set<string> | null = null;

function readStorage(): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return null;
  }
}

export function readFavorites(): Set<string> {
  if (memory !== null) return new Set(memory);
  return readStorage() ?? new Set();
}

/** 保存できたら true。保存に失敗してもメモリ上では反映する */
export function writeFavorites(ids: ReadonlySet<string>): boolean {
  let saved = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    memory = null;
  } catch {
    saved = false;
    memory = new Set(ids);
  }
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // 通知できなくても保存は済んでいる
  }
  return saved;
}

export function toggleFavorite(id: string): Set<string> {
  const next = readFavorites();
  if (next.has(id)) next.delete(id);
  else next.add(id);
  writeFavorites(next);
  return next;
}

/** 同じページの別の部品や、別のタブで★が変わったときに呼ぶ。戻り値で購読をやめる */
export function onFavoritesChange(callback: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  try {
    window.addEventListener(CHANGE_EVENT, callback);
    window.addEventListener('storage', onStorage);
  } catch {
    return () => {};
  }
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener('storage', onStorage);
  };
}
