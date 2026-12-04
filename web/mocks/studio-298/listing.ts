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
  return { directory, home, ancestors, file: file ? row(container, entries(container).findIndex(name => join(container, name) === file)) : null, listing_status: "complete" as const,
    entries: entries(directory).flatMap((name, index) => hidden || !name.startsWith('.') ? [row(directory, index)] : []) };
}

function row(directory: string, index: number) {
  const name = entries(directory)[index]!;
  const common = { name: name.replace(/\/$/, ''), path: join(directory, name), modified: Date.UTC(2026, 10, index + 1) / 1000 };
  return name.endsWith('/') ? { ...common, folder: true as const, kind: null, bytes: null }
    : { ...common, folder: false as const, kind: name === 'palette.png' ? 'image' as const : 'file' as const, bytes: 768 + index * 512 };
}
