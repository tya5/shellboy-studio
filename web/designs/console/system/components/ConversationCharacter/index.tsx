import ask from '../../../../../app/public/characters/ask-24.svg?raw';
import error from '../../../../../app/public/characters/error-24.svg?raw';
import neutral from '../../../../../app/public/characters/neutral-24.svg?raw';
import thinking from '../../../../../app/public/characters/thinking-24.svg?raw';

export type CharacterTone = 'accent' | 'wait' | 'bad' | 'muted';

// One source per artwork: the tracked SVG's tile is left unfilled so the state token behind it shows,
// and its bubble (the artwork's only even-odd path) takes a theme fill from CSS.
const inline = (svg: string) => svg.slice(svg.indexOf('<rect'), svg.lastIndexOf('</svg>'))
  .replace(/ id="[^"]*"/g, '')
  .replace(/(<rect\b[^>]*?)fill="[^"]*"/, '$1fill="none"')
  .replace(/(<path\b[^>]*?)fill="[^"]*"([^>]*fill-rule="evenodd")/, '$1class="character-bubble"$2');
// Keep each dot in its own wrapper so its hop transform does not target an SVG root.
const dotPattern = /<circle\b[^>]*\/>/g;
const thinkingArt = inline(thinking);
const thinkingDots = thinkingArt.match(dotPattern) ?? [];
const artwork: Readonly<Record<string, string>> = { thinking: thinkingArt.replace(dotPattern, ''), ask: inline(ask), error: inline(error), neutral: inline(neutral) };

/** The root stays mounted across artwork, tone and running changes; only its attributes and inner art change. */
export function ConversationCharacter({ name, running, tone }: { name: string; running: boolean; tone: CharacterTone }) {
  const art = artwork[name] ? name : 'neutral';
  const dots = art === 'thinking';
  return <span class={dots ? 'character-status character-thinking' : 'character-status'} data-character={art} data-tone={tone}
    data-running={dots && running ? '' : undefined} aria-hidden="true">
    <svg viewBox="0 0 390 390" dangerouslySetInnerHTML={{ __html: artwork[art]! }} />
    {dots ? thinkingDots.map((dot, index) => <span key={index} class="character-dot-motion"><svg class="character-dot" viewBox="0 0 390 390" dangerouslySetInnerHTML={{ __html: dot }} /></span>) : null}
  </span>;
}
