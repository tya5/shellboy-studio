import type { ComponentChildren } from "preact";
import { SettingRow } from "../SettingRow";

export interface Fact {
  label: string;
  labelDecoration?: ComponentChildren;
  settingId?: string;
  /** Absent: the owner has no read for this; `missing` says so in words. */
  value?: ComponentChildren;
  mono?: boolean;
  tone?: "bad";
  /** Explains the value. */
  note?: ComponentChildren;
  /** An edit control, where one exists. It takes the place of the read-only value. */
  control?: ComponentChildren;
}

export function FactList({ facts, missing, unavailable }: { facts: Fact[]; missing: string; unavailable?: string }) {
  if (unavailable && facts.every(f => f.value === undefined && !f.control)) return <p class="muted caption">{unavailable}</p>;
  return (
    <dl class="fact-list-root">
      {facts.map((f) => (
        f.control ? <SettingRow key={f.settingId ?? f.label} settingId={f.settingId} label={f.label} description={f.note} control={f.control} /> : <div class="fact-list-row" key={f.settingId ?? f.label} data-setting-id={f.settingId}>
          <dt>{f.labelDecoration ?? f.label}</dt>
          <dd data-tone={f.tone}>{f.value !== undefined ? <span class={f.mono ? "mono" : undefined}>{f.value}</span> : <span class="muted">{missing}</span>}{f.note ? <div class="muted caption">{f.note}</div> : null}</dd>
        </div>
      ))}
    </dl>
  );
}
