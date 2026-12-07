import { describe, expect, it } from "vitest";
import { ttlCache } from "./ttl-cache";

type Answer = { ok: boolean; n: number };
const ok = (answer: Answer) => answer.ok;

describe("ttlCache", () => {
  it("answers from the cache until the TTL passes, then loads again", async () => {
    let t = 1_000;
    const cache = ttlCache<string, Answer>(60_000, () => t);
    let loads = 0;
    const load = async () => ({ ok: true, n: ++loads });

    expect(await cache.get("a", load, ok)).toEqual({ ok: true, n: 1 });
    t += 59_999;
    expect(await cache.get("a", load, ok)).toEqual({ ok: true, n: 1 });
    t += 1;
    expect(await cache.get("a", load, ok)).toEqual({ ok: true, n: 2 });
  });

  it("does not cache an answer that keep refuses (a failed call)", async () => {
    const cache = ttlCache<string, Answer>(60_000, () => 0);
    let loads = 0;
    const load = async () => ({ ok: false, n: ++loads });

    await cache.get("a", load, ok);
    expect(await cache.get("a", load, ok)).toEqual({ ok: false, n: 2 });
  });

  it("keeps each key apart", async () => {
    const cache = ttlCache<number, Answer>(60_000, () => 0);
    expect(await cache.get(1, async () => ({ ok: true, n: 1 }), ok)).toEqual({ ok: true, n: 1 });
    expect(await cache.get(2, async () => ({ ok: true, n: 2 }), ok)).toEqual({ ok: true, n: 2 });
    expect(await cache.get(1, async () => ({ ok: true, n: 9 }), ok)).toEqual({ ok: true, n: 1 });
  });

  it("drops expired entries when it stores a new one", async () => {
    let t = 0;
    const cache = ttlCache<number, Answer>(60_000, () => t);
    await cache.get(1, async () => ({ ok: true, n: 1 }), ok);
    t = 60_000;
    await cache.get(2, async () => ({ ok: true, n: 2 }), ok);
    expect(cache.size()).toBe(1);
  });
});
