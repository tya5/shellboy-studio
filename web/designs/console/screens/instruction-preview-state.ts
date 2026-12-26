import type { Outcome, OpError } from '../../../data/src';
import type { InstructionCursor, InstructionPage } from '../../../data/src/operations';

type Target = { thread: string; path: string; instance: string };
export type InstructionRead = Target & { revision: number; cursor?: InstructionCursor };
type Chunk = { text: string; previous?: Chunk };
export type InstructionPreviewState = { revision: number } & (
  | { kind: 'closed' }
  | { kind: 'loading'; read: InstructionRead; bytes?: number; chunks?: Chunk }
  | { kind: 'ready'; text: string }
  | { kind: 'refused'; error: OpError }
);
type Event = { type: 'open'; target: Target } | { type: 'close' }
  | { type: 'page'; read: InstructionRead; result: Outcome<InstructionPage> };

export const closedInstructionPreview: InstructionPreviewState = { kind: 'closed', revision: 0 };
const utf8 = new TextEncoder();

export function transitionInstructionPreview(state: InstructionPreviewState, event: Event): InstructionPreviewState {
  const { revision } = state;
  if (event.type === 'close') return { kind: 'closed', revision };
  if (event.type === 'open') return state.kind === 'closed'
    ? { kind: 'loading', revision: revision + 1, read: { ...event.target, revision: revision + 1 } } : state;
  if (state.kind !== 'loading') return state;
  const { read } = state;
  const received = event.read;
  if (received.revision !== read.revision || received.instance !== read.instance || received.thread !== read.thread || received.path !== read.path
    || received.cursor?.offset !== read.cursor?.offset || received.cursor?.hash !== read.cursor?.hash) return state;
  if (!event.result.ok) return { kind: 'refused', revision, error: event.result.error };
  const { text, offset, bytes, hash, next } = event.result.value;
  const end = offset + utf8.encode(text).byteLength;
  if (offset !== (read.cursor?.offset ?? 0) || (read.cursor && (bytes !== state.bytes || hash !== read.cursor.hash)) ||
      (next ? end <= offset || end >= bytes || next.offset !== end || next.hash !== hash : end !== bytes)) {
    return { kind: 'refused', revision, error: { kind: 'invalid_response', diagnosticText: 'Invalid instruction file page' } };
  }
  if (next) return { kind: 'loading', revision, read: { ...read, cursor: next }, bytes, chunks: { text, previous: state.chunks } };
  const parts = [text];
  for (let chunk = state.chunks; chunk; chunk = chunk.previous) parts.push(chunk.text);
  return { kind: 'ready', revision, text: parts.reverse().join('') };
}
