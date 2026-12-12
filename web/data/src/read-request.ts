export interface Receipt<W> { readonly work: W }

export function start<W>(work: W): Receipt<W> { return { work }; }

export function supersede<W>(slot: Receipt<W> | undefined, work: W) {
  return { current: start(work), retired: slot };
}

export function cancel<W>(slot: Receipt<W> | undefined) { return { current: undefined, retired: slot }; }

export function settles<W>(slot: Receipt<W> | undefined, receipt: Receipt<W>): boolean { return slot === receipt; }
