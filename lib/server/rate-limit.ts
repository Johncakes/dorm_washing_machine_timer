import "server-only";

/**
 * Counts events per key (a client address) over a sliding window. Holds at most
 * `maxKeys` keys and forgets the one least recently seen, so many addresses can't
 * grow it without bound.
 */
export class SlidingWindow {
  private readonly events = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 1000,
  ) {}

  private recent(key: string, now: number): number[] {
    return (this.events.get(key) ?? []).filter((at) => now - at < this.windowMs);
  }

  /** Whether `key` already used up its events in this window. */
  isFull(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.limit;
  }

  /** Records one event for `key`. Returns how many it has in the window now. */
  add(key: string, now = Date.now()): number {
    const events = [...this.recent(key, now), now];

    // Re-inserting moves the key to the end, so the first key is the least recently seen.
    this.events.delete(key);
    this.events.set(key, events);

    if (this.events.size > this.maxKeys) {
      const oldest = this.events.keys().next().value;

      if (oldest !== undefined) this.events.delete(oldest);
    }

    return events.length;
  }

  forget(key: string) {
    this.events.delete(key);
  }

  clear() {
    this.events.clear();
  }
}
