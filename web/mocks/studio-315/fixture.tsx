import { signal } from '@preact/signals-core';
import { parseRoute, type Prefs } from '../../ui-core/src';
import { fixtureModel, settle } from '../../ui-core/test/fixture';
import { mount } from '../../designs/console';
import { DESIGNS } from '../../designs/registry';
import './options.css';

const query = new URLSearchParams(location.search);
const lang = query.get('lang') === 'ja' ? 'ja' : 'en';
document.documentElement.lang = lang;
document.documentElement.dataset.variant = query.get('option') ?? 'before';
const settings = query.get('view') === 'settings';
const names = ['board', 'calendar', 'notes'];
const titles = lang === 'ja' ? ['作業ボード', 'カレンダー', 'チームノート'] : ['Project board', 'Calendar', 'Team notes'];
let ticket = 0;
const m = await fixtureModel({ route:settings?'settings':'apps', section:settings?'appearance':undefined, lang, configure(db) {
  const answer = db.answer.bind(db);
  db.answer = call => {
    if (call.command === 'apps.list') return { ok:true,result:{apps:names.map((name,i)=>({name,title:titles[i],thread:'lead',instances:name==='board'?['review-copy']:[]}))} };
    if (call.command === 'apps.instance.create') return { ok:true,result:{changed:false} };
    if (call.command === 'apps.open') {
      const name = String((call.args as {name:string}).name);
      return { ok:true, result:{ name, title:titles[names.indexOf(name)], url:`/app-page.html?name=${name}&lang=${lang}&ticket=${++ticket}`, thread:'lead' } };
    }
    return answer(call);
  };
}});
const send = m.t.send.bind(m.t);
m.t.send = frame => { const ok = send(frame); if (frame.t === 'call') queueMicrotask(() => void settle(m.t, m.db)); return ok; };
if (!settings) {
for (const name of names) await m.model.apps.open(name);
m.model.apps.report('calendar', { type:'error', kind:'runtime', message:'Fixture error' });
m.model.navigate({view:'apps',appName:'board'});
}
const prefs = signal<Prefs>({design:'console',theme:'console',lang,weights:{cached:0.1,output:5}});
addEventListener('message', event => {
  if (typeof event.data?.fixtureChecklist !== 'boolean') return;
  const frame = [...document.querySelectorAll('iframe')].find(frame => frame.contentWindow === event.source);
  if (frame) frame.dataset.checklist = String(event.data.fixtureChecklist);
});
mount(document.getElementById('app')!,{model:m.model,designs:DESIGNS,prefs,setPrefs:()=>{},submitToken:async()=>true});
await settle(m.t,m.db);
// The fixture mounts Console directly, without the production router bootstrap.
addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[href^="#/"]');
  if (!link) return;
  if (link.hash === location.hash) return;
  const route = parseRoute(link.hash);
  if (route) m.model.navigate(route);
}, { capture: true });
addEventListener("hashchange",()=>m.model.applyRoute(parseRoute(location.hash)));
