import type { ComponentChildren } from 'preact';
import { AppSidebarContent } from '../designs/console/screens/AppFrame';
import { translator } from '../ui-core/src/i18n';

const t = translator('en');
const noop = () => {};
/** The product's own sidebar containers at the sidebar's width: what they own (the row-end geometry) is then the same in a story. */
export const SidebarFrame = ({ children }: { children: ComponentChildren }) => <div style={{ inlineSize: 'min(100%, var(--size-sidebar))' }}>
  <AppSidebarContent showDestinations={false} narrow={false} t={t} onClose={noop} destinations={[]}>{children}</AppSidebarContent>
</div>;
