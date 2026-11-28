import { render } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { PanelSection } from "../../screens/PanelSection";
import { Button } from "../../system/components/Button";
import { Icon } from "../../system/components/Icon";
import { KeyValue } from "../../system/components/KeyValue";
import { ListRow } from "../../system/components/ListRow";
import { PanelTabs } from "../../system/components/PanelTabs";
import { PanelPage } from "../../system/components/PanelTabs/PanelPage";
import { WorkSheet } from "../../system/components/WorkSheet";
import "../../system/tokens/console.css";
import "../../system/tokens/light.css";
import "../../system/components.css";
import "../../system/layout.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.ds = params.get("theme") === "light" ? "light" : "console";
const commands = [
  { id: "workspace-summary", name: "Workspace summary", command: "./scripts/workspace-summary", timeout: "250 ms" },
  { id: "project-notes", name: "Project notes", command: "./scripts/project-notes", timeout: "500 ms" },
];
const context = params.get("state") === "empty" ? [] : commands;
const groups = [
  { label: "Running", rows: [] },
  { label: "Pending", rows: [] },
  { label: "Services", rows: [] },
  { label: "Schedules", rows: [] },
  { label: "Context commands", rows: context },
];
const tabs = [{ id: "work", label: "Activity", icon: "panel.work" }] as const;

function ActivityMock() {
  const phone = matchMedia("(max-width: 1179px)").matches;
  const [open, setOpen] = useState(true);
  const [detail, setDetail] = useState<(typeof commands)[number]>();
  const opener = useRef<HTMLButtonElement>();
  const back = useRef<HTMLButtonElement>(null);
  const showActivity = useRef<HTMLButtonElement>(null);
  const restoring = useRef(false);
  useLayoutEffect(() => {
    if (detail) back.current?.focus();
    else if (restoring.current) {
      restoring.current = false;
      opener.current?.focus();
    }
  }, [detail]);
  const panel = <aside class="details" aria-label="Thread panel" data-panel-root="" data-phone-panel={phone || undefined}>
    <PanelTabs label="Thread panel" items={tabs} selected="work" placement={phone ? "sheet" : "dock"} onSelect={() => {}} />
    <div class="panel-pages">
      <PanelPage id="work" hidden={false}>
        <div class="panel-list-frame" hidden={!!detail}>
          <div class="panel-list" data-panel-list="work">
            {groups.map(({ label, rows }) => <PanelSection key={label} label={label} count={rows.length}
              resource={{ value: rows, loading: false, stale: false }} loadingLabel="Loading" emptyLabel="None">
              {rows.map(row => <ListRow key={row.id} id={row.id} title={row.name} onSelect={button => { opener.current = button; setDetail(row); }} />)}
            </PanelSection>)}
          </div>
        </div>
        {detail ? <section class="panel-detail" data-panel-detail="">
          <div class="panel-detail-head">
            <Button buttonRef={back} variant="ghost" aria-label="Back to Activity" data-panel-back onClick={() => { restoring.current = true; setDetail(undefined); }}>
              <Icon role="panel.back" size="small" />Activity
            </Button>
            <h3>Context command</h3>
          </div>
          <h3>{detail.name}</h3>
          <KeyValue rows={[{ key: "Command", value: <code>{detail.command}</code> }, { key: "Timeout", value: detail.timeout }]} />
        </section> : null}
      </PanelPage>
    </div>
  </aside>;
  return <div class="app">
    <header class="top"><span class="crumb"><b>Example Thread</b> / Activity design mock</span></header>
    <main class="view">
      <div class="convo">
        {phone ? <Button buttonRef={showActivity} onClick={() => setOpen(true)}>Show Activity</Button> : null}
      </div>
      {phone ? <WorkSheet open={open} title="Thread panel · Activity" closeLabel="Close" onClose={() => setOpen(false)} getReturnFocusTarget={() => showActivity.current}>{panel}</WorkSheet> : panel}
    </main>
  </div>;
}

render(<ActivityMock />, document.getElementById("app")!);
