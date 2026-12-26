import type { Cancel } from "./operations";

/** Page-level admission only. The shared list demands own cancellation and coalescing. */
export class TreeReadAdmission {
  private background = false;
  private foreground = 0;
  private readonly waiting = new Map<Cancel, (foreground: boolean) => void>();
  private readonly promoted = new WeakSet<Cancel>();

  promote(cancel: Cancel): void {
    this.promoted.add(cancel);
    const grant = this.waiting.get(cancel);
    if (!grant) return;
    this.waiting.delete(cancel);
    grant(true);
  }

  async read<T>(priority: boolean, cancel: Cancel, send: () => Promise<T>): Promise<T | undefined> {
    if (cancel.cancelled) return;
    const start = (foreground: boolean) => {
      if (foreground) this.foreground++;
      else this.background = true;
      return (async () => {
        try { if (!cancel.cancelled) return await send(); }
        finally {
          if (foreground) this.foreground--;
          else this.background = false;
          this.advance();
        }
      })();
    };
    if (priority || this.promoted.has(cancel)) return start(true);
    return new Promise(resolve => {
      const off = cancel.add(() => { this.waiting.delete(cancel); resolve(undefined); });
      this.waiting.set(cancel, foreground => { off(); resolve(start(foreground)); });
      this.advance();
    });
  }

  private advance(): void {
    if (this.background || this.foreground) return;
    const next = this.waiting.entries().next().value;
    if (!next) return;
    this.waiting.delete(next[0]);
    next[1](false);
  }
}
