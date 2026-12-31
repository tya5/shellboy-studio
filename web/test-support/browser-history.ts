/** One tab's history: entries in the page, `outside` before the first. A traversal is only asked for; the test delivers it. */
export class BrowserHistory {
  private entries: { state: unknown; hash: string }[];
  private at = 0;
  outside = false;
  /** Steps asked for and not delivered yet. */
  asked = 0;
  /** The browser refuses to keep state. */
  refuses = false;
  constructor(hash: string, private readonly arrived: () => void = () => {}) { this.entries = [{ state: null, hash }]; }
  get state() { return this.entries[this.at]!.state; }
  get hash() { return this.entries[this.at]!.hash; }
  pushState(state: unknown, _title: string, hash?: string | URL | null) { this.admit(); this.entries = [...this.entries.slice(0, ++this.at), { state, hash: String(hash ?? this.hash) }]; }
  replaceState(state: unknown, _title: string, hash?: string | URL | null) { this.admit(); this.entries[this.at] = { state, hash: String(hash ?? this.hash) }; }
  /** A link followed inside the page: the browser's own entry, without state. */
  follow(hash: string) { this.entries = [...this.entries.slice(0, ++this.at), { state: null, hash }]; this.arrived(); }
  private admit() { if (this.refuses) throw new DOMException("refused", "SecurityError"); }
  /** The address alone; the browser's notice of it comes with the next delivery. */
  replace(hash: string) { this.entries[this.at] = { state: null, hash }; }
  back() { this.asked++; }
  deliver() {
    this.at -= this.asked;
    this.asked = 0;
    if (this.at < 0) { this.at = 0; this.outside = true; return; }
    this.arrived();
  }
}
