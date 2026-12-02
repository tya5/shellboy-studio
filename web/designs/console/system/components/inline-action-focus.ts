import { useLayoutEffect, useRef } from "preact/hooks";
import { returnFocusAfterCommit, visibleFocusTarget } from "../focus";

/** The surface owns return, separate from command admission. */
export function useInlineActionFocus(opener: () => HTMLElement | null, fallback: () => HTMLElement | null, dismissed: () => boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const current = useRef({ opener, fallback, dismissed });
  current.current = { opener, fallback, dismissed };
  useLayoutEffect(() => {
    const surface = panel.current;
    return () => {
      const focused = document.activeElement;
      if (!surface?.contains(focused)) return;
      const { opener, fallback, dismissed } = current.current;
      if (dismissed()) returnFocusAfterCommit(() => visibleFocusTarget(opener()) ?? fallback(), focused);
    };
  }, []);
  return panel;
}
