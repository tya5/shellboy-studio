import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";
import type { MessageKey } from "./i18n";
import type { HomeChoice, HomeClient, HomeWrite, HomeWriteResult } from "./home-choice";

/** What the page knows of one data directory's Home. Another directory starts a new one; late answers reach only their own. */
class Held {
  readonly choice = signal<HomeChoice>();
  readonly reading = signal(false);
  readonly failed = signal(false);
  readonly action = signal<{ kind: HomeWrite["kind"]; origin?: object; busy: boolean; feedback?: MessageKey }>();
  generation = 0;
  needsRead = false;
  pending?: Promise<void>;
}

export class HomeSelection {
  readonly starting = signal(false);
  private readonly held = computed(() => { void this.directory.value; return new Held(); });
  readonly choice = computed(() => this.held.value.choice.value);
  readonly reading = computed(() => this.held.value.reading.value);
  readonly failed = computed(() => this.held.value.failed.value);
  readonly action = computed(() => this.held.value.action.value);

  /** `directory` is the bridge's, named by its hello before its Core connects. */
  constructor(private readonly client: HomeClient, readonly directory: ReadonlySignal<string | undefined>) {}

  read() {
    const held = this.held.peek();
    return held.action.peek()?.busy ? Promise.resolve() : this.readCurrent(held);
  }

  private readCurrent(held: Held) {
    return held.pending ??= this.readChoice(held).finally(() => { held.pending = undefined; });
  }

  private async readChoice(held: Held) {
    const generation = ++held.generation;
    held.reading.value = true;
    const result = await this.client.read();
    if (generation !== held.generation) return;
    batch(() => {
      held.failed.value = result.kind === "refused";
      held.needsRead = result.kind === "refused";
      if (result.kind === "read") held.choice.value = result.value;
      held.reading.value = false;
    });
  }

  async write(write: HomeWrite, saved?: () => void, origin?: object) {
    const held = this.held.peek();
    if (held.action.peek()?.busy) return;
    const action = { kind: write.kind, origin };
    held.action.value = { ...action, busy: true };
    let result = await this.apply(held, write);
    if (result.kind === "observed") {
      held.needsRead = result.read.kind === "refused";
      if (write.kind === "keep" && result.read.kind === "read" && result.read.value.kind === "kept") {
        const { record } = result.read.value;
        const expected = write.record;
        if (record.slug === expected.slug && record.digest === expected.digest && record.source === expected.source
          && record.schedule_thread_id === expected.schedule_thread_id) result = { kind: "saved", choice: result.read.value };
      }
    }
    const found = result.kind === "refused" && result.reason === "stale" ? result.current
      : result.kind === "observed" && result.read.kind === "read" ? result.read.value : undefined;
    // Another device restored the standard screen first: this Reset has reached its aim.
    if (write.kind === "reset" && found?.kind === "standard") result = { kind: "saved", choice: found };
    batch(() => {
      const feedback = result.kind === "refused" ? result.reason === "stale" ? result.current.kind === "kept" ? "home.choiceChanged" : "home.changedElsewhere" : write.kind === "reset" ? "home.resetRefused" : "home.writeRefused"
        : result.kind === "observed" ? result.read.kind === "read" ? "home.unconfirmed" : "home.readFailed" : undefined;
      held.action.value = { ...action, busy: false, feedback };
      if (result.kind === "saved") { held.failed.value = false; held.choice.value = result.choice; if (held === this.held.peek()) saved?.(); }
      else if (found) { held.failed.value = false; held.choice.value = found; }
    });
  }

  private async apply(held: Held, write: HomeWrite): Promise<HomeWriteResult> {
    if (held.needsRead) {
      await this.readCurrent(held);
      if (held.needsRead) return { kind: "refused", reason: "unavailable" };
      const current = held.choice.peek();
      if (current && current.revision !== write.revision) return { kind: "refused", reason: "stale", current };
    }
    ++held.generation;
    held.reading.value = false;
    return this.client.write(write);
  }
}
