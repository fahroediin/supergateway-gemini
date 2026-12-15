// Runs each AI Studio call at most once, keyed by its turn id. The browser
// extension can ask twice for one call: Chrome stops its service worker when
// a request takes over 30 s, and the extension then asks again. The second
// request gets the first one's result, or waits for the same run.
//
// A run that throws is forgotten, so the extension can try it again: a throw
// means Snowgate could not run the tool, not that the tool failed (a failed
// tool is an answer with an error in it).

// Enough for a long session; the oldest results leave first.
const MAX_KEPT = 500;

export class OnceByTurn<T> {
  readonly #results = new Map<string, Promise<T>>();

  run(key: string, work: () => Promise<T>): Promise<T> {
    const kept = this.#results.get(key);
    if (kept) return kept;
    const result = work();
    this.#results.set(key, result);
    result.catch(() => this.#results.delete(key));
    if (this.#results.size > MAX_KEPT) {
      const oldest = this.#results.keys().next().value;
      if (oldest !== undefined) this.#results.delete(oldest);
    }
    return result;
  }
}
