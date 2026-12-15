import type { Meta, StoryObj } from '@storybook/preact-vite';
import { useState } from 'preact/hooks';
import { PanelTabs, type PanelTabItem } from '../designs/console/system/components/PanelTabs';
import { countFact } from '../designs/console/system/components/StableValue';

export default { title: 'Console/PanelTabs', component: PanelTabs } satisfies Meta<typeof PanelTabs>;
type Story = StoryObj;
const tabs: PanelTabItem[] = [
  { id: 'work', label: 'Work', icon: 'panel.work', count: countFact(2) },
  { id: 'decisions', label: 'Decisions', icon: 'panel.reply_needed', count: countFact(12) },
  { id: 'inbox', label: 'Inbox', heading: 'Inbox awaiting your reply', icon: 'panel.awaiting_reply', count: countFact(3, true) },
  { id: 'settings', label: 'Settings', icon: 'panel.information' },
];
function Tabs({ width, rail, sheet, authored }: { width: string; rail?: boolean; sheet?: boolean; authored?: boolean }) {
  const [selected, select] = useState('work');
  const [heading, setHeading] = useState<string>();
  return <div style={{ inlineSize: `min(100%, ${width})` }}>
    <PanelTabs label="Panel" selected={selected} onSelect={select} rail={rail} placement={sheet ? 'sheet' : 'dock'} onSheetActiveLabel={setHeading}
      items={authored ? [...tabs, { id: 'board', label: 'Workspace delivery board' }] : tabs} />
    {sheet && heading && <h2>Panel: {heading}</h2>}
  </div>;
}
export const Dock: Story = { render: () => <Tabs width="40rem" /> };
export const ActiveLabel: Story = { render: () => <Tabs width="13rem" /> };
export const IconsOnly: Story = { render: () => <Tabs width="10rem" /> };
export const CollapsedRail: Story = { render: () => <Tabs width="4rem" rail /> };
export const Sheet: Story = { render: () => <Tabs width="17rem" sheet /> };
export const AuthoredGroup: Story = { render: () => <Tabs width="19rem" authored /> };
