import { OWN_SEND_CAPACITY } from '../../data/src/protocol';

export type LocalSendAdmission = 'ready' | 'pendingphase' | 'slotsfull' | 'bytesfull';
const utf8 = new TextEncoder();
const RETAINED_TEXT_BYTES = 4 * 1024 * 1024;
/**
 * Local escrow limits only; ready does not grant owner/route mutation authority. The blocker, in order: this Thread's
 * open send, its count of unsaved accepted rows, then the page's bytes: the retained text bound, or a charge the
 * page's retained budget cannot hold (Studio #618).
 */
export function localSendAdmission(open:boolean, acceptedInThread:number, retained:readonly {text:string}[], text:string, charged:()=>boolean):LocalSendAdmission {
 if(open)return 'pendingphase';
 if(acceptedInThread>=OWN_SEND_CAPACITY)return 'slotsfull';
 const bytes=retained.reduce((sum,row)=>sum+utf8.encode(row.text).byteLength,utf8.encode(text).byteLength);
 return bytes>RETAINED_TEXT_BYTES||!charged()?'bytesfull':'ready';
}
