// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import type { AppLinkOwner, AppLinkTarget, LaunchSettlement } from "../../../ui-core/src/apps";
import { translator, type Route } from "../../../ui-core/src";
import { ConversationAppLinks } from "../screens/ConversationAppLink";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";

it.each(["unique", "missing", "duplicate", "refused", "expired"] as const)("settles a saved Conversation app action: %s", async mode => {
  const host = document.body.appendChild(document.createElement("div"));
  const owner: AppLinkOwner = { state: "connected", info: { protocol_version: 95, instance_id: "selected", capabilities: [] } };
  const chosen = { name: "new-board", folderKey: "new-folder" };
  const other = { name: "old-board", folderKey: "old-folder" };
  let activated = false;
  let selected: AppLinkTarget | undefined;
  let settle!: (result: LaunchSettlement) => void;
  const launched = new Promise<LaunchSettlement>(resolve => { settle = resolve; });
  const route = signal<Route>({ view: "conversation", threadId: "lead" });
  const model = { data: { owner: signal(owner) }, t: signal(translator("en")), selectedId: signal("lead"),
    navigate: (next: Route) => { route.value = next; },
    apps: {
      async resolveLink(folder: string) {
        expect(activated).toBe(true);
        expect(folder).toBe("repo-board");
        if (mode === "missing") return { kind: "missing" } as const;
        if (mode === "unique") return { kind: "unique", target: chosen, owner } as const;
        return { kind: "duplicate", owner, candidates: [
          { ...other, title: "First candidate", thread: "elsewhere" }, { ...chosen, title: "Preferred candidate", thread: "lead" },
        ] } as const;
      },
      openResolvedLink(resolvedOwner: AppLinkOwner, target: AppLinkTarget, values: Readonly<Record<string, string>>) {
        expect(resolvedOwner).toBe(owner);
        expect(values).toEqual({ view: "checks" });
        selected = target;
        return launched;
      },
    },
  };
  const facts = { text: "[Open checks](#/apps/repo-board?view=checks)" };
  try {
    act(() => render(<ConversationAppLinks model={model}>
      <Markdown {...facts} copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} />
    </ConversationAppLinks>, host));
    const opener = host.querySelector("button")!;
    expect(opener).toBeInstanceOf(HTMLButtonElement);
    expect(host.querySelector("a")).toBeNull();
    expect(opener.getAttribute("href")).toBeNull();
    const candidate = () => [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Preferred candidate"));
    const ready = domPublication(host, () => mode === "missing" ? !opener.hasAttribute("aria-busy") && !!host.querySelector('[role="status"]')
      : mode === "unique" ? false : !!candidate());
    activated = true;
    act(() => opener.click());
    if (mode !== "unique") await ready.promise;
    else ready.dispose();
    if (mode === "missing") {
      expect(selected).toBeUndefined();
      expect(route.value.view).toBe("conversation");
      return;
    }
    if (mode !== "unique") {
      expect(selected).toBeUndefined();
      candidate()!.focus();
      act(() => candidate()!.click());
      expect(document.activeElement).toBe(candidate());
    }
    if (mode === "refused" || mode === "expired") {
      const alert = domPublication(host, () => !!host.querySelector('[role="alert"]'));
      settle({ kind: "refused", refusal: { message: "Typed launch refusal", expiredLink: mode === "expired" } });
      await alert.promise;
      expect(document.activeElement).toBe(mode === "expired" ? opener : candidate());
      expect(!!candidate()).toBe(mode !== "expired");
      expect(route.value.view).toBe("conversation");
    } else {
      const ready = signalArrival(() => route.value.view === "apps" ? true : undefined);
      settle({ kind: "accepted", tab: { id: 1, owner, name: chosen.name, title: "Board", query: "view=checks", params: { view: "checks" },
        url: "/a/accepted/index.html", thread: undefined, threadTitle: undefined, threadState: "unbound", errors: [], send: { kind: "idle" } } });
      await ready.promise;
      expect(route.value).toEqual({ view: "apps", appName: chosen.name, appQuery: "view=checks" });
    }
    expect(selected).toMatchObject(chosen);
  } finally { act(() => render(null, host)); host.remove(); }
});
