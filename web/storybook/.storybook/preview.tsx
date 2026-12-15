import type { Preview } from '@storybook/preact-vite';
import '../../designs/console/system/tokens/console.css';
import '../../designs/console/system/tokens/light.css';
import '../../designs/console/system/components.css';
import '../../designs/console/system/layout.css';

const preview: Preview = {
  parameters: { layout: 'fullscreen' },
  decorators: [(Story, context) => {
    document.documentElement.dataset.ds = context.globals.theme === 'light' ? 'light' : 'console';
    return <main data-catalogue-story={context.id} style={{ container: 'app / inline-size', padding: 'var(--space-16)' }}><Story /></main>;
  }],
  globalTypes: { theme: { description: 'Studio theme', toolbar: { items: ['dark', 'light'] } } },
  initialGlobals: { theme: 'dark' },
};
export default preview;
