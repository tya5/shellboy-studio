import { createContext, type JSX, type Ref } from "preact";
import { useContext } from "preact/hooks";

/**
 * The level of the next heading. Route content sits under the shell's one h1, so a page heading is an h2 and a typed Section under it
 * an h3 (the default). An owner whose place in the outline is shallower provides its own level: the Conversation inspector, which has no
 * page heading of its own, provides 2. Heading elements keep their tag-independent styling, so a level change never changes a look.
 */
export type Level = 2 | 3 | 4 | 5 | 6;
export const HeadingLevel = createContext<Level>(3);
export function Heading({ level, headingRef, ...props }: JSX.HTMLAttributes<HTMLHeadingElement> & { level?: Level; headingRef?: Ref<HTMLHeadingElement> }) {
  const inherited = useContext(HeadingLevel);
  const Tag = `h${level ?? inherited}` as "h3";
  return <Tag ref={headingRef} {...props} />;
}
