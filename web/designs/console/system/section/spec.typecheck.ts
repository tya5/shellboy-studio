import { countFact } from "../components/StableValue";
import type { VNode } from "preact";
import type { ThreadPart } from "../../screens/inspector-layout";
import type { LabelOnlySectionSpec, ListRowSpec, MetricRowSpec, SectionSpec } from "./spec";

declare const list: ListRowSpec;
declare const metric: MetricRowSpec;
const accepts = (_section: SectionSpec) => {};
const row = (_row: ListRowSpec) => {};

accepts({ title: "Work", state: "ready", rows: [list] });
// @ts-expect-error A section has exactly one family.
accepts({ title: "Work", state: "ready", rows: [list, metric] });
// @ts-expect-error A section cannot contain rows and an embedded view.
accepts({ title: "Work", state: "ready", rows: [list], view: { kind: "log", text: "Log" } });
// @ts-expect-error There is no free content slot, even for a nested Section.
accepts({ title: "Work", state: "ready", rows: [], children: { title: "Inner", state: "empty", rows: [] } });
// @ts-expect-error A state is a discriminant, not display copy.
accepts({ title: "Work", state: "Reading", rows: [] });
// @ts-expect-error R0 has no string meta slot.
row({ ...list, meta: "state / party / elapsed" });
// @ts-expect-error A duration must carry a committed time or number.
row({ ...list, line2: { right: "A minute ago" } });
// @ts-expect-error A text button cannot occupy the row control slot.
row({ ...list, control: { kind: "action", label: "Stop", run() {} } });

const legacy = { title: "Work", state: "ready" as const, rows: [list], sub: "extra" };
// @ts-expect-error A legacy prop also fails through inferred publication objects.
accepts(legacy);


declare const jsx: VNode;
declare const publisher: (_part: ThreadPart) => void;
const ready = { title: "Thread", state: "ready" as const, rows: [list] };
// @ts-expect-error The Inspector cannot publish arbitrary components.
publisher(() => ({ component: jsx }));
// @ts-expect-error Embedded views cannot carry pre-rendered JSX.
accepts({ title: "Log", state: "ready", view: { kind: "log", text: jsx } });
// @ts-expect-error Embedded views cannot supply a renderer.
accepts({ title: "Log", state: "ready", view: { kind: "log", text: "text", render: () => jsx } });
// @ts-expect-error Grouping is composition, not a descriptor escape hatch.
accepts({ ...ready, group: jsx });
// @ts-expect-error State markup and source labels belong to the shared owner.
accepts({ ...ready, source: jsx });
// @ts-expect-error Arbitrary heading status is not a body state.
accepts({ ...ready, headingStatus: "Reading" });
// @ts-expect-error Compact actions are not a Section variant.
accepts({ ...ready, compactActions: true });
// @ts-expect-error A Section cannot delegate display state to a disclosure.
accepts({ ...ready, disclosure: { open: true } });

const execution = { family: "list", id: "exec", title: "Execution", target: { kind: "none" }, mark: { kind: "execution", icon: "work.terminal" } } as const;
row(execution);
// @ts-expect-error Execution facts supply their own secondary line.
row({ ...execution, line2: { right: { kind: "duration", ms: 100 } } });
// @ts-expect-error Execution facts cannot be paired with ordinary row values.
row({ ...execution, value: { kind: "thread-status", state: "idle" } });

const storage = { family: "list", id: "storage", title: "Storage", target: { kind: "none" }, mark: { kind: "icon", icon: "artifact.unknown" } } as const;
row({ ...storage, storageTotal: { count: countFact(3), bytes: 0 } });
row({ ...storage, storageTotal: { unavailable: "Unavailable" } });
// @ts-expect-error The storage anatomy needs an exact typed count, not a bare number.
row({ ...storage, storageTotal: { count: 3, bytes: 0 } });
// @ts-expect-error A storage total is either known or unavailable, not both.
row({ ...storage, storageTotal: { count: countFact(3), bytes: 0, unavailable: "Unavailable" } });
// @ts-expect-error The storage anatomy owns both secondary lanes.
row({ ...storage, storageTotal: { unavailable: "Unavailable" }, line2: { right: { kind: "size", bytes: 3 } } });
// @ts-expect-error The storage anatomy has no title value.
row({ ...storage, storageTotal: { count: countFact(3), bytes: 0 }, value: { kind: "guide-config-owned" } });
// @ts-expect-error A known continuation needs a count fact, not a bare number.
accepts({ ...ready, more: { hidden: 3, open() {} } });

// @ts-expect-error A lower bound cannot authorize a numbered continuation.
accepts({ ...ready, more: { hidden: countFact(3, false), open() {} } });

// Studio issue 605: a selectable row, a described row, one text action, and a Section named only by its region label.
declare const check: { label: string; checked: boolean; toggle(): void };
declare const action: { label: string; run(opener: HTMLButtonElement): void };
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, check, size: { kind: "size", bytes: 1 }, archived: true, action });
row({ family: "list", id: "trim", title: "Trim", target: { kind: "none" }, description: "Keeps the Thread", action });
// @ts-expect-error A text action and a switch or icon control exclude each other.
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, check, size: { kind: "size", bytes: 1 }, action, control: { kind: "icon", icon: "action.stop", label: "Stop", run() {} } });
// @ts-expect-error A selectable row has no leading mark.
row({ ...list, check, size: { kind: "size", bytes: 1 } });
// @ts-expect-error A selectable row states its size, measured or not.
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, check });
// @ts-expect-error A described row is not also selectable.
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, description: "Text", check, size: { kind: "size", bytes: 1 } });
const labelOnly = (_section: LabelOnlySectionSpec) => {};
labelOnly({ title: "Large Threads", state: "ready", rows: [list] });
// @ts-expect-error A Section without a visible heading has no heading count.
labelOnly({ title: "Large Threads", state: "ready", rows: [list], count: countFact(1, true) });
// @ts-expect-error A Section without a visible heading has no heading action.
labelOnly({ title: "Large Threads", state: "ready", rows: [list], headingAction: { kind: "action", label: "Add", run() {} } });
