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
