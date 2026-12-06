import { backToConnections, openConnection } from "./connection-navigation";
// @vitest-environment happy-dom
import "@preact/signals";
import { afterEach, expect, it } from 'vitest';
import { act } from 'preact/test-utils';
import { render } from '../../../test/mounted-render';
import { signal } from '@preact/signals-core';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { ConfigEditor, fieldOf } from "../../../ui-core/src/config";

import { mount as mountDesign } from '..';
import { idleScheduler } from '../../../test-support/manual-scheduler';

const mount: typeof mountDesign = (target, context) => mountDesign(target, { ...context, scheduler: idleScheduler });
import { App } from '../screens/App';
import { loadPrefs } from '../../../ui-core/src/prefs';
import type { DesignContext } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import type { Prefs } from '../../../ui-core/src';

let dispose: (() => void) | undefined;
afterEach(()=>{dispose?.();document.body.replaceChildren();});

const outputPath = ["connections", "proxy", "max_tokens"];
function outputEditor(api: string, reject = false) {
  let value: number | undefined;
  let hash = "initial";
  const values = () => ({ connections: { proxy: { api, extra_body: { provider_flag: true }, ...(value === undefined ? {} : { max_tokens: value }) } } });
  const publication = () => Promise.resolve({ ok: true as const, value: { loaded: { values: values() }, file: { valid: true, content_hash: hash, values: values() } } });
  let pending = publication();
  const sent: unknown[] = [];
  const unrelated = async () => { throw new Error("Unexpected connection action"); };
  const editor = new ConfigEditor({ configGet: () => pending, connectionTest: unrelated, credentialsClear: unrelated,
    configSet: async (expected, changes, _id, dispatch) => {
      expect(expected).toBe(hash);
      expect(dispatch?.selectedInstance).toBe("owner");
      expect(dispatch?.canSend()).toBe(true);
      dispatch?.onSent();
      sent.push(changes);
      if (reject) return { ok: false, error: { kind: "owner", code: "invalid_request", message: "Owner rejected maximum output tokens" } };
      value = changes[0]?.value as number | undefined;
      hash = String(value);
      return { ok: true, value: { written: true, content_hash: hash } };
    } });
  editor.observeInstance("owner", true, true);
  editor.ensure();
  return { editor, sent, values, ready: pending, publish() { pending = publication(); editor.configChanged(); return pending; },
    save(raw: string) { return editor.saveField(outputPath, raw, "int", editor.connectionAdmission("edit", "proxy", outputPath).intent); } };
}

it.each(["responses", "chat_completions", "anthropic_messages"])("saves and unsets only max_tokens for %s", async api => {
  const h = outputEditor(api);
  await h.ready;
  await h.save("4096");
  await h.publish();
  expect(h.editor.read.value.value?.file.values).toEqual(h.values());
  expect(h.values().connections.proxy.max_tokens).toBe(4096);
  await h.save("");
  await h.publish();
  expect(h.sent).toEqual([[{ field: "connections.proxy.max_tokens", value: 4096 }], [{ field: "connections.proxy.max_tokens" }]]);
  expect(h.values().connections.proxy.max_tokens).toBeUndefined();
  expect(h.values().connections.proxy.extra_body).toEqual({ provider_flag: true });
});

it("retains owner validation and refuses malformed integers without automatic writes", async () => {
  const h = outputEditor("responses", true);
  await h.ready;
  await h.save("1.5");
  expect(h.sent).toEqual([]);
  await h.save("32");
  expect(h.editor.fieldError.value?.reason).toBe("Owner rejected maximum output tokens");
  expect(h.sent).toEqual([[{ field: "connections.proxy.max_tokens", value: 32 }]]);
});

it.each([null, 'thread_override'] as const)('uses only the saved source (%s) for the output limit setting',async source=>{
 const r=await fixtureModel({route:'conversation',threadId:'lead',capabilities:['history.window','thread.settings'],configure(db){
  db.details.lead!.max_tokens=4096;
  db.history.lead=[{node_id:'saved-output-limit',kind:'assistant_response',selection:{ordinal:0},provenance:{attempt_id:'00000000-0000-4000-8000-000000000741',kind:'assistant_response',created_at:'2026-11-23T00:00:00Z',source_revision:1,output_limit:{stop:true,sent_max_tokens:4096,source,connection:'mock'}},items:[]}];
 }});
 const host=document.createElement('div');document.body.append(host);
 const context:DesignContext={model:r.model,prefs:signal(loadPrefs({read:()=>null,write:()=>{}},[{name:'console',themes:[{name:'light'}]}])),setPrefs:()=>{},designs:DESIGNS,submitToken:async()=>true};
 const unmount=mount(host,{model:r.model,designs:DESIGNS,prefs:context.prefs,setPrefs:()=>{},submitToken:async()=>true});
 dispose=()=>{unmount();r.model.dispose();r.data.stop();};
 await act(async()=>settle(r.t,r.db));
 const action=[...host.querySelectorAll('button')].find(button=>button.textContent==='Open output limit setting');
 expect(host.textContent).toContain('The output reached the maximum token limit (4.1k).');
 expect(host.querySelector('[title="The output reached the maximum token limit (4,096)."]')).not.toBeNull();
 if (source === null) expect(action).toBeUndefined();
 else {
  expect(action).toBeDefined();
  await act(async()=>{action!.click();await settle(r.t,r.db);});
  const row=host.querySelector<HTMLElement>('[data-setting-id="thread.max_tokens"]');
  expect(r.model.panelTab.value).toBe('settings');
  expect(row?.dataset.highlighted).toBe('true');
  expect(row?.contains(document.activeElement)).toBe(true);
 }
 expect(r.t.calls('thread.set')).toHaveLength(0);
});
