import type { MessageKey } from "../../../../ui-core/src/i18n";

import type { InlineText } from "../InlineText";
import type { RefusalOperation } from "../../../../ui-core/src/refusal-words";
import type { CountFact, ExactCountFact } from "../components/StableValue";
import type { ControlState } from "../connection-status";
import type { AnalyticsCell } from "./analytics-table";
import type { CompositionPart } from "../components/CompositionBar";
import type { ExecutionFacts } from "../components/WorkElementRow";
import type { ConfigPreviewValue } from "../../../../ui-core/src/settings-share";
import type { ConnectionModel } from "../components/ModelPicker/ConnectionModelList";
import type { ReadonlySignal } from "@preact/signals";
import type { AppModel, CompactionEvent, Weights } from "../../../../ui-core/src";
import type { OpError } from "../../../../data/src";
import type { Speaker } from "../../../../ui-core/src/conversation";
import type { SenderTitle } from "../../../../ui-core/src/sender-titles";
import type { Ref } from "preact";
import type { ShellStatusKey, StatusKey } from "../../../../ui-core/src/status";
import type { IconRole } from "../components/Icon";
import type { SubjectState } from "../../../../ui-core/src/accepted-page";
import type { Block, Control } from "../connection-status";

export type Count = { readonly kind: "exact" | "lower-bound"; readonly n: number };
/** One state vocabulary for every subject; the owner is ui-core (Studio issue 558). */
export type SectionState = SubjectState;
export type ContinuationSpec = { readonly hidden: ExactCountFact | "unknown"; readonly owner?: string; readonly open: () => void | Promise<readonly string[] | void>; readonly pending?: boolean; readonly retry?: boolean; readonly blocked?: "busy" | "unavailable" };
type Invoke = { readonly run: (opener: HTMLElement | null) => void; readonly href?: never } | { readonly run?: never; readonly href: string };
/** Why the control cannot act now, as its operation owner decides it; Section projects it with `control()` (Studio issues 603, 624). */
type Blockable = { readonly block?: Block | undefined };
export type IconActionSpec = Blockable & { readonly kind: "icon"; readonly icon: IconRole; readonly label: string; readonly run: (opener?: HTMLButtonElement) => void };
type SwitchSpec = Blockable & { readonly kind: "switch"; readonly on: boolean; readonly label: string; readonly describedBy?: string; readonly change: (on: boolean) => void };
type MenuEntrySpec = { readonly id: string; readonly label: string; readonly icon: IconRole; readonly destructive?: boolean; readonly modalHandoff?: boolean; readonly disabled?: boolean; readonly disabledReason?: string } & Invoke;
type TextHeadingAction = Blockable & { readonly kind: "action"; readonly label: string; readonly name?: string; readonly buttonRef?: Ref<HTMLButtonElement> } & Invoke;
/** A page outside Studio about this card, such as its section of the user guide (Studio issue 761). */
type ExternalHeadingAction = { readonly kind: "external"; readonly label: string; readonly href: string };
type HeadingAction = ExternalHeadingAction | (IconActionSpec & { readonly compact?: boolean }) | { readonly kind: "menu"; readonly label: string; readonly items: readonly MenuEntrySpec[] } | TextHeadingAction;

type Code = { readonly kind: "command"; readonly command: string };
type Path = { readonly kind: "path"; readonly path: string; readonly home?: string };
type Party = { readonly kind: "party"; readonly name: string; readonly relation?: "sender" | "recipient" }
  | { readonly kind: "speaker"; readonly speaker: Speaker; readonly title?: SenderTitle; readonly waitingOnOwnAsk: boolean };
type Scope = { readonly kind: "scope"; readonly name: string };
type Excerpt = { readonly kind: "excerpt"; readonly text: string };
type Time = { readonly kind: "time"; readonly iso: string };
type Duration = { readonly kind: "duration"; readonly ms: number } | { readonly kind: "elapsed"; readonly startedAt: string };
type Size = { readonly kind: "size"; readonly bytes: number; readonly lowerBound?: boolean };
type StatusKind = { readonly kind: "thread-status"; readonly state: StatusKey; readonly label?: string } | { readonly kind: "execution-status"; readonly state: ShellStatusKey };
type KindIcon = { readonly kind: "icon"; readonly icon: IconRole };
type ShortValue = StatusKind | { readonly kind: "guide-config-owned" } | { readonly kind: "attachment-kind"; readonly image: boolean } | { readonly kind: "definition-state"; readonly enabled: boolean } | { readonly kind: "instruction-state"; readonly state: "applied" | "next-reply" | "previously-applied" | "off" };
type RowTarget = { readonly kind: "none" } | { readonly kind: "open"; readonly open: (opener: HTMLButtonElement) => void; readonly triggerRef?: (button: HTMLButtonElement | null) => void } | { readonly kind: "link"; readonly href: string; readonly navigate?: () => void }
  /** One option of a single-choice list; the row's `selected` is the chosen option. */
  | { readonly kind: "choose"; readonly choose: () => void; readonly disabled?: boolean; readonly reason?: string; readonly date?: Time };

/** The row's own selection checkbox, before the title. */
type RowCheckSpec = { readonly label: string; readonly checked: boolean; readonly toggle: () => void };
/** One text action in its own trailing column, for a row that is not itself the way to its page. */
/**
 * `state` and `reason`: the action's own control (Button README; spread a `Control`); ready when absent. `expanded`: the action
 * opens and closes a region (a disclosure). `copy`: the action copies this text (CopyButton).
 */
type RowActionSpec = { readonly label: string; readonly state?: ControlState } & (
  | { readonly run: (opener: HTMLButtonElement) => void; readonly reason?: string | undefined; readonly expanded?: boolean; readonly copy?: never }
  | { readonly copy: { readonly text: string; readonly copiedLabel: string; readonly failedLabel: string }; readonly run?: never });
/**
 * A Storage row's one value at the end of its title line: a size (or Not reported), the word for a size not known yet
 * (Large Threads: not measured, measuring, could not measure), a count phrase ("3 / 3") or a wall-clock time (Studio issue 671).
 */
export type StorageValue = { readonly kind: "bytes"; readonly bytes: number; readonly lowerBound?: boolean; readonly atLimit?: boolean } | { readonly kind: "unreported" }
  | { readonly kind: "measure-state"; readonly state: "unmeasured" | "measuring" | "unreadable" }
  | { readonly kind: "count-phrase"; readonly pattern: string; readonly facts: Readonly<Record<string, CountFact>> }
  /** `localDate`: today's local day key (`AppModel.localDate`), so the time drops its date on the day it was taken (`formatClock`). */
  | { readonly kind: "clock-time"; readonly iso: string; readonly localDate: string };
type NoMarkFacts = { readonly value?: never; readonly valuePlacement?: never; readonly line2?: never; readonly storageValue?: never; readonly pendingInput?: never };
type OtherAnatomy = { readonly check?: never; readonly description?: never };
/** Only a navigation row that opens takes a `block`. */
type Unblocked = { readonly navigation?: never; readonly block?: never };

export type ListRowSpec = {
  readonly family: "list";
  readonly id: string;
  readonly title: string;
  readonly menu?: { readonly label: string; readonly items: readonly MenuEntrySpec[] };
  readonly target: RowTarget;
  readonly settingId?: string;
  readonly selected?: boolean;
  readonly waiting?: boolean;
  readonly endCount?: { readonly count: CountFact; readonly label: string };
  /** What the row's file action said: `done` passes, `failed` stays until the next press. */
  readonly fileAction?: { readonly done?: MessageKey | undefined; readonly failed?: MessageKey | undefined };
  readonly feedback?: Feedback<string>;
} & (
  | { readonly control?: SwitchSpec | IconActionSpec; readonly action?: never }
  | { readonly action: RowActionSpec; readonly control?: never }
) & (
  | (NoMarkFacts & OtherAnatomy & Unblocked & { readonly mark?: never })
  | ({ readonly target: Extract<RowTarget, { kind: "choose" }>; readonly mark?: never } & OtherAnatomy & Unblocked & NoMarkFacts)
  /** `block`: only for a row that starts an action on a proven subject; it stays in place, blocked like a Button (Studio issue 671). */
  | ({ readonly navigation: true; readonly control?: never; readonly action?: never; readonly menu?: never } & OtherAnatomy & NoMarkFacts
    & ({ readonly target: Extract<RowTarget, { kind: "open" }>; readonly block?: Exclude<Block, { kind: "reason" }> } | { readonly target: Extract<RowTarget, { kind: "link" }>; readonly block?: never }))
  /** A titled choice with wrapped supporting text and no leading mark. */
  | ({ readonly description: string; readonly check?: never } & Unblocked & NoMarkFacts)
  | ({ readonly mark: { readonly kind: "execution" } & Omit<ExecutionFacts, "title">; readonly value?: never; readonly valuePlacement?: never; readonly line2?: never; readonly storageValue?: never; readonly pendingInput?: never } & OtherAnatomy & Unblocked)
  | ({ readonly mark: StatusKind | KindIcon; readonly value?: ShortValue; readonly valuePlacement?: "secondary"; readonly storageValue?: never;
  readonly pendingInput?: { readonly holder?: { readonly kind: "shell"; readonly label?: string } | { readonly kind: "run"; readonly label?: string } };
  readonly line2?: { readonly left?: Code | Path | Party | Scope | Excerpt | { readonly kind: "connection"; readonly model?: string; readonly default: boolean; readonly credential: "stored" | "env" | "none" | "unknown" } | { readonly kind: "revision"; readonly version: number } | { readonly kind: "delivery"; readonly state: string }; readonly right?: Time | { readonly kind: "clock-time"; readonly iso: string } | { readonly kind: "compact-date"; readonly iso: string } | Duration | Size | Count; };
  } & OtherAnatomy & Unblocked)
  | ({ readonly target: Exclude<RowTarget, { kind: "choose" }>; readonly mark?: never;
      readonly storageValue: StorageValue;
      /** A selectable Storage row (Large Threads): its checkbox in its own leading column; the row's target still opens. */
      readonly check?: RowCheckSpec; readonly description?: never;
      readonly storageDepth?: 1 | 2 | 3; readonly storageKey?: CompositionPart | "overhead"; readonly storageFact?: string | { readonly count: ExactCountFact; readonly pattern: string };
      readonly line2?: never; readonly value?: never; readonly valuePlacement?: never; readonly pendingInput?: never;
      readonly control?: never; readonly action?: never; readonly menu?: never } & Unblocked)
);

type NumberValue = { readonly kind: "count-fact"; readonly fact: CountFact } | Count | Time | { readonly kind: "clock-time"; readonly iso: string } | Duration | Size
  | { readonly kind: "bounded-bytes"; readonly used?: number; readonly limit?: number; readonly entries?: number; readonly atLimit?: boolean }
  | { readonly kind: "ratio"; readonly fraction?: number; readonly excluded?: number }
  | { readonly kind: "tokens"; readonly known?: number; readonly lowerBound: boolean; readonly inconsistent?: boolean }
  | { readonly kind: "memory"; readonly bytes: number }
  | { readonly kind: "missing" };
export const INDEX_CONTENT = ["user", "summary", "assistant_response", "tool_result", "spill", "event"] as const;

export type PropertyValue = { readonly kind: "text"; readonly text: string } | NumberValue | Path | Code | Scope | { readonly kind: "count-phrase"; readonly pattern: string; readonly facts: Readonly<Record<string, CountFact>> } | ShortValue
  | { readonly kind: "shortcut"; readonly custom?: boolean; readonly strike?: boolean; readonly winners?: readonly { icon: IconRole; scope?: MessageKey; command: MessageKey; unavailable: boolean }[]; readonly key: string; readonly unavailable: boolean; readonly icon: IconRole }
  | { readonly kind: "unknown-until-run" }
  | { readonly kind: "expiry"; readonly ms: number }
  | { readonly kind: "unreported-resource"; readonly reason?: string }
  | { readonly kind: "connection-check"; readonly outcome: "idle" | "running" | "ready" | "received" | "failed"; readonly reply: boolean }
  | { readonly kind: "config-transition"; readonly before: ConfigPreviewValue; readonly after: ConfigPreviewValue }
  | { readonly kind: "delivery"; readonly state: string }
  | { readonly kind: "index-content"; readonly selected: readonly string[] }
  | { readonly kind: "milliseconds"; readonly ms: number }
  | { readonly kind: "cron"; readonly expression: string }
  | { readonly kind: "execution-result"; readonly state?: ShellStatusKey; readonly at?: string; readonly exit?: number }
  | { readonly kind: "boolean"; readonly on: boolean };
type PropertyUpdate = {
  readonly kind: "update";
  readonly label: string;
  readonly trigger?: Ref<HTMLButtonElement>;
  /** The trigger's and the draft's actions' state and standing reason (Studio issue 624). */
  readonly control: Control;
  readonly open: () => void;
  readonly draft?: {
    readonly value: string;
    readonly choices?: readonly { readonly value: string; readonly label: string }[];
    readonly change: (value: string) => void;
    readonly cancel: () => void;
    readonly save: () => void;
    readonly reset?: () => void;
    readonly browse?: { readonly trigger: Ref<HTMLButtonElement>; readonly open: () => void };
    readonly browseUnavailable?: string;
    readonly pickerOpen?: boolean;
  };
};
type RejectedField = { readonly field: string; readonly reason: string };

type PropertyEditorSpec = SwitchSpec | PropertyUpdate | { readonly kind: "copy"; readonly text: string; readonly label: string } | {
  /**
   * A text setting whose typed text the screen's draft owner keeps (Studio issue 676): the field shows `text`, is never
   * disabled, and Enter (`commit(true)`), leaving it (`commit(false)`) and Escape (`discard`) ask that owner.
   */
  readonly kind: "config-text";
  readonly text: string;
  readonly entry: "text" | "integer" | "size";
  readonly describedBy?: string;
  readonly input: (text: string) => void;
  readonly commit: (enter: boolean) => void;
  readonly discard: () => void;
} | {
  readonly kind: "config-model";
  readonly readConnections: () => readonly string[];
  readonly browse: AppModel["browseModels"];
  readonly readChoice: () => ConnectionModel;
  readonly control: Control;
  readonly change: (value: ConnectionModel) => void;
  readonly chooserLabel: string;
} | {
  readonly kind: "config-effort";
  readonly current: string;
  readonly control: Control;
  readonly rejection?: RejectedField;
  readonly change: (value: string) => void;
} | {
  readonly kind: "config-choice";
  readonly current?: string;
  readonly choices: readonly string[];
  readonly control: Control;
  readonly change: (value: string) => void;
} | {
  readonly kind: "config-boolean";
  readonly current?: boolean;
  readonly control: Control;
  readonly inherit?: () => void;
  readonly change: (on: boolean) => void;
} | {
  readonly kind: "config-index-content";
  readonly selected: readonly string[];
  readonly control: Control;
  readonly change: (selected: readonly string[]) => void;
} | {
  readonly kind: "location";
  readonly path: string;
  readonly current: () => boolean;
  readonly reveal?: () => void;
} | {
  readonly kind: "integer-entry";
  readonly draft: string;
  readonly input: (draft: string) => void;
  readonly commit: (draft: string) => void;
  readonly discard: () => void;
} | { readonly kind: "decimal"; readonly draft: string; readonly min: number; readonly step: number; readonly input: (draft: string) => void } | { readonly kind: "choose"; readonly choices: readonly { readonly id: string; readonly label: string }[]; readonly select: (id: string) => void } | { readonly kind: "text-entry"; readonly initial: string; readonly apply: (value: string) => void };
type Feedback<Message = string | InlineText> = { readonly id?: string; readonly kind: "error" | "status"; readonly message: Message; readonly undo?: { readonly run: () => void; readonly control: Control } };
export type PropertyRowSpec = { readonly family: "property"; readonly sharedBlocker?: { readonly edit?: boolean; readonly undo?: boolean; readonly by: "connection" }; readonly id: string; readonly label: string; readonly compositionKey?: CompositionPart | "overhead"; readonly value: PropertyValue; readonly settingId?: string; readonly highlighted?: boolean; readonly help?: { readonly id: string; readonly text: string; readonly link?: { readonly href: string; readonly label: string } }; readonly editor?: PropertyEditorSpec; readonly feedback?: Feedback };
/** The model an observed attempt reported, with the agent's own name for it as the value's note (Studio issue 637). */
export type ReportedModel = { readonly kind: "reported-model"; readonly model: string; readonly name?: string };
export type MetricRowSpec = { readonly family: "metric"; readonly id: string; readonly label: string; readonly value: NumberValue | ReportedModel };

type IndexCell = PropertyValue
  | { readonly kind: "index-model"; readonly connection?: string; readonly model?: string }
  | { readonly kind: "index-state"; readonly state?: string; readonly selected: boolean };

export type TableShape<Cell> = { readonly columns: readonly (string | { readonly label: string; readonly numeric?: boolean; readonly name?: boolean })[]; readonly rows: readonly { readonly id: string; readonly cells: readonly Cell[] }[]; readonly caption?: string; readonly flat?: boolean; readonly compact?: boolean; readonly centerRows?: boolean };

export type FormViewSpec = { readonly kind: "form"; readonly field: { label: string; value: string; maxLength?: number; change(value: string): void };
  readonly action: { label: string } & Control; readonly submit: () => void; readonly refusal?: string };

/**
 * One row of subject actions at the card's inline end, on the whole card's subject (Studio issue 671): at most three, never a row's
 * action. Each place keeps its action from start to end; an action that replaces another (Stop for Measure all) takes its place.
 * A blocked action names its reason itself (tooltip and description); the card has no line for it, so nothing moves.
 */
export type CardAction = Blockable & { readonly label: string; readonly variant?: "primary" | "warn"; readonly icon?: IconRole; readonly run: (opener: HTMLButtonElement) => void; readonly buttonRef?: Ref<HTMLButtonElement> };
export type CardActions = { readonly items: readonly [CardAction] | readonly [CardAction, CardAction] | readonly [CardAction, CardAction, CardAction] };

export type ViewSpec =
  | { readonly kind: "composition-bar"; readonly total: number; readonly subtotal: number; readonly parts: readonly { readonly key: CompositionPart; readonly value: number }[] }
  | { readonly kind: "qr-code"; readonly url: string; readonly label: string }
  | { readonly kind: "chart"; readonly plot: "columns" | "line"; readonly series: readonly { readonly id: string; readonly label: string; readonly tone: "1" | "2" | "3" | "neutral" }[]; readonly points: readonly { readonly id: string; readonly label: string; readonly values: Readonly<Record<string, number | undefined>> }[]; readonly categoryLabel: string }
  | { readonly kind: "compaction-table"; readonly events: readonly CompactionEvent[]; readonly weights: Weights; readonly dateKey: ReadonlySignal<string> }
  | ({ readonly kind: "data-table" } & TableShape<IndexCell>)
  | ({ readonly kind: "analytics-table" } & TableShape<AnalyticsCell>)
  | { readonly kind: "copyable-command"; readonly command: string }
  | { readonly kind: "log"; readonly text: string }
  /** An owner diagnostic (code, message, next action, operation ID), then plain paragraphs. */
  | { readonly kind: "diagnostic"; readonly code?: string; readonly message?: string; readonly hint?: string; readonly operationId?: string; readonly notes: readonly string[] }
  | FormViewSpec
  | { readonly kind: "app-frame"; readonly title: string; readonly admittedUrl: string; readonly hidden: boolean };

export type SectionSpec = {
  // Explicit negatives reject legacy props even when a publication is spread into Section.
  readonly children?: never;
  readonly group?: never;
  readonly sub?: never;
  readonly source?: never;
  readonly headingStatus?: never;
  readonly compactActions?: never;
  readonly disclosure?: never;
  readonly title: string;
  readonly state: SectionState;
  /**
   * Reads the Section's facts again; offered beside the status of a read that failed while connected (`stale`, `failed`).
   * It stays over a lost connection, blocked by the status bar's connection status like every other action (Studio issue 603).
   */
  readonly failureSubject?: string;
  readonly failureEvidence?: { readonly operation: RefusalOperation; readonly error: OpError };
  readonly retry?: { readonly run: () => void; readonly blockedBy?: "connection"; readonly busy?: boolean };
  readonly more?: ContinuationSpec;
  readonly settingId?: string;
  readonly count?: CountFact; readonly headingAction?: HeadingAction; readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly actions?: CardActions;
} & (
  | { readonly rows: readonly ListRowSpec[] | readonly PropertyRowSpec[] | readonly MetricRowSpec[]; readonly view?: never; readonly completeFacts?: never }
  | { readonly completeFacts: true; readonly rows: readonly ListRowSpec[]; readonly view?: never; readonly more?: never; readonly count?: never }
  | { readonly state: "ready"; readonly view: FormViewSpec; readonly rows?: never; readonly completeFacts?: never }
  | { readonly view: Exclude<ViewSpec, FormViewSpec>; readonly rows?: never; readonly completeFacts?: never }
);

/** The page header already names this list or card: the title is the region's accessible name only, with no visible heading. */
export type LabelOnlySectionSpec = SectionSpec & { readonly count?: never; readonly headingAction?: never; readonly headingRef?: never };

export type { AnalyticsCell } from "./analytics-table";
