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

const storage = { family: "list", id: "storage", title: "Storage", target: { kind: "none" } } as const;
row({ ...storage, storageValue: { kind: "bytes", bytes: 0, lowerBound: true } });
row({ ...storage, storageValue: { kind: "unreported" }, storageFact: "Size unavailable" });
// @ts-expect-error An unreported size cannot also supply bytes.
row({ ...storage, storageValue: { kind: "unreported", bytes: 0 } });
// @ts-expect-error Storage rows own the size and disclosure lanes.
row({ ...storage, storageValue: { kind: "bytes", bytes: 0 }, control: { kind: "icon", icon: "action.delete", label: "Delete", run() {} } });

// @ts-expect-error A lower bound cannot authorize a numbered continuation.
accepts({ ...ready, more: { hidden: countFact(3, false), open() {} } });

// Studio issues 605, 671: a selectable Storage row, a described row, one text action, card actions, a blocked action row.
declare const check: { label: string; checked: boolean; toggle(): void };
declare const action: { label: string; run(opener: HTMLButtonElement): void };
row({ ...storage, check, storageValue: { kind: "measure-state", state: "measuring" }, storageFact: "Archived" });
row({ ...storage, storageValue: { kind: "count-phrase", pattern: "{measured} / {count}", facts: { measured: countFact(3, true), count: countFact(3, true) } } });
row({ ...storage, storageValue: { kind: "clock-time", iso: "2026-12-25T01:20:00Z", localDate: "2026-12-26" } });
row({ family: "list", id: "trim", title: "Trim", target: { kind: "none" }, description: "Keeps the Thread", action });
// @ts-expect-error A selectable row is a Storage row: it states its value, measured or not.
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, check });
// @ts-expect-error A selectable row has no leading mark.
row({ ...list, check, storageValue: { kind: "unreported" } });
// @ts-expect-error A described row is not also selectable.
row({ family: "list", id: "t", title: "Thread", target: { kind: "none" }, description: "Text", check });
// @ts-expect-error A Storage row has no text action.
row({ ...storage, check, storageValue: { kind: "unreported" }, action });
const open = { family: "list", id: "trim", title: "Trim", navigation: true, target: { kind: "open", open() {} } } as const;
row({ ...open, block: { kind: "connection" as const } });
// @ts-expect-error A blocked action row never carries a caption reason: it has no place for one.
row({ ...open, block: { kind: "reason", words: "Not now" } });
// @ts-expect-error A row that only opens a page to read is never blocked.
row({ family: "list", id: "docs", title: "Docs", navigation: true, target: { kind: "link", href: "/docs" }, block: { kind: "connection" } });
const run = () => {};
accepts({ ...ready, actions: { items: [{ label: "Measure all", run }, { label: "Measure selected", run, block: { kind: "reason", words: "This list may be out of date." } }] } });
// @ts-expect-error A card has at most three actions.
accepts({ ...ready, actions: { items: [{ label: "A", run }, { label: "B", run }, { label: "C", run }, { label: "D", run }] } });
const labelOnly = (_section: LabelOnlySectionSpec) => {};
labelOnly({ title: "Large Threads", state: "ready", rows: [list] });
// @ts-expect-error A Section without a visible heading has no heading count.
labelOnly({ title: "Large Threads", state: "ready", rows: [list], count: countFact(1, true) });
// @ts-expect-error A Section without a visible heading has no heading action.
labelOnly({ title: "Large Threads", state: "ready", rows: [list], headingAction: { kind: "action", label: "Add", run() {} } });

// @ts-expect-error A known continuation needs a count fact, not a bare number.
accepts({ ...ready, more: { hidden: 3, open() {} } });
// @ts-expect-error Complete fact cards do not accept a continuation.
accepts({ ...ready, completeFacts: true, rows: [], more: { hidden: "unknown", open() {} } });
