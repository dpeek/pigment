/** Conservative metadata allowance in addition to UTF-16 key storage and payload. */
export const RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES = 256;

type Entry<T> = {
  value: T;
  payloadBytes: number;
  accountedBytes: number;
};

function checkBytes(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${label} must be a nonnegative safe integer.`);
}

/**
 * Byte-budgeted, owning LRU cache. Each successful new retain transfers ownership
 * of that entry; an unsuccessful retain leaves the candidate with its caller.
 * Resources must not be shared under several independently owned cache keys.
 *
 * Publish the WHOLE current working set with setProtected before preparing any
 * resource. Pressure eviction cannot remove those keys, including keys admitted
 * after setProtected. Explicit delete/clear intentionally ignore protection.
 *
 * The budget includes GPU/resource payload, a fixed metadata allowance, and two
 * bytes per UTF-16 key code unit. This bounds retention even for empty payloads.
 * A zero budget is valid and disables retention.
 */
export class ResourceCache<T> {
  readonly budgetBytes: number;
  readonly #release: (value: T, key: string) => void;
  readonly #entries = new Map<string, Entry<T>>();
  #protected = new Set<string>();
  #payloadBytes = 0;
  #accountedBytes = 0;
  #evictions = 0;

  constructor(budgetBytes: number, release: (value: T, key: string) => void) {
    checkBytes(budgetBytes, "Resource cache budget");
    this.budgetBytes = budgetBytes;
    this.#release = release;
  }

  get size(): number {
    return this.#entries.size;
  }
  /** Owned resource bytes, excluding metadata/key accounting. */
  get payloadBytes(): number {
    return this.#payloadBytes;
  }
  /** Total retention charge; always <= budgetBytes. */
  get accountedBytes(): number {
    return this.#accountedBytes;
  }
  /** Pressure-driven evictions only; explicit delete and clear do not count. */
  get evictions(): number {
    return this.#evictions;
  }

  /** Read and mark an entry most recently used. */
  get(key: string): T | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  /** Read without affecting eviction order. */
  peek(key: string): T | undefined {
    return this.#entries.get(key)?.value;
  }

  /** Live entries in least- to most-recently-used order, without touching them. */
  *entries(): IterableIterator<[string, T]> {
    for (const [key, entry] of this.#entries) yield [key, entry.value];
  }

  /** Replace protection with a snapshot; subsequent caller mutations have no effect. */
  setProtected(keys: Iterable<string>): void {
    const protectedKeys = new Set<string>();
    for (const key of keys) {
      if (typeof key !== "string")
        throw new TypeError("Resource cache keys must be strings.");
      protectedKeys.add(key);
    }
    this.#protected = protectedKeys;
  }

  /**
   * Retain if the complete admission can fit. Insufficient evictable space or an
   * oversized candidate returns false WITHOUT changing the cache or its LRU order.
   * Repeating the same key/value/byte count is idempotent and touches the entry.
   * A different value at an existing key returns false; delete explicitly to replace.
   */
  retain(key: string, value: T, payloadBytes: number): boolean {
    if (typeof key !== "string")
      throw new TypeError("Resource cache keys must be strings.");
    checkBytes(payloadBytes, "Resource payload size");
    const existing = this.#entries.get(key);
    if (existing) {
      if (existing.value !== value) return false;
      if (existing.payloadBytes !== payloadBytes)
        throw new RangeError(
          "An owned resource cannot change its declared payload size.",
        );
      this.get(key);
      return true;
    }

    const metadataBytes = RESOURCE_CACHE_ENTRY_OVERHEAD_BYTES + key.length * 2;
    // Subtract first: payload + metadata could overflow safe-integer arithmetic.
    if (payloadBytes > this.budgetBytes - metadataBytes) return false;
    const accountedBytes = payloadBytes + metadataBytes;
    const needed = accountedBytes - (this.budgetBytes - this.#accountedBytes);
    const victims: [string, Entry<T>][] = [];
    let reclaimed = 0;
    if (needed > 0) {
      for (const [oldKey, entry] of this.#entries) {
        if (this.#protected.has(oldKey)) continue;
        victims.push([oldKey, entry]);
        reclaimed += entry.accountedBytes;
        if (reclaimed >= needed) break;
      }
      // Admission is transactional: discovering that the working set is pinned
      // must not evict a prefix of useful inactive resources and still fail.
      if (reclaimed < needed) return false;
    }

    for (const [oldKey, entry] of victims) this.#detach(oldKey, entry);
    this.#entries.set(key, { value, payloadBytes, accountedBytes });
    this.#payloadBytes += payloadBytes;
    this.#accountedBytes += accountedBytes;
    this.#evictions += victims.length;
    this.#releaseEntries(victims);
    return true;
  }

  /** Explicit invalidation, including a protected resource if requested. */
  delete(key: string): boolean {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    this.#detach(key, entry);
    this.#releaseEntries([[key, entry]]);
    return true;
  }

  /** Clear everything, or only values selected by the predicate (e.g. font data). */
  clear(predicate?: (value: T, key: string) => boolean): void {
    const victims: [string, Entry<T>][] = [];
    for (const [key, entry] of this.#entries) {
      if (!predicate || predicate(entry.value, key)) victims.push([key, entry]);
    }
    for (const [key, entry] of victims) this.#detach(key, entry);
    if (!predicate) this.#protected.clear();
    this.#releaseEntries(victims);
  }

  #detach(key: string, entry: Entry<T>): void {
    this.#entries.delete(key);
    this.#payloadBytes -= entry.payloadBytes;
    this.#accountedBytes -= entry.accountedBytes;
  }

  #releaseEntries(entries: readonly [string, Entry<T>][]): void {
    // Bookkeeping and ownership changes precede callbacks. Every victim is
    // released once even if one callback throws; the cache remains within budget.
    // A throwing callback propagates AFTER the operation has committed.
    const errors: unknown[] = [];
    for (const [key, entry] of entries) {
      try {
        this.#release(entry.value, key);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1)
      throw new AggregateError(
        errors,
        "Resource cache release callbacks failed.",
      );
  }
}
