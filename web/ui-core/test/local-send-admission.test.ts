import {expect,it} from 'vitest';
import {OWN_SEND_CAPACITY} from '../../data/src/protocol';
import {localSendAdmission} from '../src/local-send-admission';
it('preserves pending precedence and slots-first capacity without mutating escrow',()=>{
 const rows=Array.from({length:OWN_SEND_CAPACITY},()=>Object.freeze({text:'x'}));
 expect(localSendAdmission(true,rows.length,rows,'x'.repeat(4194305),()=>false)).toBe('pendingphase');
 expect(localSendAdmission(false,rows.length,rows,'x'.repeat(4194305),()=>false)).toBe('slotsfull');expect(rows).toHaveLength(OWN_SEND_CAPACITY);
});
it('counts rows per Thread and bytes per page (#618)',()=>{
 const elsewhere=Array.from({length:OWN_SEND_CAPACITY},()=>Object.freeze({text:'x'}));
 expect(localSendAdmission(false,0,elsewhere,'x',()=>true)).toBe('ready');
 expect(localSendAdmission(false,0,[{text:'x'.repeat(4194304)}],'x',()=>true)).toBe('bytesfull');
 // A charge the page's retained budget cannot hold is the same byte blocker (#618).
 expect(localSendAdmission(false,0,[],'x',()=>false)).toBe('bytesfull');
});
it('recomputes edited UTF8 bytes at the exact retained limit without latching old errors',()=>{
 const rows=[{text:'x'.repeat(4194301)}];
 expect(localSendAdmission(false,1,rows,'あ',()=>true)).toBe('ready');
 expect(localSendAdmission(false,1,rows,'あx',()=>true)).toBe('bytesfull');
 expect(localSendAdmission(false,1,rows,'xx',()=>true)).toBe('ready');
});
