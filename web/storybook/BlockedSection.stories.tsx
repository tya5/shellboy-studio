import type { Meta, StoryObj } from '@storybook/preact-vite';
import { signal } from '@preact/signals';
import { OverlayHost } from '../designs/console/system/components/OverlayHost';
import { Section } from '../designs/console/system/section/Section';
import { RemoteThreadList } from '../designs/console/screens/OwnerSwitch';
import { InstructionList } from '../designs/console/screens/Instructions';
import { SetupEmbedding } from '../designs/console/screens/SetupEmbedding';
import type { EmbeddingBlock } from '../ui-core/src/embedding';
import { translator } from '../ui-core/src/i18n';
import { READY, running } from '../designs/console/system/connection-status';

const t = translator('en');
const noop = () => {};
const meta = { title: 'Console/BlockedSection', decorators: [Story => <OverlayHost><Story /></OverlayHost>] } satisfies Meta;
export default meta;
type Story = StoryObj;

type Props<T extends (args: never) => unknown> = Parameters<T>[0];
const model = { t: signal(t), ops: {} };
const reason = t('activity.actionPending');
/** A row's own control while its save runs, as Thread settings draws it (Studio issue 624). */
const own = (blocked: boolean) => ({ state: blocked ? running(reason) : READY });
function Settings({ blocked }: { blocked: boolean }) {
  return <>
    <Section t={t} subject="thread-settings" blockedActions={blocked ? { reason } : undefined} spec={{ title: 'Thread settings', state: 'ready', rows: [
      { family: 'property', id: 'directory', label: 'Working directory', value: { kind: 'scope', name: 'review-workspace' },
        sharedBlocker: { edit: blocked }, editor: { kind: 'update', label: 'Change working directory', open: noop, control: own(blocked),
          draft: { value: '/workspace/review', change: noop, cancel: noop, save: noop, browse: { trigger: { current: null }, open: noop } } } },
    ] }} />
    <Section t={t} subject="core-settings" blockedActions={blocked ? { reason } : undefined} spec={{ title: 'Core settings', state: 'ready', rows: [
      { family: 'property', id: 'threshold', label: 'Data warning threshold', value: { kind: 'scope', name: '512 MiB' },
        sharedBlocker: { undo: blocked }, feedback: { kind: 'status', message: t('config.applyNow'), undo: { control: own(blocked), run: noop } } },
    ] }} />
    <Section t={t} subject="connection-settings" blockedActions={blocked ? { reason } : undefined} spec={{ title: 'Connection settings', state: 'ready', rows: [
      { family: 'property', id: 'effort', label: 'Default effort', value: { kind: 'scope', name: 'medium' },
        sharedBlocker: { undo: blocked }, feedback: { kind: 'status', message: t('config.applyNow'), undo: { control: own(blocked), run: noop } } },
    ] }} />
  </>;
}
function Paging({ blocked }: { blocked: boolean }) {
  const owner = { endpoint: 'review-owner' } as Props<typeof RemoteThreadList>['owner'];
  const threadList = signal({ loaded: true, loadingMore: blocked, actionBusy: blocked, action: 'more', items: [{ thread_id: 'review', title: 'Verify release notes' }] });
  const owners = { session: signal({ data: { ownerContext: owner, threadList, availability: signal('available'), trackThreadList: () => ({ close: noop }) } }),
    selected: signal(undefined), signInNeeded: signal(false), refreshSection: noop };
  return <RemoteThreadList context={{ model } as unknown as Props<typeof RemoteThreadList>['context']} owner={owner} close={noop}
    owners={owners as unknown as Props<typeof RemoteThreadList>['owners']} />;
}
function Instructions({ blocked }: { blocked: boolean }) {
  const props = { model, instance: 'fixture', rows: [{ id: 'review', source: { kind: 'text', text: 'Prefer reviewed migrations' }, enabled: true, applied: true, readOnly: false }],
    write: { kind: blocked ? 'writing' : 'done' }, submit: () => false };
  return <InstructionList {...props as unknown as Props<typeof InstructionList>} />;
}
function Embeddings({ blocker }: { blocker?: 'model' | 'unsupported' }) {
  const unsupported = blocker === 'unsupported';
  const connection = unsupported ? 'Anthropic connection' : 'Local connection';
  const reason: EmbeddingBlock | undefined = unsupported
    ? { key: 'setup.embed.noApi', slots: { name: { kind: 'code', text: connection } } }
    : blocker === 'model' ? { key: 'setup.save.chooseModel' } : undefined;
  const embedding = { connection: signal(connection), connections: signal([connection]), list: signal({ kind: 'idle' }),
    current: signal(undefined), unsupportedReason: signal(reason?.key === 'setup.embed.noApi' ? reason : undefined), saveBlock: signal(reason), saveState: signal({ kind: 'idle' }),
    canSave: signal(!blocker), models: signal(unsupported ? [] : ['local-embedding']), modelDraft: signal(blocker ? '' : 'local-embedding'),
    setModel: noop, choose: noop, startAdd: noop, save: noop, apiOf: () => unsupported ? 'Anthropic' : 'OpenAI' };
  return <SetupEmbedding context={{ model: { ...model, embedding } } as unknown as Props<typeof SetupEmbedding>['context']} />;
}
export const SettingsEnabled: Story = { render: () => <Settings blocked={false} /> };
export const SettingsBlocked: Story = { render: () => <Settings blocked /> };
export const PagingEnabled: Story = { render: () => <Paging blocked={false} /> };
export const PagingBlocked: Story = { render: () => <Paging blocked /> };
export const HeadingEnabled: Story = { render: () => <Instructions blocked={false} /> };
export const HeadingBlocked: Story = { render: () => <Instructions blocked /> };
export const EmbeddingsEnabled: Story = { render: () => <Embeddings /> };
export const EmbeddingsBlocked: Story = { render: () => <Embeddings blocker="model" /> };
export const EmbeddingsUnsupported: Story = { render: () => <Embeddings blocker="unsupported" /> };
