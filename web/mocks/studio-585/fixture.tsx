import { signal } from '@preact/signals-core';
import { fixtureModel, fixtureBranches, settle } from '../../ui-core/test/fixture';
import { mount } from '../../designs/console';
import { DESIGNS } from '../../designs/registry';
import type { Prefs } from '../../ui-core/src';
import { agent, params, words } from './projection';

const lang = params.get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
const state = params.get('state');
const screen = params.get('screen');
const branch = screen === 'branches';
const title = words('履歴検索の改善', 'Improve history search');
const running = state === 'running';
const capabilities = ['history.window', 'thread.settings', 'thread.branches', 'thread.fork', 'thread.rewind'];
const { model, t, db } = await fixtureModel({ route: branch ? 'branches' : 'conversation', threadId: 'lead', lang, nowMs: () => Date.parse('2026-11-07T10:20:00Z'), capabilities, configure(db) {
  const {context_usage, effective_auto_compact_at, run_id, ...rest} = db.details.lead!;
  db.details.lead = { ...rest, title, connection:agent ? 'Claude Code' : 'local', model:agent ? 'sonnet' : 'mock-balanced', ...(agent ? {} : {context_usage, effective_auto_compact_at}), ...(running ? {run_id} : {}) };
  db.threads.lead = { ...db.threads.lead!, title, state:running ? 'running' : 'completed', activity:running ? 'awaiting_model' : 'completed' };
  const history = db.history.lead!;
  db.history.lead = [
    {...history[0]!, excerpt:words('履歴検索の順位付けを確認してください。','Please review ranking in History search.')},
    ...(!running ? [{...history[3]!, selection:{ordinal:1}, excerpt:words('順位付けのテストを確認しました。完全一致が先に表示されます。','I checked the ranking tests. Exact matches appear first.')}] : []),
  ];
  db.threads.child = {...db.threads.child!,title:words('順位付けを確認','Review ranking')};
  db.threads.done = {...db.threads.done!,title:words('保存処理を確認','Inspect storage')};
  db.threads.broken = {...db.threads.broken!,title:words('接続を確認','Check the connection')};
  db.threads.hold = {...db.threads.hold!,title:words('ビルドを待つ','Wait for the build')};
  const answer = db.answer.bind(db);
  db.answer = call => {
    if (call.command === 'thread.branches') {
      const item = fixtureBranches.items[0]!;
      const tip = item.tip!;
      return {ok:true,result:{...fixtureBranches,family_threads:1,items:[{...item,title,size:{...item.size,path_nodes:2},tip:{...tip,node_id:history[3]!.node_id,last_request:{node_id:history[0]!.node_id,text:db.history.lead![0]!.excerpt,truncated:false}}}]}};
    }
    if (['thread.set','thread.fork','thread.rewind','message.send'].includes(call.command)) return {ok:false,code:'invalid_state'};
    return answer(call);
  };
}});
const send = t.send.bind(t);
t.send = frame => { const sent = send(frame); if (sent) queueMicrotask(() => { void settle(t,db); }); return sent; };
if (screen === 'settings') model.setPanelTab('settings');
Object.assign(window,{mockText:model.t.value});
const prefs = signal<Prefs>({design:'console',theme:'console',lang,weights:{cached:0.1,output:5}});
mount(document.getElementById('app')!,{model,designs:DESIGNS,prefs,setPrefs:change=>{prefs.value={...prefs.value,...change}},submitToken:async()=>true});
await settle(t,db);
