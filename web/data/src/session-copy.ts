import { signal } from "@preact/signals-core";

/**
 * A copy of what the person typed, in the tab's session storage, so that it survives a reload of that tab, best effort
 * (Studio #650). Page memory stays the only owner: the copy of a scope is read once, in the step that binds page memory
 * to that scope, and written after page memory changes. Scope is the owner-confirmed data directory, or the enrolled
 * endpoint and grant. Typing and Send never wait for the storage and are never refused by it.
 */
export interface CopyStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = "shellboy-studio.reload";
/** Serialized separately from the target so grant retirement can identify an endpoint without reading any values. */
export const enrolledCopyScope = (endpoint: string, grant: string) => JSON.stringify(["enrolled", endpoint, grant]);
const entryKey = (scope: string, target: string) => JSON.stringify([PREFIX, scope, target]);
/** The scope and target of one of our keys, or undefined for any other key of the storage. */
function parseKey(key: string): [scope: string, target: string] | undefined {
  if (!key.startsWith(`["${PREFIX}",`)) return undefined;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 3 && parts[0] === PREFIX && typeof parts[1] === "string" && typeof parts[2] === "string"
      ? [parts[1], parts[2]] : undefined;
  } catch { return undefined; }
}

export class SessionCopy {
  private ended = false;
  constructor(private readonly storage: () => CopyStorage | undefined) {}

  private keys(matches: (scope: string) => boolean = () => true): string[] {
    const storage = this.store();
    if (!storage) return [];
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i), parsed = key === null ? undefined : parseKey(key);
        if (parsed && matches(parsed[0])) keys.push(key!);
      }
      return keys;
    } catch { return []; }
  }
  private store(): CopyStorage | undefined {
    if (this.ended) return undefined;
    try { return this.storage(); } catch { return undefined; }
  }

  /** Every entry of a scope, by target. An entry that cannot be read is dropped alone. */
  read(scope: string): Map<string, unknown> {
    const entries = new Map<string, unknown>(), storage = this.store();
    if (!storage) return entries;
    for (const key of this.keys(candidate => candidate === scope)) {
      try {
        const raw = storage.getItem(key);
        if (raw !== null) { entries.set(parseKey(key)![1], JSON.parse(raw)); continue; }
      } catch { /* Dropped below. */ }
      this.remove(key);
    }
    return entries;
  }

  /**
   * Writes one target's copy, or removes it. When the write is refused, the old copy is removed if possible, so that
   * an older text comes back only when both fail. True when the storage now holds this value.
   */
  write(scope: string, target: string, value: unknown): boolean {
    const storage = this.store(), key = entryKey(scope, target);
    if (!storage) return false;
    if (value === undefined) return this.remove(key);
    try { storage.setItem(key, JSON.stringify(value)); return true; } catch { this.remove(key); return false; }
  }

  /** Retire the endpoint's enrolled copies, keeping only the grant just confirmed, if any. */
  retireGrants(endpoint: string, keep?: string): void {
    const prefix = JSON.stringify(["enrolled", endpoint]).slice(0, -1) + ",";
    const retained = keep === undefined ? undefined : enrolledCopyScope(endpoint, keep);
    for (const key of this.keys(scope => scope.startsWith(prefix) && scope !== retained)) this.remove(key);
  }
  /** The person signed out: every copy goes, and this page writes none again before it navigates away. */
  end(): void {
    for (const key of this.keys()) this.remove(key);
    this.ended = true;
  }

  private remove(key: string): boolean {
    try { this.store()?.removeItem(key); return true; } catch { return false; }
  }
}

/**
 * Keeps the copy of the one active scope equal to page memory, writing only the targets that changed. It is bound to a
 * scope by `activate`, in the step that restores that scope's copy; while the page's current scope is another one it
 * writes nothing, so leaving a scope never touches its copy.
 */
export class CopyMirror {
  private readonly scope = signal<string>();
  private written = new Map<string, string>();
  constructor(private readonly copy: SessionCopy) {}

  /** Binds the mirror to a scope and returns that scope's copy, to be restored into page memory in the same step. */
  activate(scope: string): Map<string, unknown> {
    const entries = this.copy.read(scope);
    this.written = new Map([...entries].map(([target, value]) => [target, JSON.stringify(value)]));
    this.scope.value = scope;
    return entries;
  }

  isActive(scope: string): boolean { return this.scope.value === scope; }

  /** Page memory of `scope` is now `values`; nothing is written unless `scope` is the activated one. */
  sync(scope: string | undefined, values: ReadonlyMap<string, unknown>): void {
    const active = this.scope.peek();
    if (active === undefined || scope !== active) return;
    for (const [target, value] of values) {
      const text = JSON.stringify(value);
      if (this.written.get(target) === text) continue;
      if (this.copy.write(active, target, value)) this.written.set(target, text);
      else this.written.delete(target);
    }
    for (const target of [...this.written.keys()]) {
      if (values.has(target)) continue;
      this.copy.write(active, target, undefined);
      this.written.delete(target);
    }
  }

  /** Page memory ends without the person (the page is disposed): the copy stays as it is for the next page. */
  suspend(): void {
    this.written = new Map();
    this.scope.value = undefined;
  }
}
