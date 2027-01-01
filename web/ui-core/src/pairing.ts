import { computed, signal } from "@preact/signals-core";
import { issuePairing, pairingHosts } from "../../data/src/pairing";

type Receipt = { host?: string; started: number };
/** `hosts` is absent until Studio has answered; an empty list is its answer. */
type State = { hosts?: string[]; links: Record<string, { url: string; expires: number }>; error?: string | undefined; pending?: ReadonlyMap<string | undefined, Receipt> };
type Event = { type: "start"; receipt: Receipt } | { type: "hosts"; receipt: Receipt; hosts: string[] }
  | { type: "link"; receipt: Receipt; link: Awaited<ReturnType<typeof issuePairing>> } | { type: "refused"; receipt: Receipt };
export function transitionPairing(state: State, event: Event): State {
  const key = event.receipt.host;
  if (event.type === "start") return { ...state, pending: new Map(state.pending).set(key, event.receipt) };
  if (state.pending?.get(key) !== event.receipt) return state;
  const pending = new Map(state.pending);
  pending.delete(key);
  if (event.type === "refused") return { ...state, error: "pair.error", pending };
  if (event.type === "hosts") return { ...state, hosts: event.hosts, error: undefined, pending };
  if (key === undefined) return state;
  return { ...state, links: { ...state.links, [key]: { url: event.link.url, expires: event.receipt.started + event.link.expires_in_seconds * 1000 } }, error: undefined, pending };
}

export class Pairing {
  private readonly state = signal<State>({ links: {} });
  readonly view = computed(() => this.state.value);
  constructor(private readonly now: () => number) {}
  private advance(event: Event) { this.state.value = transitionPairing(this.state.peek(), event); }
  async hosts() {
    const receipt = { started: this.now() };
    this.advance({ type: "start", receipt });
    try { this.advance({ type: "hosts", receipt, hosts: await pairingHosts() }); }
    catch { this.advance({ type: "refused", receipt }); }
  }
  async create(host: string) {
    const receipt = { host, started: this.now() };
    this.advance({ type: "start", receipt });
    try { this.advance({ type: "link", receipt, link: await issuePairing(host) }); }
    catch { this.advance({ type: "refused", receipt }); }
  }
}
