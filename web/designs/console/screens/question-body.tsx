import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useMemo, useState } from "preact/hooks";
import type { AppModel, DesignContext } from "../../../ui-core/src";
import { parsePortableAppLink } from "../../../ui-core/src/app-launch-route";
import type { AnswerSchema } from "../../../data/src/typed-answer";
import { Cancel } from "../../../data/src";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";
import { imageKey, markdownImages, type MarkdownImage } from "../system/components/Message/markdown";
import { HistoryBodies, readHistoryBody } from "../../../ui-core/src/history-bodies";
import { ownerScope, peekOwnerScope } from "../../../ui-core/src/owner-connection";
import { Button } from "../system/components/Button";
import { Markdown, MarkdownImageBox, MessageAppLinks, MessageAppSample } from "../system/components/Message";
import { QuestionSample } from "../system/components/QuestionCard";
import { EmbeddedAppHost } from "./LayoutApp";
import { HELD, running } from "../system/connection-status";
import { Notice } from "../system/components/Notice";
import { ConversationFileFeedback, ConversationFileLinks } from "./ConversationFileLink";
import { ConversationAppLinks } from "./ConversationAppLink";

export function useQuestionBody(model: AppModel | undefined, id?: string, threadId?: string | null, held?: string, schema?: AnswerSchema) {
  const data = model?.data;
  const owner = data && ownerScope(data);
  const bodies = useMemo(() => model && new HistoryBodies(model.retainedBodies), [model, id, threadId, owner]);
  const [settled, setSettled] = useState<HistoryBodies>();
  useLayoutEffect(() => bodies && id ? bodies.pin(HistoryBodies.key(id)) : undefined, [bodies, id]);
  useLayoutEffect(() => model && held ? model.retainedBodies.pin(HistoryBodies.key(held)) : undefined, [model, held]);
  const canRead = !!data && !!id && !!threadId;
  const read = (manual: boolean) => {
    if (!model || !data || !bodies || !id || !threadId || !owner) return;
    const current = () => bodies.active && peekOwnerScope(data) === owner;
    void readHistoryBody(data.operations, data.threadContext(threadId), bodies, { nodeId: id, ordinal: undefined },
      () => model.t.peek(), { current, manual, onePage: true }).then(() => { if (current()) setSettled(bodies); });
  };
  useLayoutEffect(() => {
    if (id && !bodies?.get(id)?.text) read(false);
    return () => bodies?.dispose();
  }, [bodies]);
  const body = id ? bodies?.get(id) : undefined;
  // One admitted text gives the body, its picture plan and its base folder, shown together; a relative choice picture's
  // folder is the asking Thread's, from one read of its own (Studio issue 743). The wanted and the shown question keep theirs
  // while the data directory stays, also over a lost connection, so a sample's page stays with its question.
  const dir = data?.ownerDataDir.value;
  const [roles, setRoles] = useState<{ dir: typeof dir; wanted?: Role; held?: Role }>();
  const roleOf = (key: string | undefined) => roles && roles.dir === dir ? [roles.wanted, roles.held].find(role => role?.id === key) : undefined;
  const text = body?.text, saved = body?.cwd;
  useLayoutEffect(() => {
    if (!data || !id || text === undefined) return;
    const plan = schema && picturePlan(text, schema), known = roleOf(id);
    const settle = (cwd: string | undefined) => setRoles(prev => ({ dir, wanted: { id, text, plan, cwd },
      held: prev && prev.dir === dir && held !== id ? [prev.wanted, prev.held].find(role => role?.id === held) : undefined }));
    if (!plan?.relative || saved !== undefined || known?.plan?.relative || !threadId) return settle(saved ?? known?.cwd);
    const cancel = new Cancel();
    void data.operations.threadGet(data.threadContext(threadId), { cancel }).then(out => { if (!cancel.cancelled) settle(out.ok ? out.value.cwd : undefined); });
    return () => cancel.cancel();
  }, [data, owner, dir, id, threadId, text, saved, schema]);
  return { bodies, canRead, shown: roleOf, ready: !canRead || (text !== undefined ? roleOf(id)?.text === text : settled === bodies || !!body && !body.loading), read };
}

type Role = { id: string; text: string; plan: PicturePlan | undefined; cwd: string | undefined };
type Read = ReturnType<typeof useQuestionBody>;

/** The links of one question's body, bound to its asking Thread for as long as the body is shown. */
function useBodyScope(model: AppModel, id: string, threadId: string | null | undefined, bound = true) {
  const owner = ownerScope(model.data);
  const handle = bound ? model.bindingFor(threadId ?? undefined)?.handle : undefined;
  const scope = useMemo(() => {
    let live = true;
    return { threadId: threadId ?? undefined, handle, retire: () => { live = false; }, capture: (check: () => boolean) => () => live && check() };
  }, [model, owner, id, threadId, handle]);
  useLayoutEffect(() => scope.retire, [scope]);
  return scope;
}

/**
 * A field's choices and the body's images (Studio issue 743): an image belongs to the choice whose title equals its alt
 * text exactly. Only when every choice (2 to 4) has exactly one, and no two share one, do they move; else none does.
 */
export function tieChoicePictures(images: readonly MarkdownImage[], choices: readonly { const: string; title: string }[]) {
  if (choices.length < 2 || choices.length > 4) return;
  const found = choices.map(choice => images.filter(image => image.alt === choice.title));
  if (found.some(matches => matches.length !== 1) || new Set(found.map(([image]) => imageKey(image!))).size !== choices.length) return;
  return new Map(choices.map((choice, i) => [choice.const, found[i]![0]!]));
}

/** One question's plan: the ties of its fields (a picture two fields tie stays in the body), the images that leave the body, and whether one needs a folder. */
export function picturePlan(text: string, schema: AnswerSchema) {
  const images = markdownImages(text);
  const ties = Object.entries(schema.properties).flatMap(([key, property]) => {
    const tied = property.type === "string" && property.oneOf ? tieChoicePictures(images, property.oneOf) : undefined;
    return tied ? [[key, tied] as const] : [];
  });
  const uses = new Map<string, number>();
  for (const [, tied] of ties) for (const image of tied.values()) uses.set(imageKey(image), (uses.get(imageKey(image)) ?? 0) + 1);
  const fields = new Map(ties.filter(([, tied]) => [...tied.values()].every(image => uses.get(imageKey(image)) === 1)));
  if (!fields.size) return;
  const pictures = [...fields.values()].flatMap(tied => [...tied.values()]);
  const relative = pictures.some(image => { const path = fileDestination(image.src); return !!path && !resolveFileDestination(path); });
  return { fields: fields as ReadonlyMap<string, ReadonlyMap<string, MarkdownImage>>, moved: new Set(pictures.map(imageKey)), relative };
}
type PicturePlan = NonNullable<ReturnType<typeof picturePlan>>;

/** A choice's picture: the body's own image, resolved against the question's folder only. */
function ChoicePicture({ model, id, threadId, cwd, image }: { model: AppModel; id: string; threadId?: string | null; cwd: string | undefined; image: MarkdownImage }) {
  return <ConversationFileLinks model={model} scope={useBodyScope(model, id, threadId, false)} node={{ cwd }}><MarkdownImageBox image={image} /></ConversationFileLinks>;
}

/** The shown question's pictures by field and choice value, the images that leave its body, and how one is drawn. */
export function useChoicePictures(model: AppModel | undefined, read: Read, id: string | undefined, threadId: string | null | undefined) {
  const role = id ? read.shown(id) : undefined;
  return useMemo(() => role?.plan && model && { fields: role.plan.fields, moved: role.plan.moved,
    show: (image: MarkdownImage) => <ChoicePicture model={model} id={role.id} threadId={threadId} cwd={role.cwd} image={image} /> }, [model, role, threadId]);
}

/** Where a question's App sample may run: the App host's context, and whether the person chose the question (Studio issue 743). */
export type SampleHost = { context: DesignContext; chosen: boolean; choose?: () => void; narrow?: boolean };

export function QuestionBody({ model, excerpt, id, threadId, read, active = true, moved, sample }: {
  model: AppModel; excerpt: string; id: string; threadId?: string | null; read: Read; active?: boolean; moved?: ReadonlySet<string> | undefined; sample?: SampleHost | undefined;
}) {
  const t = model.t.value;
  const scope = useBodyScope(model, id, threadId);
  const shown = read.shown(id);
  // One decision for the card's App name and sample: another Studio's question has no App action and fetches nothing.
  const reachable = model.data.pathBrowse.value !== "remote_owner";
  const drawSample = useCallback((href: string, name: ComponentChildren) => sample && <AppSample host={sample} href={href} name={name} threadId={threadId} reachable={reachable} />, [sample?.context, sample?.chosen, sample?.narrow, threadId, reachable]);
  const markdown = shown?.text && <Markdown text={shown.text} moved={moved} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />;
  const body = read.bodies?.get(id);
  const failed = body?.error || active && read.ready && !body?.text;
  const state = !active ? HELD : body?.loading ? running(t("convo.loadingBody")) : undefined;
  return <>
    {shown?.text ? <ConversationFileFeedback model={model} scope={scope}><ConversationFileLinks model={model} scope={scope} node={{ cwd: shown.cwd }}>
      <MessageAppSample.Provider value={sample && drawSample}>{reachable
        ? <ConversationAppLinks model={model} lifetime={scope}>{markdown}</ConversationAppLinks> : <MessageAppLinks.Provider value={undefined}>{markdown}</MessageAppLinks.Provider>}
      </MessageAppSample.Provider>
    </ConversationFileLinks></ConversationFileFeedback> : excerpt}
    {failed ? <Notice tone="bad" actions={read.canRead && <Button variant="retry" state={state} onClick={() => read.read(true)}>{t("action.retry")}</Button>}>{t("work.textUnavailable")}</Notice>
      : body?.continuation !== undefined ? <Button variant="ghost" state={state} onClick={() => read.read(true)}>{t("convo.fullMessage")}</Button> : null}
  </>;
}

function AppSample({ host, href, name, threadId, reachable }: { host: SampleHost; href: string; name: ComponentChildren; threadId?: string | null | undefined; reachable: boolean }) {
  const t = host.context.model.t.value;
  const link = parsePortableAppLink(href);
  const launch = useMemo(() => link && threadId ? { threadId, folder: link.folder, params: link.values } : undefined, [href, threadId]);
  // No App runs before the person chose its question.
  const idle = !launch ? <p>{t("apps.linkMissing")}</p> : !reachable ? <p>{t("artifact.noPreview")}</p>
    : host.chosen ? undefined : <Button variant="ghost" onClick={host.choose}>{t("artifact.openApp")}</Button>;
  return launch ? <EmbeddedAppHost context={host.context} launch={launch} sample={{ name, idle, narrow: host.narrow }} /> : <QuestionSample name={name} narrow={host.narrow}>{idle}</QuestionSample>;
}
