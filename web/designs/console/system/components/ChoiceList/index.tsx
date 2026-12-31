import { useId } from "preact/hooks";

export interface Choice {
  value: string;
  label: string;
  /** One line that tells the options apart. */
  note?: string | undefined;
  /** The choice's picture, above its row. Pressing it never chooses. */
  picture?: preact.ComponentChildren;
}

/** One option chosen from a list, as radio rows. `scroll` caps a long list (such as models) and scrolls it; short fixed lists show every option. */
export function ChoiceList({ label, choices, value, onChange, mono, scroll, required, disabled }: { label: string; choices: readonly Choice[]; value: string | undefined; onChange: (value: string) => void; mono?: boolean; scroll?: boolean; required?: boolean; disabled?: boolean | undefined }) {
  const groupName = `choice-${useId()}`;
  const pictures = choices.some(c => c.picture !== undefined);
  return (
    <div class={["choice-list-root", scroll && "choice-list-scroll", pictures && "choice-list-pictures"].filter(Boolean).join(" ")} role="radiogroup" aria-label={label}>
      {choices.map((c) => {
        const option = <label key={c.value} class={c.value === value ? "choice-list-option on" : "choice-list-option"}>
          <input type="radio" required={required} disabled={disabled} name={groupName} checked={c.value === value} onChange={() => onChange(c.value)} />
          <span class="choice-text">
            <span class={mono ? "mono" : undefined}>{c.label}</span>
            {c.note ? <span class="muted caption">{c.note}</span> : null}
          </span>
        </label>;
        return pictures ? <div key={c.value} class="choice-list-column"><div class="choice-list-picture">{c.picture}</div>{option}</div> : option;
      })}
    </div>
  );
}
