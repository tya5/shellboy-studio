import { batch, signal } from "@preact/signals-core";
import type { HomeChoice, HomeClient, HomeWrite, HomeWriteResult } from "./home-choice";

export class HomeSelection {
  readonly choice = signal<HomeChoice>();
  readonly starting = signal(false);
  readonly reading = signal(false);
  readonly failed = signal(false);
  readonly action = signal<{ write: HomeWrite; origin?: object; result?: HomeWriteResult }>();
  private generation = 0;
  private needsRead = false;

  constructor(private readonly client: HomeClient) {}

  private pending?: Promise<void>;

  read() {
    if (this.action.peek() && !this.action.peek()?.result) return Promise.resolve();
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
    if (this.action.peek() && !this.action.peek()?.result) return;
    if (this.needsRead) {
      await this.read();
      if (this.needsRead || this.action.peek() && !this.action.peek()?.result) return;
      const current = this.choice.peek();
      if (current && current.revision !== write.revision) {
        this.action.value = { write, origin, result: { kind: "refused", reason: "stale", current } };
        return;
      }
    }
    ++this.generation;
    this.reading.value = false;
    this.action.value = { write, origin };
    let result = await this.client.write(write);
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
      this.action.value = { write, origin, result };
      if (result.kind === "saved") { this.failed.value = false; this.choice.value = result.choice; saved?.(); }
      else if (result.kind === "refused" && result.reason === "stale") { this.failed.value = false; this.choice.value = result.current; }
      else if (result.kind === "observed" && result.read.kind === "read") { this.failed.value = false; this.choice.value = result.read.value; }
    });
  }
}
