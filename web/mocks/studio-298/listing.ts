import type { PathListing } from '../../data/src';

const home = '/home/demo';
const tree: Readonly<Record<string, readonly string[]>> = {
  '/': ['home/'], '/home': ['demo/'],
  [home]: ['guides/', 'projects/', 'AGENTS.md', 'palette.png', '.studio/', ...['CONTRIBUTING', 'CHANGELOG', 'LICENSE', 'OVERVIEW', 'SETUP', 'RELEASES', 'TESTING', 'FAQ', 'NOTES', 'ROADMAP'].map(name => `${name}.md`)],
  ...Object.fromEntries(['archives', 'examples', 'notes', 'reference', 'skills', 'templates', 'workshops'].map(name => [`${home}/guides/${name}`, []])),
  [`${home}/.studio`]: [],
  [`${home}/guides`]: ['REFERENCE.md', 'STUDIO.md', ...['archives', 'examples', 'notes', 'reference', 'skills', 'templates', 'workshops'].map(name => `${name}/`)],
  [`${home}/projects`]: ['atlas/', 'ember/', 'README.md'],
  [`${home}/projects/atlas`]: ['docs/', 'README.md'],
  [`${home}/projects/atlas/docs`]: ['SETUP.md'],
  [`${home}/projects/ember`]: ['README.md'],
};
const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const join = (path: string, name: string) => `${path === '/' ? '' : path}/${name.replace(/\/$/, '')}`;
const entries = (path: string) => Object.hasOwn(tree, path) ? tree[path]! : [];

export function syntheticListing(path = home, hidden = false): PathListing | undefined {
  if (!hidden && path.split('/').some(part => part.startsWith('.'))) return;
  const container = parent(path);
  const file = entries(container).some(name => !name.endsWith('/') && join(container, name) === path) ? path : null;
  const directory = file ? container : path;
  if (!Object.hasOwn(tree, directory)) return;
  const ancestors = [];
  for (let child = directory; child !== '/';) {
    child = parent(child);
    ancestors.unshift({ name: child.split('/').at(-1) || '/', path: child });
  }
  return { directory, home, ancestors, file, listing_status: "complete",
    entries: entries(directory).flatMap((name, index) => hidden || !name.startsWith('.') ? [{
      name: name.replace(/\/$/, ''), path: join(directory, name), folder: name.endsWith('/'),
      bytes: name.endsWith('/') ? null : 768 + index * 512,
      modified: Date.UTC(2026, 10, index + 1) / 1000,
    }] : []) };
}
