import type { ComponentChildren } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { SchedulerContext } from "../../scheduler-context";
import { Button } from "../Button";
import "./style.css";

/** The prefix and the last component of a path (Studio issue 384). */
function splitPath(path: string): [string, string] {
  const split = Math.max(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
  return [path.slice(0, split), path.slice(split)];
}

/** A path in a row that is not a Settings value, shortened from its start so its last component stays in view (Studio issue 643). */
export function PathText({ path }: { path: string }) {
  const [prefix, last] = splitPath(path);
  return <span class="path-text"><span class="location-prefix">{prefix}</span><span class="location-suffix">{last}</span></span>;
}

export function LocationPath({ path, children }: { path: string; children: ComponentChildren }) {
  const [held, setHeld] = useState(false);
  const [hover, setHover] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const scheduler = useContext(SchedulerContext);
  const cancel = useRef<() => void>();
  const touchOpened = useRef(false);
  const stop = () => { cancel.current?.(); cancel.current = undefined; };
  useEffect(() => () => cancel.current?.(), []);
  const open = held || hover || expanded;
  const [prefix, last] = splitPath(path);
  return <div class="location-value">
    <Button variant="plain" class="location-path" aria-label={path} aria-expanded={open}
      onPointerEnter={e => { if (e.pointerType === "mouse") setHover(true); }}
      onPointerLeave={() => { stop(); setHover(false); }}
      onPointerDown={e => {
        touchOpened.current = false;
        if (e.pointerType === "touch") cancel.current = scheduler.timeout(() => { touchOpened.current = true; setHeld(true); }, 450);
      }}
      onPointerUp={stop} onPointerCancel={stop}
      onContextMenu={e => { e.preventDefault(); setHeld(true); }}
      onClick={() => {
        if (touchOpened.current) { touchOpened.current = false; return; }
        if (held) setHeld(false); else setExpanded(!expanded);
      }}
      onKeyDown={e => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setHeld(false); setHover(false); setExpanded(false); } }}>
      {open ? <span class="location-full">{path}</span> : <><span class="location-prefix">{prefix}</span><span class="location-suffix">{last}</span></>}
    </Button>
    <div class="location-actions">{children}</div>
  </div>;
}
