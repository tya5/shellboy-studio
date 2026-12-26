import { render } from "preact";
import { OverlayHost } from "../../system/components/OverlayHost";
import { Field } from "../../system/components/Field";
import { Picker } from "../../system/components/Picker";
import { WorkSheet } from "../../system/components/WorkSheet";
import "../../system/tokens/console.css";
import "../../system/tokens/light.css";
import "../../system/tokens/terminal.css";
import "../../system/components.css";
import "../../system/layout.css";
import { translator } from "../../../../ui-core/src/i18n";
const t = translator("en");

function checkOutline(field: HTMLInputElement, dialog: HTMLDialogElement) {
  field.focus();
  if (document.activeElement !== field) throw Error("Field did not receive native modal focus");
  const ring = field.closest<HTMLElement>(".form-field-root")!;
  const ink = getComputedStyle(ring);
  const extent = parseFloat(ink.outlineWidth) + parseFloat(ink.outlineOffset);
  if (ink.outlineStyle === "none" || !Number.isFinite(extent) || extent <= 0) throw Error("Focus outline is not painted");
  const box = ring.getBoundingClientRect();
  const clips = (value: string) => /^(auto|hidden|scroll|clip|overlay)$/.test(value);
  let tested = 0;
  for (let parent = ring.parentElement; parent; parent = parent.parentElement) {
    const css = getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    const left = bounds.left + parent.clientLeft;
    const top = bounds.top + parent.clientTop;
    const x = clips(css.overflowX), y = clips(css.overflowY);
    if (x || y) tested++;
    const epsilon = 0.5;
    if ((x && (box.left - extent < left - epsilon || box.right + extent > left + parent.clientWidth + epsilon))
      || (y && (box.top - extent < top - epsilon || box.bottom + extent > top + parent.clientHeight + epsilon))) {
      throw Error(`Focus outline is clipped by ${parent.className || parent.tagName}`);
    }
    if (parent === dialog) break; // Native top-layer dialog is no longer clipped by its outer DOM ancestors.
  }
  if (!tested) throw Error("No clipping ancestor was tested");
}

const fixture = document.querySelector<HTMLElement>("#fixture")!;
const result = document.querySelector<HTMLOutputElement>("#result")!;
const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.ds = theme;
const present = (node: HTMLElement | null): node is HTMLDialogElement => node instanceof HTMLDialogElement && node.matches(":modal") && !!node.querySelector("input");
function opened() {
  return new Promise<HTMLDialogElement>(resolve => {
    const observer = new MutationObserver(check);
    function check() {
      const node = fixture.querySelector<HTMLElement>("dialog[open]");
      if (present(node)) { observer.disconnect(); resolve(node); }
    }
    observer.observe(fixture, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    check();
  });
}

try {
  const mode = new URLSearchParams(location.search).get("mode");
  const close = () => undefined;
  const returnFocus = () => null;
  const field = <Field ariaLabel="Focused field" />;
  render(<OverlayHost>{mode === "picker"
    ? <Picker title="Picker results" t={t} cancel={{ label: "Cancel" }} chooseLabel="Choose" onClose={close} onChoose={close} returnFocus={returnFocus} results={field} choice={null} />
    : <WorkSheet t={t} open title="Edit tags" close={{}} onClose={close} getReturnFocusTarget={returnFocus}>{field}</WorkSheet>}
  </OverlayHost>, fixture);
  const dialog = await opened();
  if (dialog.parentElement !== fixture.querySelector("[data-overlay-root]")) throw Error("Dialog mounted outside the host");
  checkOutline(dialog.querySelector("input")!, dialog);
  result.value = "PASS";
} catch (error) {
  result.value = `FAIL: ${String(error)}`;
} finally {
  render(null, fixture);
}
