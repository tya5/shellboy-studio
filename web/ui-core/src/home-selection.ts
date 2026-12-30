import { batch, signal } from "@preact/signals-core";
import type { MessageKey } from "./i18n";
import type { HomeChoice, HomeClient, HomeWrite, HomeWriteResult } from "./home-choice";

export class HomeSelection {
  readonly choice = signal<HomeChoice>();
  readonly starting = signal(false);
  readonly reading = signal(false);
  readonly failed = signal(false);
  readonly action = signal<{ kind: HomeWrite["kind"]; origin?: object; busy: boolean; feedback?: MessageKey }>();
  private generation = 0;
  private needsRead = false;
  private pending?: Promise<void>;

  constructor(private readonly client: HomeClient) {}

  read() {
    return this.action.peek()?.busy ? Promise.resolve() : this.readCurrent();
  }

  private readCurrent() {
    return this.pending ??= this.readChoice().finally(() => { this.pending = undefined; });
  }

  private async readChoice() {
    const generation = ++this.generation;
    this.reading.value = true;
    const result = await this.client.read();
    if (generation !== this.generation) return;
    batch(() => {
      this.failed.value = result.kind === "refused";
      this.needsRead = result.kind === "refused";
      if (result.kind === "read") this.choice.value = result.value;
      this.reading.value = false;
    });
  }

  async write(write: HomeWrite, saved?: () => void, origin?: object) {
    if (this.action.peek()?.busy) return;
    const action = { kind: write.kind, origin };
    this.action.value = { ...action, busy: true };
    let result = await this.apply(write);
    if (result.kind === "observed") {
      this.needsRead = result.read.kind === "refused";
      if (write.kind === "keep" && result.read.kind === "read" && result.read.value.kind === "kept") {
        const { record } = result.read.value;
        const expected = write.record;
        if (record.slug === expected.slug && record.digest === expected.digest && record.source === expected.source
          && record.schedule_thread_id === expected.schedule_thread_id) result = { kind: "saved", choice: result.read.value };
      }
    }
    batch(() => {
      const feedback = result.kind === "refused" ? result.reason === "stale" ? "home.choiceChanged" : write.kind === "reset" ? "home.resetRefused" : "home.writeRefused"
        : result.kind === "observed" ? result.read.kind === "read" ? "home.unconfirmed" : "home.readFailed" : undefined;
      this.action.value = { ...action, busy: false, feedback };
      if (result.kind === "saved") { this.failed.value = false; this.choice.value = result.choice; saved?.(); }
      else if (result.kind === "refused" && result.reason === "stale") { this.failed.value = false; this.choice.value = result.current; }
      else if (result.kind === "observed" && result.read.kind === "read") { this.failed.value = false; this.choice.value = result.read.value; }
    });
  }

  private async apply(write: HomeWrite): Promise<HomeWriteResult> {
    if (this.needsRead) {
      await this.readCurrent();
      if (this.needsRead) return { kind: "refused", reason: "unavailable" };
      const current = this.choice.peek();
      if (current && current.revision !== write.revision) return { kind: "refused", reason: "stale", current };
    }
    ++this.generation;
    this.reading.value = false;
    return this.client.write(write);
  }
}
