import { useState } from 'preact/hooks';
import type { AppModel } from '../../ui-core/src';
import { Button } from '../../designs/console/system/components/Button';
import { ButtonGroup } from '../../designs/console/system/components/ButtonGroup';
import { Field } from '../../designs/console/system/components/Field';
import { Icon } from '../../designs/console/system/components/Icon';
import { MonitorPopover } from '../../designs/console/system/components/MonitorPopover';
import { ConnectionModelList } from '../../designs/console/system/components/ModelPicker/ConnectionModelList';
import { Notice } from '../../designs/console/system/components/Notice';
import { StatusMark } from '../../designs/console/system/components/StatusMark';

export const params = new URLSearchParams(location.search);
const ja = params.get('lang') === 'ja';
export const words = (j: string, e: string) => ja ? j : e;
const state = params.get('state');
export const agent = params.has('after') && state !== null;
export const canChooseAgent = params.has('after') && params.get('allow') === 'yes';
export const fixedBackend = words('作成後は接続を変更できません。', 'The connection is fixed when this Thread is created.');
export const noCompaction = words('エージェントの会話は Shellboy では圧縮できません。', 'Shellboy cannot compact this agent’s conversation.');
export const noFork = words('エージェントのセッションは分岐できません。', 'The agent session cannot be forked.');
export const noRewind = words('エージェントのセッションは巻き戻せません。', 'The agent session cannot be rewound.');
const states = {
  running: ['running', words('実行中', 'Running')],
  answered: ['idle', words('回答済み', 'Answered')],
  attention: ['awaiting', words('対応が必要', 'Needs attention')],
  resume: ['error', words('再開不可', 'Cannot resume')],
  unavailable: ['error', words('利用不可', 'Backend unavailable')],
} as const;

export function AgentMark() {
  const [mark, label] = states[state as keyof typeof states] ?? states.answered;
  return <span data-agent-state={state} class="band"><span class="caption">{words('エージェント', 'Agent')}</span><StatusMark status={mark} label={label} idleWord /></span>;
}
export function AgentNotice() {
  return state === 'resume' ? <Notice tone="bad" title={words('このセッションは再開できません', 'Cannot resume this session')}>
    {words('会話の要約を添えて、新しいスレッドを開始してください。', 'Start a new Thread with a summary of this conversation.')}
  </Notice> : state === 'unavailable' ? <Notice tone="bad" title={words('接続先を利用できません', 'Backend unavailable')}>
    {words('Claude Code に接続できません。接続を確認してください。', 'Studio cannot reach Claude Code. Check the connection.')}
  </Notice> : null;
}

const models = [{ id: 'sonnet', effort: ['low', 'high'] }, { id: 'opus', effort: [] }] as const;
export function AgentPicker({model}: {model: AppModel}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState('sonnet');
  const [effort, setEffort] = useState('');
  const t = model.t.value;
  const row = models.find(row => row.id === selection)!;
  const current = {connection:'local', model:'mock-balanced'};
  return <MonitorPopover className="model-picker-anchor" ghost label="local / mock-balanced"
    content={<><span class="model-picker-name" data-icon-label="">local / mock-balanced</span><span class="model-picker-effort">{t('model.effort.default')}</span><Icon role="composer.modelMenu" size="small" /></>}
    controlled={{open,toggle:()=>setOpen(!open),close:()=>setOpen(false),panelClass:'model-picker',panelLabel:t('model.change'),focusSearch:true}}>
    <p class="caption muted">{t('model.note')}</p>
    <ConnectionModelList choices={[current,{...current,model:'mock-small'}]} selected={current} query={query} onQuery={setQuery} searchLabel={t('model.search')} emptyLabel={t('model.empty')} onSelect={()=>setOpen(false)} />
    <div class="stack" data-agent-catalog>
      <p class="caption muted">{words('エージェント · 新しいスレッドのみ', 'Agent · New Threads only')}</p>
      <div class="model-picker-list" role="group" aria-label="Claude Code">
        {models.filter(row=>`Claude Code / ${row.id}`.toLowerCase().includes(query.trim().toLowerCase())).map(row => <Button key={row.id} variant="ghost" aria-pressed={selection===row.id} onClick={()=>{setSelection(row.id);setEffort('');}}> <code>Claude Code / {row.id}</code></Button>)}
      </div>
      {row.effort.length ? <><p class="caption muted">{t('model.effort')} · <code>{row.id}</code></p><ButtonGroup label={t('model.effort')}>
        {['',...row.effort].map(value=><Button key={value} aria-pressed={effort===value} onClick={()=>setEffort(value)}>{value || t('model.effort.default')}</Button>)}
      </ButtonGroup></> : null}
    </div>
  </MonitorPopover>;
}

export function AgentSelection({model}: {model:AppModel}) {
  const d = model.details.value;
  return d ? <span class="band"><code>Claude Code / {d.model}</code><span class="caption muted">{words('エージェント', 'Agent')}</span></span> : null;
}
