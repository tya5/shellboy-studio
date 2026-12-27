import type { Meta, StoryObj } from '@storybook/preact-vite';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ModelPickerView } from '../designs/console/system/components/ModelPicker';
import { ConnectionModelList, ModelChooser } from '../designs/console/system/components/ModelPicker/ConnectionModelList';
import { OverlayHost } from '../designs/console/system/components/OverlayHost';
import { translator } from '../ui-core/src/i18n';
import type { ConnectionCatalogue } from '../ui-core/src/model-picker';

function PickerStage({ children }: { children: ComponentChildren }) {
  // The desktop popup opens above the trigger, as it does in the composer dock.
  return <OverlayHost><div style={{ minBlockSize: 'calc(100dvh - 2 * var(--space-16))', display: 'flex', flexDirection: 'column', justifyContent: 'end' }}>{children}</div></OverlayHost>;
}
const meta = { title: 'Console/ModelPicker', decorators: [(Story) => <PickerStage><Story /></PickerStage>] } satisfies Meta;
export default meta;
type Story = StoryObj;
const t = translator('en');
const models = [{ connection: 'Local', model: 'Small' }, { connection: 'Local', model: 'A longer model identifier for workspace reasoning' }, { connection: 'Agent', model: 'Thread specialist' }] as const;
const listed: readonly ConnectionCatalogue[] = [{ connection: 'Local', kind: 'http', state: 'listed', models: ['Small', 'A longer model identifier for workspace reasoning'] }, { connection: 'Agent', kind: 'agent', state: 'listed', models: ['Thread specialist'] }];
const kinds: ReadonlyMap<string, 'http' | 'agent'> = new Map([['Local', 'http'], ['Agent', 'agent']]);
/** An agent that names some of its values (Studio issue 597): a short name, a long one, and a value without a name. */
const named: ConnectionCatalogue = { connection: 'Agent', kind: 'agent', state: 'listed', models: ['opus', 'sonnet', 'haiku', 'claude-opus-5-5-extended-context-20261201'],
  names: { opus: 'Opus 5.5', sonnet: 'Sonnet 5.6 with the extended context window for long workspace sessions',
    'claude-opus-5-5-extended-context-20261201': 'Opus 5.5 long context' } };
const noop = () => {};

function ComposerPicker({ state }: { state: 'ready' | 'named' | 'closed' | 'loading' | 'failed' | 'empty' | 'refused' | 'blocked' | 'unavailable' }) {
  const [open, setOpen] = useState(state !== 'closed');
  const [choice, select] = useState<(typeof models)[number] | { connection: string; model: string }>(models[0]);
  const [effort, setEffort] = useState('medium');
  return <ModelPickerView t={t} picker={{ open, qualified: true, configStatus: state === 'unavailable' ? 'unavailable' : 'ready', kinds,
    connections: state === 'loading' ? [{ connection: 'Local', kind: 'http', state: 'waiting' }] : state === 'failed' ? [{ connection: 'Local', kind: 'http', state: 'failed', error: 'Could not reach the connection' }, listed[1]!] : state === 'empty' ? [] : state === 'named' ? [listed[0]!, named] : listed,
    error: state === 'refused' ? { kind: 'owner', error: { kind: 'owner', code: 'invalid_argument', diagnosticText: 'Fixture: model is not available on the selected connection.' } } : undefined }}
    details={{ ...choice, effort }} kind={kinds.get(choice.connection)} disabled={state === 'blocked'} disabledReason="Thread settings are not ready."
    onToggle={() => setOpen(!open)} onClose={() => setOpen(false)} onSelect={select}
    onCommitId={(model, connection) => select({ model, connection: connection ?? choice.connection })} onEffort={setEffort} onThreadSettings={noop} />;
}
function SettingsPicker() {
  const [open, setOpen] = useState(true);
  const [choice, select] = useState<{ connection: string; model: string }>(models[0]);
  return <ModelChooser label="Change default model" trigger={`${choice.connection} / ${choice.model}`} open={open} onToggle={() => setOpen(!open)} onClose={() => setOpen(false)}>
    <ConnectionModelList t={t} list={{ purpose: "default", connections: listed, selected: choice }} onSelect={select} />
  </ModelChooser>;
}

export const ComposerListed: Story = { render: () => <ComposerPicker state="ready" /> };
export const ComposerAgentNames: Story = { render: () => <ComposerPicker state="named" /> };
export const SettingsListed: Story = { render: () => <SettingsPicker /> };
export const Closed: Story = { render: () => <ComposerPicker state="closed" /> };
export const Loading: Story = { render: () => <ComposerPicker state="loading" /> };
export const ConnectionFailed: Story = { render: () => <ComposerPicker state="failed" /> };
export const Empty: Story = { render: () => <ComposerPicker state="empty" /> };
export const Refused: Story = { render: () => <ComposerPicker state="refused" /> };
export const Blocked: Story = { render: () => <ComposerPicker state="blocked" /> };
export const CatalogueUnavailable: Story = { render: () => <ComposerPicker state="unavailable" /> };
