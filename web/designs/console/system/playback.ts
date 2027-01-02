import { signal, type ReadonlySignal } from "@preact/signals-core";
import { createContext } from "preact";

/** The one owner of what plays on the page (Studio issue 769): a start anywhere pauses the element that played. */
export class Playback {
  private readonly current = signal<HTMLMediaElement>();
  /** The list of a conversation keeps its row mounted. */
  readonly playing: ReadonlySignal<HTMLMediaElement | undefined> = this.current;

  started(element: HTMLMediaElement): void {
    const before = this.current.peek();
    this.current.value = element;
    if (before !== element) before?.pause();
  }

  stopped(element: HTMLMediaElement): void {
    if (this.current.peek() === element) this.current.value = undefined;
  }
}

export const PlaybackOwner = createContext(new Playback());
