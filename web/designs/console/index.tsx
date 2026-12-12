import { resolveConsoleLayout } from "./layout";
// Console design entry: loaded only through the registry.
import "@preact/signals"; // components re-render on the signals they read
import { render } from "preact";
import type { DesignContext, DesignModule } from "../../ui-core/src";
import { OverlayHost } from "./system/components/OverlayHost";
import { SchedulerContext } from "./system/scheduler-context";
import { StandaloneApp } from "./screens/StandaloneApp";
import type { StandaloneLaunch } from "../../ui-core/src/app-launch-route";
import { App } from "./screens/App";
import "./system/tokens/console.css";
import "./system/tokens/light.css";
import "./system/tokens/terminal.css";
import "./system/components.css";
import "./system/layout.css";

export const mount: DesignModule["mount"] = (target, context: DesignContext) => {
  const element = target as HTMLElement;
  render(<App context={context} />, element);
  return () => render(null, element);
};

export function mountStandalone(target: HTMLElement, context: DesignContext, launch?: StandaloneLaunch): void {
  render(<SchedulerContext.Provider value={context.model.scheduler}><OverlayHost>
    <StandaloneApp context={context} launch={launch} />
  </OverlayHost></SchedulerContext.Provider>, target);
}

export const layoutRejection = (source: string) => resolveConsoleLayout(source).rejection;
