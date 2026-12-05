import { createElement, render as renderView } from "preact";
import { SchedulerContext } from "../designs/console/system/scheduler-context";
import { idleScheduler } from "../test-support/manual-scheduler";

export function render(node: Parameters<typeof renderView>[0], parent: Parameters<typeof renderView>[1], scheduler = idleScheduler) {
  renderView(node == null ? null : createElement(SchedulerContext.Provider, { value: scheduler }, node), parent);
}
