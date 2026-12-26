import type { Meta, StoryObj } from '@storybook/preact-vite';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button, IconButton } from '../designs/console/system/components/Button';
import { Icon } from '../designs/console/system/components/Icon';
import { running, UNAVAILABLE } from '../designs/console/system/connection-status';

const meta = { title: 'Console/Button', component: Button } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj;

export const PrimaryAndSecondary: Story = { render: () => <div class="band"><Button variant="primary">Save connection settings</Button><Button variant="outline">Cancel</Button></div> };
export const PlainPressed: Story = { render: () => <div class="band"><Button variant="plain" aria-pressed>Wrap shell output</Button><Button variant="plain" aria-pressed={false}>Show timestamps</Button></div> };
export const ListContinuation: Story = { render: () => <div class="stack"><p>Two earlier shell executions are listed.</p><Button variant="list-action"><Icon role="work.command" size="small" />Show more executions</Button></div> };
export const WarnAndStop: Story = { render: () => <div class="band"><Button variant="warn">Retry refused request</Button><Button variant="stop">Stop running command</Button></div> };
export const StopConfirmation: Story = { render: () => <div class="band"><Button variant="stop-confirm">Stop this Core process</Button><Button variant="outline">Cancel</Button></div> };
export const Links: Story = { render: () => <div class="band"><Button variant="primary" href="#connection">Open connection guide</Button><Button variant="ghost" panelLink>Inspect thread settings</Button></div> };
export const PickerValue: Story = { render: () => <Button variant="picker-value" aria-haspopup="dialog" aria-expanded={false}>Local connection / a longer saved model identifier</Button> };
export const Icons: Story = { render: () => <div class="band"><IconButton glyph="action.retry" label="Refresh catalogue" /><IconButton glyph="action.archive" label="Archive selected thread" compactIcon /></div> };
export const Blocked: Story = { render: () => <div class="band"><Button variant="primary" reasonSlot reason="Wait for the owner to confirm the connection.">Save connection settings</Button><Button variant="outline" state={UNAVAILABLE}>Cancel</Button><IconButton glyph="action.retry" label="Refresh catalogue" reason="The owner is still refreshing." /></div> };
export const Busy: Story = { render: () => <div class="stack"><div class="band"><Button variant="primary" state={running('Saving connection settings')}>Save connection settings</Button></div></div> };

function FocusedBlockedIcon() {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { button.current?.focus(); }, []);
  return <IconButton glyph="action.retry" label="Refresh catalogue" reason="The owner is still refreshing." buttonRef={button} />;
}
export const BlockedIconTooltip: Story = { render: () => <FocusedBlockedIcon /> };
