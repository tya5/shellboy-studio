// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ShellboyData, type ThreadDeleteSetPreview } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { ThreadActionScope } from "../../../data/src/thread-action-scope";
import { FakeTransport } from "../../../data/test/harness";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { AppModel, noPending } from "../../../ui-core/src";
import { ThreadActions } from "../../../ui-core/src/branching";
import { OverlayHost } from "../system/components/OverlayHost";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";

it("confirms with the original exact-set preview after a Locations publication", async () => {
  const transport = new FakeTransport();
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport });
  const model = new AppModel({ data, scheduler: idleScheduler, pending: noPending, lang: "en" });
  const actions = new ThreadActions(data.operations, new ThreadActionScope());
  const run = vi.spyOn(actions, "run");
  const ids = ["thread-a"];
  const marker = { thread_count: 1, ids_hash: "a".repeat(64) };
  const accepted: ThreadDeleteSetPreview = { thread_ids: ids, targets: [], deletable_now: true, preview_marker: marker };
  const preview = vi.spyOn(data.operations, "threadDeleteSetPreview").mockResolvedValue({ ok: true, value: accepted });
  const dispatch = vi.spyOn(data.operations, "threadDeleteSet").mockImplementation(() => new Promise(() => {}));
  const host = document.body.appendChild(document.createElement("div"));
  try {
    model.start();
    transport.open();
    transport.push({ t: "hello", bridge_version: "test", owner: { state: "connected", info: {
      protocol_version: 96, instance_id: "core-a", operation_epoch: "exact", capabilities: [],
    } } });
    actions.startSelection();
    const session = actions.selection.peek().session;
    actions.toggleSelectedThread(session, ids[0]!, "Thread A", false);
    actions.reviewSelectedDelete(session, true);
    const draw = () => render(<OverlayHost><ThreadDeleteDialog model={model} actions={actions}
      target={{ threadIds: ids, session, titleOf: () => "Thread A" }} getReturnFocusTarget={() => null} onClose={() => {}} />
    </OverlayHost>, host);
    act(draw);
    expect(preview).toHaveBeenCalledWith(ids);
    await run.mock.results[0]!.value;
    act(draw);
    const confirm = [...host.querySelectorAll("button")].find(button => button.textContent === model.t.peek()("thread.deleteSetConfirm"));
    expect(confirm).toBeDefined();
    const locations = { config_path: null, data_dir: "/selected-core/data" };
    act(() => transport.push({ t: "owner_locations", instance_id: "core-a", operation_epoch: "exact", locations }));
    expect(data.ownerLocations.peek()).toEqual(locations);
    expect(confirm!.isConnected).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
    act(() => confirm!.click());
    expect(dispatch).toHaveBeenCalledWith(ids, marker);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
