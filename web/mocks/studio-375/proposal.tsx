import { useRef, useState } from "preact/hooks";
import type { AppModel } from "../../ui-core/src";
import { CorePathPicker } from "../../designs/console/screens/CorePathPicker";
import { Button } from "../../designs/console/system/components/Button";
import { Field } from "../../designs/console/system/components/Field";
import { OverlayHost } from "../../designs/console/system/components/OverlayHost";
import { WorkSheet } from "../../designs/console/system/components/WorkSheet";

export function LaunchPreview({ model, show, openHref, closeHref, onOpen }: { model: AppModel; show: boolean; openHref: string; closeHref: string; onOpen(repo: string, view: string): void }) {
  const [repo, setRepo] = useState("/work/studio");
  const [view, setView] = useState("overview");
  const [label, setLabel] = useState("");
  const [browse, setBrowse] = useState(false);
  const browseButton = useRef<HTMLButtonElement>(null);
  const close = () => { location.href = closeHref; };
  return <OverlayHost>
    <Button variant="ghost" href={openHref}>Open with parameters</Button>
    {show && <WorkSheet open title="Open Repository board" close={{ label: "Close" }} onClose={close} getReturnFocusTarget={() => null}>
      <form onSubmit={event => { event.preventDefault(); if (repo.startsWith("/")) onOpen(repo, view); }}>
        <div class="mock-params-field"><Field required label="Repository" value={repo} onInput={event => setRepo(event.currentTarget.value)} />
          <Button variant="ghost" type="button" buttonRef={browseButton} onClick={() => setBrowse(true)}>Browse folders</Button></div>
        <div class="mock-params-field"><Field as="select" label="View" value={view} options={[{ value: "overview", label: "Overview" }, { value: "checks", label: "Checks" }]} onSelectChange={setView} /></div>
        <div class="mock-params-field"><Field label="Label (optional)" value={label} onInput={event => setLabel(event.currentTarget.value)} /></div>
        <p class="muted caption">Values are included in the bookmark. Do not enter secrets.</p>
        <div class="work-sheet-actions"><Button variant="ghost" type="button" onClick={close}>Cancel</Button><Button variant="primary" type="submit" disabled={!repo.startsWith("/")}>Open</Button></div>
      </form>
    </WorkSheet>}
    {browse && <CorePathPicker model={model} kind="folder" initial={repo} onChoose={choice => setRepo(choice.path)} onClose={() => setBrowse(false)} returnFocus={() => browseButton.current} />}
  </OverlayHost>;
}
