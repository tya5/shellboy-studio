import type { Meta, StoryObj } from '@storybook/preact-vite';
import type { ComponentChildren, ComponentProps } from 'preact';
import { OverlayHost } from '../designs/console/system/components/OverlayHost';
import { useState } from 'preact/hooks';
import { RowCheckbox } from '../designs/console/system/components/ListRow';
import { countFact } from '../designs/console/system/components/StableValue';
import { ThreadItem, ThreadItemContinuation, ThreadItemGroupStatus, ThreadItemLoadingRows } from '../designs/console/system/components/ThreadItem';
import { Notice } from '../designs/console/system/components/Notice';
import { SidebarFrame } from './sidebar-frame';

export default { title: 'Console/ThreadItem', component: ThreadItem } satisfies Meta<typeof ThreadItem>;
type Story = StoryObj;
const noop = () => {};
const t = () => 'Retry';
const row = { href: '#thread', depth: 0, status: 'running', statusLabel: 'Running', title: 'Review the populated catalogue and its long model names', current: false } as const;
const fold = { label: 'Child Threads', count: countFact(12), running: countFact(1), awaiting: countFact(2), urgency: 'awaiting' as const, onToggle: noop };
const menu: ComponentProps<typeof ThreadItem>['menu'] = { label: 'Thread actions', entries: [{ key: 'archive', label: 'Archive', icon: 'action.archive', onSelect: noop }] };
const sidebar = (children: ComponentChildren) => <OverlayHost><SidebarFrame><div class="side-list">{children}</div></SidebarFrame></OverlayHost>;

export const Standard: Story = { render: () => <ThreadItem {...row} age="12m" pending={countFact(3)} /> };
export const SidebarLeaf: Story = { render: () => sidebar(<><ThreadItem {...row} sidebar unread current age="12m" pending={countFact(12)} menu={menu} /><ThreadItem {...row} sidebar status={undefined} title="Archive notes" age="99y" /></>) };
export const Folded: Story = { render: () => sidebar(<ThreadItem {...row} sidebar age="12m" childrenFold={{ ...fold, open: false }} menu={menu} />) };
export const Expanded: Story = { render: () => sidebar(<div role="tree" aria-label="Threads"><ThreadItem {...row} sidebar linkId="parent" treePosition={{ setsize: 1, posinset: 1 }} childrenFold={{ ...fold, open: true }} group={<div role="group"><ThreadItem {...row} sidebar depth={1} linkId="child" treePosition={{ setsize: 1, posinset: 1 }} title="Child: compare model rows at phone width" /><Notice lane="tree" treeAction actions={<ThreadItemContinuation retry={false} t={t} tabIndex={-1} aria-level={2} aria-setsize={-1} aria-posinset={2}>Load more child Threads</ThreadItemContinuation>} /></div>} /></div>) };
export const Loading: Story = { render: () => sidebar(<div role="tree" aria-label="Threads"><ThreadItem {...row} sidebar linkId="loading-parent" treePosition={{ setsize: 1, posinset: 1 }} childrenFold={{ ...fold, open: true, loading: true }} group={<div role="group" aria-busy="true" aria-label={row.title}><ThreadItemLoadingRows rows={3} /></div>} /></div>) };
export const Refused: Story = { render: () => sidebar(<div role="tree" aria-label="Threads"><ThreadItem {...row} sidebar linkId="refused-parent" treePosition={{ setsize: 1, posinset: 1 }} childrenFold={{ ...fold, open: true }} group={<div role="group" aria-label={row.title}><Notice lane="tree" tone="bad" treeAction actions={<ThreadItemContinuation retry t={t} tabIndex={-1} aria-level={2} aria-setsize={-1} aria-posinset={1} aria-describedby="refused-more">Retry</ThreadItemContinuation>}><span id="refused-more">Could not load more child Threads.</span></Notice></div>} /></div>) };
export const Reconnecting: Story = { render: () => sidebar(<div role="tree" aria-label="Threads"><ThreadItem {...row} sidebar linkId="reconnecting-parent" treePosition={{ setsize: 1, posinset: 1 }} childrenFold={{ ...fold, open: true }} group={<div role="group" aria-label={row.title}><ThreadItemGroupStatus>Waiting for Core to reconnect.</ThreadItemGroupStatus></div>} /></div>) };

export const Uncounted: Story = { render: () => sidebar(<ThreadItem {...row} sidebar age="12m" childrenFold={{ ...fold, count: undefined, running: undefined, awaiting: undefined, urgency: undefined, open: false }} />) };
function ThreadSelection() {
  const [checked, setChecked] = useState(true);
  return sidebar(<ThreadItem {...row} sidebar age="12m" beforeLink={<RowCheckbox label={`Select ${row.title}`} checked={checked} onToggle={() => setChecked(!checked)} />} />);
}
export const SelectionMode: Story = { render: () => <ThreadSelection /> };
