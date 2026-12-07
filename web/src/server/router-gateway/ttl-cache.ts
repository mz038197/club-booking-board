/**
 * A small in-memory cache of router answers. An entry lives `ttlMs` from when it was stored.
 * Only answers that `keep` accepts are stored, so a failed router call is asked again next time.
 */
export function ttlCache<K, V>(ttlMs: number, now: () => number) {
  const entries = new Map<K, { value: V; until: number }>();
  return {
    /** The cached answer for `key`, else `load()`'s answer (stored when `keep` accepts it). */
    async get(key: K, load: () => Promise<V>, keep: (value: V) => boolean): Promise<V> {
      const cached = entries.get(key);
      if (cached && now() < cached.until) return cached.value;
      const value = await load();
      if (keep(value)) {
        const t = now();
        for (const [k, entry] of entries) if (t >= entry.until) entries.delete(k);
        entries.set(key, { value, until: t + ttlMs });
      }
      return value;
    },
    /** How many entries are stored (expired ones included until the next store). */
    size: () => entries.size,
  };
}
