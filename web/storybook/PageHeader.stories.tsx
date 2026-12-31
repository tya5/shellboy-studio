import type { Meta, StoryObj } from '@storybook/preact-vite';
import { PageHeader } from '../designs/console/system/components/PageHeader';

export default { title: 'Console/PageHeader', component: PageHeader } satisfies Meta<typeof PageHeader>;
export const ShortcutSet: StoryObj = {
  render: () => <PageHeader title="Shortcuts" titleAction={<a class="shortcut-set-name" href="#conversation/example">Emacs keys</a>} />,
};
