import { effect } from "@preact/signals-core";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { DesignContext, OpenApp } from "../../../ui-core/src";
import { appTabKey } from "../../../ui-core/src/apps";
import { standalonePath, type StandaloneLaunch } from "../../../ui-core/src/app-launch-route";
import { AppFrame } from "../system/components/AppFrame";
import { Notice } from "../system/components/Notice";
import { AppLaunch } from "./AppLaunch";
import { AppFolderField } from "./Apps";
import { connectionRefusal } from "../../../data/src";
import { ConnectionPrompt } from "./AuthPrompt";
import { useAppFrameRelay } from "./app-frame-relay";
import { ownerScope, type OwnerScope } from "../../../ui-core/src/owner-connection";

export function StandaloneApp({ context, launch }: { context: DesignContext; launch?: StandaloneLaunch }) {
  const { model } = context;
  const { apps, data } = model;
  const t = model.t.value;
  const builtin = context.prefs.value.theme;
  const fallback = useMemo(() => ({theme: builtin}), [builtin]);
  const frame = useAppFrameRelay(model, context.customThemes?.frameTheme?.value ?? fallback);
  const accepted = useSignal<OpenApp>();
  const retired = useSignal(false);
  const opener = useRef<HTMLAnchorElement>(null);
  const connection = model.connection.value, refusal = connectionRefusal(connection);
  const tab = accepted.value;

  useEffect(() => {
    if (!launch) return;
    let bound: OwnerScope | undefined;
    const stop = effect(() => {
      const owner = ownerScope(data);
      const connected = model.connection.value === "connected";
      if (bound && (bound !== owner || !connected)) {
        apps.leaveLaunch();
        const prior = accepted.peek();
        if (prior) apps.close(prior.name, prior.query);
        accepted.value = undefined;
        retired.value = true;
        return;
      }
      if (!connected || bound) return;
      bound = owner;
      apps.showLaunch(launch.name, launch.query, false, tab => {
        accepted.value = tab;
        const canonical = standalonePath(tab);
        history.replaceState(null, "", canonical);
      });
    });
    return () => { stop(); apps.leaveLaunch(); };
  }, [apps, data, launch, model]);

  useEffect(() => {
    if (!tab) return;
    document.title = tab.title;
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    // The manifest needs the session, and a browser sends no cookie for one unless the link asks.
    manifest.crossOrigin = "use-credentials";
    manifest.href = `${standalonePath({ name: tab.name, query: undefined })}manifest.webmanifest`;
    document.head.append(manifest);
    return () => { manifest.remove(); document.title = "Shellboy Studio"; };
  }, [tab]);

  if (tab) return <main class="standalone-app"><AppFrame title={tab.title} url={tab.url} hidden={false}
    frameRef={node => { const key = appTabKey(tab.name, tab.query); if (node) frame.current.set(key, node); else frame.current.delete(key); }} /></main>;

  const error = !launch ? t("apps.linkInvalid") : retired.value ? t("apps.standaloneRetired") : undefined;
  const form = !error && connection === "connected";
  return <main class="standalone-status">
    {error ? <Notice tone="bad">{error}</Notice> : refusal ? <ConnectionPrompt context={context} refusal={refusal} />
      : connection === "ownerDown" ? <Notice tone="wait">{t("apps.standaloneRetired")}</Notice>
      : !apps.launch.value?.spec && !apps.launch.value?.error ? <p role="status">{t("apps.standaloneLoading")}</p> : null}
    <a ref={opener} href="/">{t("apps.backToStudio")}</a>
    {form && <AppLaunch model={model} onClose={() => location.assign("/")} returnFocus={() => opener.current}
      folderField={(label, cwd, onChange, error) => <AppFolderField model={model} cwd={cwd} label={label} error={error} onChange={onChange} />} />}
  </main>;
}
