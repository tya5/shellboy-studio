import '@preact/signals';
import { render } from 'preact';
import { signal } from '@preact/signals-core';
import { translator } from '../../web/ui-core/src';
import { InstructionList } from '../../web/designs/console/screens/Instructions';
import { SetupEmbedding } from '../../web/designs/console/screens/SetupEmbedding';
import { AttachmentListView, ContextCommandsView } from '../../web/designs/console/screens/Conversation';
import { ArtifactListView, ArtifactDetailView } from '../../web/designs/console/screens/ArtifactPanel';
import { RemoteThreadList } from '../../web/designs/console/screens/OwnerSwitch';
import { AwaitingSection } from '../../web/designs/console/screens/Awaiting';
import { Notice } from '../../web/designs/console/system/components/Notice';
import { Section } from '../../web/designs/console/system/section/Section';
import { OverlayHost } from '../../web/designs/console/system/components/OverlayHost';
import '../../web/designs/console';

const t = translator('en');
const p = new URLSearchParams(location.search);
const scene = p.get('scene') ?? 'paging';
const block = signal(false);
const noop = () => {};
const at = '2026-11-21T00:00:00Z';
const root = document.querySelector('#app')!;
const seed = {id:'review', source:{kind:'text',text:'Prefer reviewed migrations'}, enabled:true, applied:true, readOnly:false};
const style = document.createElement('style');
style.textContent = '*, *::before, *::after { animation-duration:0s!important;transition-duration:0s!important;caret-color:transparent!important } .mock-frame{max-inline-size:720px;margin:auto;padding:var(--space-4);display:grid;gap:var(--space-5)} .mock-case{min-inline-size:0}';
document.head.append(style);
const model = { t:signal(t), ops:{} };
const owner = { endpoint:'review-owner' };
const context = { model:{ t:signal(t), embedding:{connection:signal('Local connection'), connections:signal(['Local connection']), list:signal({kind:'idle'}), current:signal(undefined), unsupported:signal(false), get saveBlock(){return signal(block.value?'model':undefined)}, saveState:signal({kind:'idle'}), get canSave(){return signal(!block.value)}, models:signal(['local-embedding']),get modelDraft(){return signal(block.value?'':'local-embedding')}, setModel:noop, choose:noop, startAdd:noop, save:noop, apiOf:()=> 'OpenAI' } } };
const wrap = (key:string, content:any) => <article class="mock-case" data-case={key}>{content}</article>;
function App(){
 const blocked=block.value;
 const reason=blocked?t('activity.actionPending'):undefined;
 const page={cursor:'next',loaded:true,complete:false,loading:false,loadingMore:blocked,items:[{thread_id:'review',title:'Verify the release notes'}]};
 const row={family:'list',id:'review',title:'Release notes',target:{kind:'none'},mark:{kind:'icon',icon:'work.command'}};
 const more={hidden:'unknown',blocked:blocked?'busy':undefined,pending:blocked,open:noop};
 const property=(label:string, overrides:any={})=>({family:'property',id:label,label,value:{kind:'scope',name:'review-workspace'},...overrides});
 const editor={kind:'update',label:'Change working directory',disabled:blocked,reason,open:noop};
 return <OverlayHost><main class="mock-frame">
  {scene.startsWith('instruction') && wrap('instructions',<InstructionList model={model as any} instance="fixture" rows={[seed] as any} write={{kind:blocked?'writing':'done'} as any} submit={()=>false}/>)}
  {scene==='embedding' && wrap('embedding',<SetupEmbedding context={context as any}/>)}
  {scene==='settings' && wrap('thread-settings',<Section t={t} subject="thread-settings" spec={{title:'Thread settings',state:'ready',rows:[
   property('Working directory',{editor}), property('Working directory draft',{editor:{...editor,draft:{value:'/workspace/review',change:noop,browse:{open:noop},cancel:noop,save:noop}}}),
   property('Max output tokens draft',{editor:{...editor,label:'Change max output tokens',draft:{value:'6144',change:noop,reset:noop,cancel:noop,save:noop}}}),
   property('Max output tokens',{feedback:{kind:'status',message:t('config.applyNow'),undo:{disabled:blocked,reason,run:noop}}}),
  ] as any}}/>)}
  {scene==='settings' && ['Core settings','Connection settings'].map(name=>wrap(name,<Section t={t} subject={name} spec={{title:name,state:'ready',rows:[property(name==='Core settings'?'Data warning threshold':'Default effort',{feedback:{kind:'status',message:t('config.applyNow'),undo:{disabled:blocked,reason,run:noop}}})] as any}}/>))}
  {scene==='paging' && <>
   {wrap('attachments',<AttachmentListView t={t} state={page as any} disconnected={false} rows={[row] as any} onMore={noop}/>)}
   {wrap('context',<ContextCommandsView t={t} state={page as any} disconnected={false} rows={[row] as any} more={more as any}/>)}
   {wrap('artifacts',<ArtifactListView view={{t,page:page as any,disconnected:false}} rows={[row] as any} onMore={noop}/>)}
   {wrap('artifact-history',<ArtifactDetailView view={{t,lang:'en',cut:{...page,items:[{version:1,created_at:at}],header:{artifact_id:'review',latest:{title:'Release notes',version:2},created_at:at,updated_at:at}},selection:undefined,version:{uri:'artifact:review',title:'Release notes',mime:'text/plain'},failed:false,openFailed:false} as any} onIntent={noop}/>)}
   {wrap('awaiting',<AwaitingSection t={t} binding={{owner,label:'Local owner',open:noop,data:{ownerContext:owner,trackAwaitingHuman:()=>({close:noop}),awaitingHuman:{state:signal(page),more:noop}}} as any}/>)}
   {wrap('Remote threads',<RemoteThreadList context={{model} as any} owner={owner as any} close={noop} owners={{session:signal({data:{ownerContext:owner,threadList:signal({...page,action:'more',actionBusy:blocked}),availability:signal('available'),trackThreadList:()=>({close:noop})}}),selected:signal(undefined),signInNeeded:signal(false)} as any}/>)}
   {['Reply needed','Awaiting reply'].map((title)=>wrap(title,<Section t={t} subject={title} spec={{title,state:'ready',rows:[row],more} as any}/>))}
  </>}
 </main></OverlayHost>;
}
render(<App/>,root);
const buttons=()=>[...document.querySelectorAll<HTMLButtonElement>('button.btn')].filter(b=>b.getBoundingClientRect().width>0);
function named(text:string, selector='button'){const target=[...document.querySelectorAll<HTMLElement>(selector)].find(e=>e.textContent?.trim()===text && e.getBoundingClientRect().width>0); if(!target)throw Error(`Missing ${text}; ${document.body.innerText}`);return target;}
const key=(b:HTMLButtonElement)=>`${b.closest('[data-case]')?.getAttribute('data-case')??'dialog'}|${b.closest('[data-setting-id]')?.getAttribute('data-setting-id')??b.closest('.section-value-row')?.querySelector('dt')?.textContent??''}|${b.getAttribute('aria-label')??b.innerText.trim()}`;
const surfaces=()=>[...document.querySelectorAll<HTMLElement>('[data-case]')];
function owningSurface(button: HTMLButtonElement) {
 const host=button.closest<HTMLElement>('[data-remote-list],[role="region"][aria-label="'+CSS.escape(t('setup.embed.step.on'))+'"]');
 return host ?? button.closest<HTMLElement>('section[data-section]');
}
function measure(planned?:Map<HTMLButtonElement,{key:string; owner:HTMLElement}>){
 return {
  buttons:buttons().map(b=>{
   const target=planned?.get(b);
   const host=target?.owner ?? owningSurface(b) ?? b.closest('[data-case]');
   const box=b.getBoundingClientRect(), origin=host?.getBoundingClientRect();
   return {key:target?.key ?? key(b), blocked:b.getAttribute('aria-disabled')==='true', busy:b.getAttribute('aria-busy'),
    caption:b.parentElement?.matches('.btn-with-reason')?b.parentElement.querySelector('.caption')?.textContent:undefined,
    viewportBox:[box.x,box.y,box.width,box.height], origin:[origin?.x??0,origin?.y??0],
    box:[box.x-(origin?.x??0),box.y-(origin?.y??0),box.width,box.height]};
  }),
  statuses:surfaces().flatMap(host=>[...host.querySelectorAll('[data-section-slot="status"]')]
   .map(el=>({surface:host.dataset.case!,text:el.textContent!}))),
 };
}
type Facts=ReturnType<typeof measure>;
const mockStyle=document.createElement('style');mockStyle.textContent=`
.mock-announcement { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
.mock-blocked { opacity:.5; }
`;
document.head.append(mockStyle);
const changed = new Set<HTMLButtonElement>();
root.addEventListener('click',event=>{
 const button=(event.target as Element).closest<HTMLButtonElement>('button');
 if(button && changed.has(button)){event.preventDefault();event.stopImmediatePropagation();}
},true);
function planNotice(facts:Facts,keys:string[]){
 const baseline=new Map(facts.buttons.map(f=>[f.key,f]));
 const statuses=new Map(facts.statuses.map(s=>[s.surface,s.text]));
 const groups=new Map<HTMLElement,{
  name:string; reason:string; notice:HTMLDivElement; status?:string; announcement?:HTMLSpanElement;
  targets:{key:string; button:HTMLButtonElement; busy:string|null; priorBusy:string|null; description:string|null}[];
 }>();
 const unmatched=new Set(keys);
 for(const button of buttons()){
  const id=key(button);
  if(!keys.includes(id)) continue;
  if(!unmatched.delete(id)) throw Error(`Duplicate target ${id}`);
  const surface=owningSurface(button), fact=baseline.get(id);
  if(!surface || !fact?.caption) throw Error(`Missing owner or reason for ${id}`);
  const name=button.closest<HTMLElement>('[data-case]')!.dataset.case!;
  let group=groups.get(surface);
  if(!group){
   const notice=document.createElement('div');
   notice.id=`mock-notice-${groups.size}`;
   render(<Notice tone="wait" icon="status.waiting">{fact.caption}</Notice>,notice);
   const status=statuses.get(name);
   const announcement=status ? document.createElement('span') : undefined;
   if(announcement){
    announcement.className='mock-announcement';
    announcement.setAttribute('role','status');
    surface.append(announcement);
   }
   group={name,reason:fact.caption,notice,status,announcement,targets:[]};
   groups.set(surface,group);
  }
  if(group.reason!==fact.caption || group.status!==statuses.get(name)) throw Error(`Conflicting facts for ${name}`);
  group.targets.push({key:id,button,busy:fact.busy,priorBusy:button.getAttribute('aria-busy'),description:button.getAttribute('aria-describedby')});
 }
 if(unmatched.size) throw Error(`Missing controls: ${[...unmatched].join(', ')}`);
 return groups;
}
type NoticePlan=ReturnType<typeof planNotice>;
function attribute(button:HTMLButtonElement,name:string,value:string|null){
 if(value===null) button.removeAttribute(name);
 else button.setAttribute(name,value);
}
function projectNotice(plan:NoticePlan,blocked:boolean){
 for(const [surface,{notice,announcement,status,targets}] of plan){
  if(blocked) surface.append(notice);
  else notice.remove();
  if(announcement) announcement.textContent=blocked?status!:'';
  for(const target of targets){
   const {button,description,busy,priorBusy}=target;
   if(blocked) changed.add(button);
   else changed.delete(button);
   attribute(button,'aria-busy',blocked?busy:priorBusy);
   attribute(button,'aria-disabled',blocked?'true':null);
   attribute(button,'aria-describedby',blocked?[description,notice.id].filter(Boolean).join(' '):description);
   button.classList.toggle('mock-blocked',blocked);
  }
 }
}
function measureNotices(plan:NoticePlan){
 const notices=[];
 for(const [surface,{notice,name,announcement,targets}] of plan){
  const range=document.createRange();
  const line=notice.querySelector<HTMLElement>('.notice.wait')!;
  const text=line.querySelector<HTMLElement>('.notice-text')!;
  range.selectNodeContents(text);
  const bounds=line.getBoundingClientRect();
  const lines=[...range.getClientRects()];
  const surfaceBox=surface.getBoundingClientRect();
  const style=getComputedStyle(surface);
  const innerWidth=surfaceBox.width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth);
  notices.push({surface:name,text:text.textContent,width:bounds.width,lines:lines.length,
   icon:!!line.querySelector('svg[aria-hidden="true"]'), background:getComputedStyle(line).backgroundColor,
   fits:Math.abs(bounds.width-innerWidth)<=.03 && lines.every(r=>r.left>=bounds.left && r.right<=bounds.right),
   announced:announcement?.textContent,actions:targets.map(target=>target.key)});
 }
 return notices;
}
function observed<T>(read:()=>T|undefined):Promise<T>{
 return new Promise(resolve=>{
  const observer=new MutationObserver(check);
  function check(){const result=read();if(result!==undefined){observer.disconnect();resolve(result);}}
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});
  check();
 });
}
(window as any).study={
 async open(){
  if(scene==='instruction-save'){
   named(t('instructions.add')).click();
   const field=await observed(()=>document.querySelector<HTMLTextAreaElement|HTMLInputElement>('dialog textarea,dialog input')??undefined);
   field.value=field.matches('textarea')?'Verify before publishing':'/workspace/REVIEW.md';
   field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  if(scene==='instruction-remove'){
   document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click();
   const remove=await observed(()=>[...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el=>el.textContent?.trim()===t('instructions.remove')));
   remove.click();
   await observed(()=>document.querySelector('dialog[open]')??undefined);
  }
  return measure();
 },
 baseline(keys:string[]){
  block.value=true;
  return observed(()=>{
   const snapshot=measure();
   return keys.every(k=>snapshot.buttons.some(b=>b.key===k&&b.blocked&&b.caption))?snapshot:undefined;
  });
 },
 project(facts:Facts,keys:string[]){
  const plan=planNotice(facts,keys);
  const focus=[...plan.values()].flatMap(group=>group.targets.map(({key,button})=>{
   button.focus({preventScroll:true});
   const focusedBefore=document.activeElement===button;
   projectNotice(plan,true);
   const described=(button.getAttribute('aria-describedby')??'').split(/\s+/).includes(group.notice.id);
   const reason=described?group.notice.textContent:undefined;
   const focusedBlocked=document.activeElement===button;
   const busyBlocked=button.getAttribute('aria-busy');
   projectNotice(plan,false);
   const focusedRecovered=document.activeElement===button;
   button.blur();
   return {key,focusedBefore,focusedBlocked,focusedRecovered,reason,busyBlocked,busyRecovered:button.getAttribute('aria-busy')};
  }));
  projectNotice(plan,true);
  const notices=measureNotices(plan);
  const measured=new Map([...plan].flatMap(([owner,group])=>group.targets.map(target=>[target.button,{key:target.key,owner}] as const)));
  return {...measure(measured),focus,notices};
 },
};
