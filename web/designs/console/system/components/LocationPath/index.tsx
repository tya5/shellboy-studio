import type { ComponentChildren } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { SchedulerContext } from "../../scheduler-context";
import { Button } from "../Button";
import "./style.css";

export function LocationPath({ path, children }: { path: string; children: ComponentChildren }) {
  const [held, setHeld] = useState(false);
  const [hover, setHover] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const scheduler = useContext(SchedulerContext);
  const cancel = useRef<() => void>();
  const touchOpened = useRef(false);
  const stop = () => { cancel.current?.(); cancel.current = undefined; };
  useEffect(() => () => cancel.current?.(), []);
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const split = Math.max(0, separator);
  const open = held || hover || expanded;
  return <div class="location-value">
    <Button variant="ghost" class="location-path" aria-label={path} aria-expanded={open}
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
      {open ? <span class="location-full">{path}</span> : <><span class="location-prefix">{path.slice(0, split)}</span><span class="location-suffix">{path.slice(split)}</span></>}
    </Button>
    <div class="location-actions">{children}</div>
  </div>;
}
