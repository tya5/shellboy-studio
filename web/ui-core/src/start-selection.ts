import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals-core";
import { routeDocument } from "./arrangement";
import type { MessageKey } from "./i18n";
import type { Route } from "./route";
import type { ChoiceAnswer, ChoiceClient, ChoiceWrite } from "./studio-choice";

/** The App that opens when Studio starts. `title` names it where the App itself cannot be read. */
export type StartRecord = Readonly<{ version: 1; artifact_id: string; title: string }>;
export type StartChoice = { kind: "standard"; revision: "standard" } | { kind: "broken"; revision: string }
  | { kind: "kept"; revision: string; record: StartRecord };
export type StartClient = ChoiceClient<StartChoice, StartRecord>;

const same = (a: StartRecord, b: StartRecord) => a.artifact_id === b.artifact_id && a.title === b.title;

/** What the page knows of one data directory's choice. Another directory starts a new one; late answers reach only their own. */
class Held {
  readonly choice = signal<StartChoice>();
  /** What the newest read over the present connection found; nothing while it is out or the bridge is away. */
  readonly newest = signal<StartChoice | "failed">();
  readonly reading = signal(false);
  readonly failed = signal(false);
  readonly busy = signal(false);
  order = 0;
  connection = 0;
}

export class StartSelection {
  /**
   * This page load came without an address and has not gone anywhere yet, so the chosen App may open. Any navigation ends
   * it, the App's own included, and so does another data directory.
   */
  readonly starting = signal(false);
  /**
   * The document (arrangement key) this start opened, until the page goes elsewhere or to another data directory. No
   * person asked for it on this page, so showing it puts the focus on no control (the page stays where a loaded page starts).
   */
  readonly opened = signal<string>();
  private readonly held = computed(() => { void this.ownerKey.value; return new Held(); });
  readonly choice = computed(() => this.held.value.choice.value);
  /** What a start acts on. `choice` also keeps what an earlier read or a write confirmed, which Settings shows. */
  readonly newest = computed(() => this.held.value.newest.value);
  readonly reading = computed(() => this.held.value.reading.value);
  readonly failed = computed(() => this.held.value.failed.value);
  readonly busy = computed(() => this.held.value.busy.value);
  readonly record = computed(() => { const choice = this.choice.value; return choice?.kind === "kept" ? choice.record : undefined; });
  readonly close: () => void;

  /** `directory` is the bridge's, named by its hello before its Core connects. */
  constructor(private readonly client: StartClient, readonly directory: ReadonlySignal<string | undefined>,
    private readonly ownerKey: ReadonlySignal<string | undefined>) {
    let known: string | undefined;
    this.close = effect(() => {
      const next = ownerKey.value;
      if (known !== undefined && next !== undefined && next !== known) batch(() => { this.starting.value = false; this.opened.value = undefined; });
      known = next ?? known;
    });
  }

  /** The page goes to `route`: the intent ends, and so does what it opened unless that is still shown. */
  moved(route: Route): void {
    this.starting.value = false;
    if (this.opened.peek() !== routeDocument(route)) this.opened.value = undefined;
  }

  /** The launch this start asked for was answered: the App's own address takes the place of the asked one. */
  answered(asked: string, document: string): void { if (this.opened.peek() === asked) this.opened.value = document; }

  async read() {
    const held = this.held.peek(), directory = this.directory.peek();
    if (directory === undefined || held.busy.peek()) return;
    const order = ++held.order, connection = held.connection;
    batch(() => { held.reading.value = true; held.newest.value = undefined; });
    const answer = await this.client.read(directory);
    if (order !== held.order) return;
    batch(() => {
      held.reading.value = false;
      // The bridge serves another directory now: nothing was asked of this one, and its own hello is on the way.
      if (answer.kind === "refused" && answer.reason === "other_directory") { held.failed.value = false; return; }
      held.failed.value = answer.kind === "refused";
      if (answer.kind !== "refused") held.choice.value = answer;
      if (connection === held.connection) held.newest.value = answer.kind === "refused" ? "failed" : answer;
    });
  }

  /** The bridge went away: no start acts on what was read or asked before it came back. */
  away() {
    const held = this.held.peek();
    ++held.connection;
    held.newest.value = undefined;
  }

  keep(app: { name: string; title: string }) {
    return this.write({ version: 1, artifact_id: app.name, title: app.title.trim() || app.name });
  }
  reset() { return this.write(); }

  /** Writes once against the shown choice, and shows what is kept afterwards. Returns why it is not what was asked. */
  private async write(record?: StartRecord): Promise<MessageKey | undefined> {
    const held = this.held.peek(), directory = this.directory.peek(), revision = held.choice.peek()?.revision;
    if (directory === undefined || revision === undefined || held.busy.peek()) return;
    const write: ChoiceWrite<StartRecord> = record ? { kind: "keep", revision, record } : { kind: "reset", revision };
    ++held.order;
    batch(() => { held.busy.value = true; held.reading.value = false; });
    const answer = await this.client.write(directory, write);
    const found = await this.found(directory, answer);
    batch(() => {
      held.busy.value = false;
      if (found) { held.failed.value = false; held.choice.value = found; }
    });
    if (held !== this.held.peek() || found && (record ? found.kind === "kept" && same(found.record, record) : found.kind === "standard")) return;
    if (answer.kind === "unconfirmed") return "choice.unconfirmed";
    if (answer.kind === "refused" && answer.reason === "stale") return "start.changedElsewhere";
    return record ? "start.writeRefused" : "choice.resetRefused";
  }

  /** What is kept after a write, as far as it is known. A lost answer is asked about once. */
  private async found(directory: string, answer: ChoiceAnswer<StartChoice>): Promise<StartChoice | undefined> {
    if (answer.kind === "saved") return answer.choice;
    if (answer.kind === "refused") return answer.reason === "stale" ? answer.current : undefined;
    const read = await this.client.read(directory);
    return read.kind === "refused" ? undefined : read;
  }
}
