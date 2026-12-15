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
const frame=()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
const key=(b:HTMLButtonElement)=>`${b.closest('[data-case]')?.getAttribute('data-case')??'dialog'}|${b.closest('[data-setting-id]')?.getAttribute('data-setting-id')??b.closest('.section-value-row')?.querySelector('dt')?.textContent??''}|${b.getAttribute('aria-label')??b.innerText.trim()}`;
const measure=()=>buttons().map(b=>({key:key(b),label:b.innerText.trim(),blocked:b.getAttribute('aria-disabled')==='true',wrapped:b.parentElement?.matches('.btn-with-reason')===true,caption:b.parentElement?.matches('.btn-with-reason')?b.parentElement.querySelector('.caption')?.textContent:undefined,box:b.getBoundingClientRect().toJSON()}));
let candidates: string[] = [];
function mock(){
 const lanes = new Map<HTMLElement, {reason:string;id:string; buttons:HTMLButtonElement[]}>();
 for(const b of buttons()){
  if(!candidates.includes(key(b)))continue;
  const wrap=b.parentElement?.matches('.btn-with-reason')?b.parentElement:null;
  const reason=wrap?.querySelector('.caption')?.textContent??'';
  const reasonId=wrap?.querySelector('.caption')?.id;
  const survivingDescriptions=(b.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id&&id!==reasonId);
  if(survivingDescriptions.length)b.setAttribute('aria-describedby',survivingDescriptions.join(' '));else b.removeAttribute('aria-describedby');
  if(wrap)wrap.replaceWith(b);
  const group=b.closest<HTMLElement>('.section-property-editor,.section-heading,[data-section-slot="continuation-lane"],dd,.setup-actions')??b.parentElement!;
  const host=group;
  if(group.matches('[data-section-slot="continuation-lane"]')){
   const refresh=group.closest('[data-remote-list]')?.querySelector('.btn-with-reason');
   // Retain the unrelated Refresh action, but share its existing busy explanation when it matches.
   const refreshCaption=refresh?.querySelector('.caption');
   if(reason && refreshCaption?.textContent===reason){
    const refreshButton=refresh!.querySelector('button');
    if(refreshButton){refreshCaption.remove(); refreshButton.setAttribute('aria-describedby',reasonId??'');}
   }
   const status=group.closest('[data-section]')?.querySelector('[data-section-slot="status"]');
   if(reason===t('common.loadingRows') && status?.textContent===t('common.loading'))status.remove();
  }
  const lane=lanes.get(host)??{reason,id:reasonId??`mock-lane-${lanes.size}`,buttons:[]};
  lane.buttons.push(b);
  lanes.set(host,lane);
 }
 for(const [group,lane] of lanes){
  group.classList.add('mock-lane-group');
  const caption=document.createElement('span');
  caption.className='mock-reason-lane muted caption';caption.id=lane.id;caption.textContent=lane.reason;
  group.append(caption);
  if(!lane.reason)caption.setAttribute('aria-hidden','true');
  else for(const button of lane.buttons)button.setAttribute('aria-describedby',[button.getAttribute('aria-describedby'),caption.id].filter(Boolean).join(' '));
 }
}
const mockStyle=document.createElement('style');mockStyle.textContent=`
.mock-lane-group{position:relative;padding-block-end:2.6em;box-sizing:border-box}
.mock-reason-lane{position:absolute;inset-inline:0;inset-block-end:0;block-size:2.6em;white-space:normal;line-height:1.25;overflow-wrap:anywhere}
`;
(window as any).study=async (stage:string, keys:string[]=[])=>{
 if(stage==='open'){
  if(scene==='instruction-save')named(t('instructions.add')).click();
  if(scene==='instruction-remove'){
   const menu=document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;menu.click();await frame();named(t('instructions.remove'),'[role=menuitem]').click();
  }
  if(scene==='instruction-save'){await frame(); const field=document.querySelector<HTMLTextAreaElement>('dialog textarea');if(field){field.value='Verify before publishing';field.dispatchEvent(new Event('input',{bubbles:true}));}else { const input=document.querySelector<HTMLInputElement>('dialog input'); if(input){input.value='/workspace/REVIEW.md';input.dispatchEvent(new Event('input',{bubbles:true}));}}}
  await frame();return measure();
 }
 block.value=stage.endsWith('blocked'); await frame();
 if(stage.startsWith('after')){candidates=keys;document.head.append(mockStyle);mock();await frame();}
 return measure();
};
