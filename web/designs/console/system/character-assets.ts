// Bundle the approved SVGs; no new bridge route or external image host.
import neutral from '../../../app/public/characters/neutral-24.svg?url&no-inline';
import empty from '../../../app/public/characters/neutral-master.svg?url&no-inline';

export const characterAssets: Readonly<Record<string, string>> = { neutral };
export const emptyCharacterAsset = empty;
