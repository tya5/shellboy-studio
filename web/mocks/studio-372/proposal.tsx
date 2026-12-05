import { useRef, useState } from "preact/hooks";
import { Button } from "../../designs/console/system/components/Button";
import { Icon } from "../../designs/console/system/components/Icon";
import { Markdown } from "../../designs/console/system/components/Message";
import { OverlayHost } from "../../designs/console/system/components/OverlayHost";
import { Section, SectionBody } from "../../designs/console/system/components/Section";
import { Switch } from "../../designs/console/system/components/Switch";
import { useRowMenu } from "../../designs/console/system/components/useRowMenu";
import { WorkSheet } from "../../designs/console/system/components/WorkSheet";

export const words = {
  en: { title: "Instructions", globalHelp: "Global layers, in the order Core applies them. Changes apply from the next reply.", threadHelp: "Layers for this Thread, in the order Core applies them.", add: "Add instruction", global: "Global", folder: "Working folder", thread: "Thread", inline: "Inline text", applied: "Applied", next: "From the next reply", off: "Off", on: "On", view: "View content", settings: "Open Settings", close: "Close", edit: "Edit", remove: "Remove", more: "More actions", copy: "Copy", copied: "Copied", failed: "Couldn't copy" },
  ja: { title: "指示", globalHelp: "すべてのスレッドに適用する指示を Core の適用順に表示します。変更は次の返信から反映されます。", threadHelp: "このスレッドの指示を Core の適用順に表示します。", add: "指示を追加", global: "全体", folder: "作業フォルダー", thread: "スレッド", inline: "直接入力", applied: "適用済み", next: "次の返信から", off: "オフ", on: "オン", view: "内容を見る", settings: "設定を開く", close: "閉じる", edit: "編集", remove: "削除", more: "その他の操作", copy: "コピー", copied: "コピーしました", failed: "コピーできませんでした" },
} as const;

type Copy = typeof words[keyof typeof words];
type Layer = { id: string; name: string; source?: string; kind: "global" | "folder" | "thread"; enabled: boolean; status: "applied" | "next" | "off"; markdown: string };
const examples = (lang: keyof typeof words): Layer[] => {
  const ja = lang === "ja";
  return [
    { id: "studio", name: "agent-pointer.md", source: "studio/agent-pointer.md", kind: "global", enabled: true, status: "applied", markdown: ja ? "# Studio の指示\n\nアプリを作る前に Studio のガイドを読んでください。" : "# Studio instructions\n\nRead the Studio guide before building an app." },
    { id: "conventions", name: ja ? "プロジェクトの方針" : "Project conventions", kind: "global", enabled: true, status: "applied", markdown: ja ? "プロジェクトの方針\n\n既存の部品を再利用してください。" : "Project conventions\n\nReuse existing components." },
    { id: "review", name: ja ? "レビューのメモ" : "Review checklist", kind: "global", enabled: false, status: "off", markdown: ja ? "レビューのメモ\n\n変更点と確認方法を記録してください。" : "Review checklist\n\nRecord what changed and how you verified it." },
    { id: "agents", name: "AGENTS.md", source: "/home/me/dev/shellboy/AGENTS.md", kind: "folder", enabled: true, status: "next", markdown: ja ? "# 作業フォルダーの指示\n\nこのフォルダーのテストを実行してください。" : "# Working folder instructions\n\nRun the tests for this folder." },
    { id: "reply", name: ja ? "返信は短く" : "Keep replies brief", kind: "thread", enabled: false, status: "off", markdown: ja ? "返信は短く\n\n要点から始めてください。" : "Keep replies brief\n\nStart with the result." },
  ];
};

function Row({ layer, thread, w, open }: { layer: Layer; thread: boolean; w: Copy; open(layer: Layer, opener: HTMLElement | null): void }) {
  const inherited = thread && layer.kind === "global";
  const [enabled, setEnabled] = useState(layer.enabled);
  const [changed, setChanged] = useState(false);
  const status = enabled ? (changed ? "next" : layer.status) : "off";
  const opener = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu(thread ? undefined : { label: `${w.more}: ${layer.name}`, entries: [
    { key: "view", label: w.view, icon: "list.openDetail", modalHandoff: true, onSelect: () => open(layer, opener.current) },
    { key: "edit", label: w.edit, icon: "list.openDetail", disabled: true },
    { key: "sep", separator: true },
    { key: "remove", label: w.remove, icon: "action.delete", destructive: true, disabled: true },
  ] });
  return <li class="mock-layer">
    <div class="stack mock-layer-identity">
      <Button variant="ghost" class="mock-layer-name" buttonRef={opener} aria-label={`${w.view}: ${layer.name}`} onClick={() => open(layer, opener.current)}>
        <span>{layer.name}</span><Icon role="list.openDetail" size="small" />
      </Button>
      <div class={`muted caption${layer.source ? " mono" : ""}`}>{layer.source ?? w.inline}</div>
    </div>
    {thread && <div class="mock-layer-status"><span class="muted caption">{w[layer.kind]}</span><span class="caption" data-mock-state={status}>{w[status]}</span></div>}
    <div class="mock-layer-actions" data-row-menu-owner="" {...menu.rowHandlers}>
      {inherited ? <Button variant="ghost" href={`?surface=settings&variant=after&lang=${document.documentElement.lang}`} aria-label={`${w.settings}: ${layer.name}`}>
        <span>{w.settings}</span><Icon role="list.openDetail" size="small" />
      </Button> : <Switch checked={enabled} label={layer.name} stateLabel={w[enabled ? "on" : "off"]} onChange={value => { setEnabled(value); setChanged(true); }} />}
      {menu.trigger}{menu.menu}
    </div>
  </li>;
}

export function Preview({ thread, lang, showPreview }: { thread: boolean; lang: keyof typeof words; showPreview: boolean }) {
  const w = words[lang];
  const all = examples(lang);
  const layers = thread ? all : all.filter(layer => layer.kind === "global");
  const [active, show] = useState<Layer | undefined>(showPreview ? all.find(layer => layer.id === (thread ? "agents" : "studio")) : undefined);
  const opener = useRef<HTMLElement | null>(null);
  return <OverlayHost>
    <Section title={w.title} sub={thread ? w.threadHelp : w.globalHelp} actions={thread ? undefined : <Button variant="primary" aria-disabled="true">{w.add}</Button>}>
      <SectionBody><ol class="mock-layer-list">{layers.map(layer => <Row key={layer.id} layer={layer} thread={thread} w={w} open={(next, trigger) => { opener.current = trigger; show(next); }} />)}</ol></SectionBody>
    </Section>
    {active && <WorkSheet open title={active.name} close={{ label: w.close, focus: "initial" }} onClose={() => show(undefined)} getReturnFocusTarget={() => opener.current}>
      <p class={active.source ? "mono" : undefined}>{active.source ?? w.inline}</p>
      <Markdown text={active.markdown} copyLabel={w.copy} copiedLabel={w.copied} copyFailedLabel={w.failed} />
    </WorkSheet>}
  </OverlayHost>;
}
