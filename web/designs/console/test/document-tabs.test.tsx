// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { useState } from 'preact/hooks';
import { DocumentTabs } from '../system/components/DocumentTabs';

it('Delete on a focused deleted face leaves the live tab open', () => {
  const host = document.body.appendChild(document.createElement('div'));
  function Strip() {
    const [tabs, setTabs] = useState([{ id: 'gone', name: 'Deleted: Gone', deleted: true }, { id: 'live', name: 'Live', deleted: false }]);
    const [selected, select] = useState('live');
    return <DocumentTabs tabs={tabs} selected={selected} label="Open tabs" panel="conversation" identify={id => id}
      select={select} close={id => setTabs(tabs.filter(tab => tab.id !== id))} focus={() => {}}
      closeLabel="Close tab" rowMenuLabel="Tab actions" closeName={name => `Close ${name}`} />;
  }
  try {
    act(() => render(<Strip />, host));
    const gone = host.querySelector<HTMLButtonElement>('#gone')!;
    act(() => { gone.focus(); gone.click(); });
    expect(document.activeElement).toBe(gone);
    expect(host.querySelector('[aria-selected=true]')?.textContent).toBe('Live');
    act(() => { gone.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); });
    expect([...host.querySelectorAll('[role=tab]')].map(tab => tab.textContent)).toEqual(['Live']);
    expect(host.querySelector('[aria-selected=true]')?.textContent).toBe('Live');
  } finally { act(() => render(null, host)); host.remove(); }
});

it('an App tab shows the Apps grid, and the error mark instead while the App has errors', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const draw = (errors?: string) => act(() => render(<DocumentTabs tabs={[{ id: 'board', name: 'Board', app: true, ...(errors && { mark: 'error' as const, description: errors }) }]}
    selected="board" label="Open tabs" panel="conversation" identify={id => id} select={() => {}} close={() => {}} focus={() => {}}
    closeLabel="Close tab" rowMenuLabel="Tab actions" closeName={name => `Close ${name}`} />, host));
  const seen = () => ({ name: host.querySelector('[role=tab]')!.getAttribute('aria-label'), error: !!host.querySelector('.document-tab [data-status=error]'),
    marks: host.querySelectorAll('.document-tab-mark svg').length });
  try {
    draw();
    expect(seen()).toEqual({ name: 'Board', error: false, marks: 1 });
    draw('Errors in this app: 2');
    expect(seen()).toEqual({ name: 'Board, Errors in this app: 2', error: true, marks: 1 });
    draw();
    expect(seen()).toEqual({ name: 'Board', error: false, marks: 1 });
  } finally { act(() => render(null, host)); host.remove(); }
});
