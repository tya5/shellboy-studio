import type { Meta, StoryObj } from '@storybook/preact-vite';
import { Section } from '../designs/console/system/section/Section';
import { translator } from '../ui-core/src/i18n';

const t = translator('en');
const noop = () => {};
const meta = { title: 'Console/BlockedSection', component: Section } satisfies Meta<typeof Section>;
export default meta;
type Story = StoryObj;

function Settings({ blocked }: { blocked: boolean }) {
  return <Section t={t} subject="settings" spec={{ title: 'Thread settings', state: 'ready', rows: [
    { family: 'property', id: 'directory', label: 'Working directory', value: { kind: 'scope', name: 'review-workspace' },
      editor: { kind: 'update', label: 'Change working directory', open: noop, disabled: blocked, reason: t('activity.actionPending'),
        draft: { value: '/workspace/review', change: noop, cancel: noop, save: noop, browse: { trigger: { current: null }, open: noop } } } },
  ] }} />;
}
export const SettingsEnabled: Story = { render: () => <Settings blocked={false} /> };
export const SettingsBlocked: Story = { render: () => <Settings blocked /> };
export const PagingBlocked: Story = { render: () => <Section t={t} subject="activity" spec={{ title: 'Activity', state: 'ready',
  rows: [{ family: 'list', id: 'review', title: 'Verify release notes', target: { kind: 'none' }, mark: { kind: 'icon', icon: 'work.command' } }],
  more: { hidden: 'unknown', pending: true, blocked: 'busy', open: noop },
}} /> };
export const HeadingBlocked: Story = { render: () => <Section t={t} subject="instructions" spec={{ title: 'Instructions', state: 'ready',
  rows: [{ family: 'list', id: 'review', title: 'Prefer reviewed migrations', target: { kind: 'none' }, mark: { kind: 'icon', icon: 'work.command' } }],
  headingAction: { kind: 'action', label: 'Add instruction', disabled: true, busy: true, disabledReason: t('activity.actionPending'), run: noop },
}} /> };
