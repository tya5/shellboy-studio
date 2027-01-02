import { signal, type ReadonlySignal } from "@preact/signals-core";
import { createContext } from "preact";

/**
 * The one owner of what plays on the page (Studio issue 769): a start anywhere pauses the element that played, and takes
 * away the wish of a player that was still loading a new address to play on.
 */
export class Playback {
  private readonly current = signal<HTMLMediaElement>();
  private resuming: symbol | undefined;
  /** The list of a conversation keeps its row mounted. */
  readonly playing: ReadonlySignal<HTMLMediaElement | undefined> = this.current;

  started(element: HTMLMediaElement): void {
    this.resuming = undefined;
    const before = this.current.peek();
    this.current.value = element;
    if (before !== element) before?.pause();
  }

  stopped(element: HTMLMediaElement): void {
    if (this.current.peek() === element) this.current.value = undefined;
  }

  /** The player that was pressed last reads a new address, and plays on once that is there. */
  resumeLater(player: symbol): void { this.resuming = player; }

  /** Whether `player` is still the one pressed last; asked once. */
  resumes(player: symbol): boolean {
    const own = this.resuming === player;
    this.gaveUp(player);
    return own;
  }

  gaveUp(player: symbol): void { if (this.resuming === player) this.resuming = undefined; }
}

export const PlaybackOwner = createContext(new Playback());
