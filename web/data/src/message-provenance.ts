import type {AttemptId, HistoryItem, MessageProvenance, NotificationDescriptor, ReceivedAsk, SavedOutputLimit} from './protocol';
const bytes=new TextEncoder();
export function admitInputOperationId(value:unknown):value is string {
 return typeof value==='string'&&value.length>0&&bytes.encode(value).length<=1024;
}
const object=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function admitAttemptId(value:unknown):value is AttemptId{return typeof value==='string'&&UUID.test(value);}
export function validHistoryProvenance(value:unknown, kind:unknown):boolean{
 if(!object(value))return true;
 if(Object.hasOwn(value,'attempt_id')&&!admitAttemptId(value.attempt_id))return false;
 if(Object.hasOwn(value,'output_limit')) {
  const limit=value.output_limit;
  if(!object(limit)||Object.keys(limit).some(key=>!['stop','sent_max_tokens','source','connection'].includes(key))||limit.stop!==true||typeof limit.connection!=='string')return false;
  if(!Object.hasOwn(limit,'sent_max_tokens')||limit.sent_max_tokens!==null&&(!Number.isSafeInteger(limit.sent_max_tokens)||(limit.sent_max_tokens as number)<0))return false;
  if(!Object.hasOwn(limit,'source')||limit.source!==null&&!['thread_override','connection','default','extra_body'].includes(String(limit.source)))return false;
 }
 return !Object.hasOwn(value,'client_operation_id') || (kind==='user' && typeof value.client_operation_id==='string' && value.client_operation_id.length>0);
}
const RELATION_KEYS=['expect_reply','reply_to','reply_action','reply_state','reply_node_id','answer_schema'];
/**
 * Optional metadata rejection cannot reject independent sender or body facts. A key Studio does not know is left out; it does
 * not discard the known ones. Every base field is bounded by its own check; Core bounds the answer schema on the wire
 * (`message_budget.rs`), and its size never decides about the base relation.
 */
export function admitMessageProvenance(input:unknown,nodeId:unknown):MessageProvenance|undefined{
 if(!object(input))return;
 const value=Object.fromEntries(RELATION_KEYS.filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]));
 const id=(v:unknown)=>typeof v==='string'&&v.length>0&&bytes.encode(v).length<=256&&v!==nodeId;
 const absent=(key:string)=>!Object.hasOwn(value,key);
 if(value.expect_reply===false){
  if(!absent('reply_state')||!absent('reply_node_id')||!absent('answer_schema'))return;
  if(absent('reply_to'))return {expect_reply:false};
  if(id(value.reply_to))return {expect_reply:false,reply_to:value.reply_to as string,
   ...(value.reply_action==='accept'||value.reply_action==='decline'?{reply_action:value.reply_action}:{})};
 }else if(value.expect_reply===true&&absent('reply_to')){
  if(!absent('answer_schema')&&!object(value.answer_schema))return;
  const asked={expect_reply:true as const,...(object(value.answer_schema)?{answer_schema:value.answer_schema}:{})};
  if(absent('reply_state')&&absent('reply_node_id'))return asked;
  if(value.reply_state==='replied'&&id(value.reply_node_id))return {...asked,reply_state:'replied',reply_node_id:value.reply_node_id as string};
  if(['pending','awaiting_own_ask','ignored','cancelled'].includes(value.reply_state as string)&&absent('reply_node_id'))return {...asked,reply_state:value.reply_state as 'pending'|'awaiting_own_ask'|'ignored'|'cancelled'};
 }
}
/** The reply state of a request, without its answer schema: what a receipt states and its cache charges. */
export function receivedAskFact(ask:Extract<MessageProvenance,{reply_state:string}>):ReceivedAsk{
 return ask.reply_state==='replied'
  ?{expect_reply:true,reply_state:ask.reply_state,reply_node_id:ask.reply_node_id}
  :{expect_reply:true,reply_state:ask.reply_state};
}
/**
 * The relation a saved row states in a caption, and reads the reply state for. A question to a person (Core saves it as an
 * `assistant` node) and the person's answer to it state none: the conversation already shows both (Studio issue 727).
 */
export function statedRelation(node:Pick<HistoryItem,'kind'|'provenance'>):MessageProvenance|undefined{
 const message=node.provenance?.message;
 if(node.kind==='assistant'||message?.expect_reply===false&&node.provenance?.sender?.kind==='human')return;
 return message;
}
/** Invalid optional notification metadata is quarantined, not a body rejection. */
export function admitNotificationDescriptor(value:unknown):NotificationDescriptor|undefined{
 if(!object(value))return;
 const encoded=JSON.stringify(value);
 const identifiedStart=value.kind==='turn_started'&&Object.hasOwn(value,'input_operation_id');
 if(encoded===undefined||!identifiedStart&&bytes.encode(encoded).length>2048)return;
 let allowed:readonly string[];
 switch(value.kind){
  case 'turn_started':
   allowed=['kind','input_operation_id'];
   if(identifiedStart&&!admitInputOperationId(value.input_operation_id))return;
   break;
  case 'recovery_resumed': allowed=['kind'];break;
  case 'agent_session_started_fresh':
   allowed=['kind','start'];
   if(Object.hasOwn(value,'start')&&!['fresh','handoff'].includes(value.start as string))return;
   break;
  case 'reply_recovery_wait':
   allowed=['kind','thread_id'];
   if(typeof value.thread_id!=='string'||!value.thread_id.trim()||bytes.encode(value.thread_id).length>1024)return;
   break;
  case 'instructions_observed':
   allowed=['kind','observation'];
   if(!['first_seen','updated','removed'].includes(value.observation as string))return;
   break;
  case 'thread_settings_changed':
   allowed=['kind','changed_fields','agent_background_ended'];
   if(Object.hasOwn(value,'agent_background_ended')&&value.agent_background_ended!==true)return;
   if(!Array.isArray(value.changed_fields)||value.changed_fields.length===0||value.changed_fields.length>4)return;
   if(!value.changed_fields.every(field=>typeof field==='string'&&['cwd','connection','model','effort'].includes(field))||new Set(value.changed_fields).size!==value.changed_fields.length)return;
   break;
  case 'shell_ended':
   allowed=['kind','execution_id','state','exit_code'];
   if(typeof value.execution_id!=='string'||!value.execution_id.trim()||bytes.encode(value.execution_id).length>256)return;
   if(!['exited','failed','stopped'].includes(value.state as string))return;
   if(Object.hasOwn(value,'exit_code')&&(typeof value.exit_code!=='number'||!Number.isInteger(value.exit_code)||value.exit_code< -2147483648||value.exit_code>2147483647))return;
   break;
  default:return;
 }
 if(Object.keys(value).some(key=>!allowed.includes(key))||Object.values(value).some(field=>field===null))return;
 // Preserve exact admitted fields; no result/name/command/body inference.
 return value as unknown as NotificationDescriptor;
}
export function sanitizeMessageRelation<T extends {node_id?:string;provenance?:unknown}>(node:T):T{
 const provenance=node.provenance;
 if(!object(provenance))return node;
 const hasMessage=Object.hasOwn(provenance,'message');
 const hasNotification=Object.hasOwn(provenance,'notification');
 if(!hasMessage&&!hasNotification)return node;
 const {message,notification,...independent}=provenance;
 const admitted=hasMessage?admitMessageProvenance(message,node.node_id):undefined;
 const admittedNotification=hasNotification?admitNotificationDescriptor(notification):undefined;
 if(admitted)Object.freeze(admitted);
 if(admittedNotification)Object.freeze(admittedNotification);
 const nextProvenance=Object.freeze({...independent,...(admitted?{message:admitted}:{}),...(admittedNotification?{notification:admittedNotification}:{})});
 return {...node,provenance:nextProvenance};
}
