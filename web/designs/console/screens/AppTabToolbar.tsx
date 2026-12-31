import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppModel, OpenApp } from "../../../ui-core/src";
import { appTabName } from "../../../ui-core/src/apps";
import { standalonePath } from "../../../ui-core/src/app-launch-route";
import { Button, IconButton } from "../system/components/Button";
import { isLayerEscape } from "../system/components/OverlayHost";
import { PhoneSectionOpener } from "../system/components/SectionNav";
import { running } from "../system/connection-status";

export function AppTabToolbar({ model, tab }: { model: AppModel; tab: OpenApp }) {
  const t = model.t.value;
  const phoneOpener = useContext(PhoneSectionOpener);
  const leading = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  const text = appTabName(tab);
  useLayoutEffect(() => {
    const row = bar.current!, label = title.current!, buttons = actions.current!;
    const measure = () => {
      const css = getComputedStyle(row);
      const opener = leading.current;
      const available = row.clientWidth - parseFloat(css.paddingInlineStart) - parseFloat(css.paddingInlineEnd) - parseFloat(css.columnGap) - (opener ? opener.offsetWidth + parseFloat(css.columnGap) : 0);
      const gap = parseFloat(getComputedStyle(buttons).gap);
      const inlineWidth = [...buttons.children].reduce((sum, child) => sum + (child as HTMLElement).scrollWidth, 0) + gap * (buttons.children.length - 1);
      setCompact(matchMedia("(max-width: 620px)").matches && label.scrollWidth + inlineWidth > available);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(buttons);
    return () => observer.disconnect();
  }, [text, t, Boolean(phoneOpener)]);
  return <div ref={bar} data-keyboard-layer={compact && open || undefined} class={`apps-toolbar${compact ? " apps-toolbar-compact" : ""}${phoneOpener ? " secnav-toolbar" : ""}`} onFocusOut={e => { if (!bar.current?.contains(e.relatedTarget as Node)) setOpen(false); }}
    onKeyDown={e => { if (compact && open && isLayerEscape(e)) { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    {phoneOpener && <span class="secnav-leading" ref={leading}>{phoneOpener}</span>}<strong ref={title}>{text}</strong>
    {compact && <IconButton buttonRef={trigger} glyph="nav.more" label={t("apps.tabActions")} aria-expanded={open} onClick={() => setOpen(!open)} />}
    <div ref={actions} class={`apps-tab-actions${compact && !open ? " apps-tab-actions-closed" : ""}`}>
      <div class="band"><Button variant="ghost" state={tab.reloading ? running(t("activity.actionPending")) : undefined} onClick={() => { if (compact) trigger.current?.focus(); setOpen(false); void model.apps.reload(tab.id); }}>{t(tab.launch ? "apps.reopenTab" : "apps.reloadTab")}</Button></div>
      {!tab.launchRefusal && <Button variant="ghost" href={standalonePath(tab)} target="_blank" rel="noopener" onClick={() => { if (compact) trigger.current?.focus(); setOpen(false); }}>{t("apps.openStandalone")}</Button>}
    </div>
  </div>;
}
