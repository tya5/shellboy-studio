import type { OwnerInfo, OwnerView, ProtocolRefusal, ShellboyData } from "../../data/src";
import type { OwnerSource } from "../../data/src/store";
export type { OwnerSource };

// Connectedness (Studio 558 #13) has one source. Whether the owner is readable is `model.connection`
// (`data.availability`). Screens hold `ScreenData`, which has no raw owner view, link state or link: they
// take the named facts below and the named bridge actions (`data.bridge`).

type RawMember = "owner" | "connection" | "link";

/** The data layer as ui-core hands it to designs and the app hands it on (Studio 558 step 12). */
export type ScreenData = Omit<ShellboyData, RawMember>;

/** The one reader of the raw members. Every OwnerSource is a ShellboyData at run time. */
function raw(data: OwnerSource): Pick<ShellboyData, RawMember> {
  return data as unknown as ShellboyData;
}

declare const ownerScopeBrand: unique symbol;
/** A captured owner lifetime. Compare it by identity; only `scopeInfo`, `scopeKey` and `ownerRefusal` read it. */
export type OwnerScope = { readonly [ownerScopeBrand]: true };

const viewOf = (scope: OwnerScope) => scope as unknown as OwnerView;

/** The connected owner's identity; undefined while no owner is connected. */
export function ownerInfo(data: OwnerSource): OwnerInfo | undefined {
  return connectedInfo(raw(data).owner.value);
}

/**
 * The Core record (Studio issue 603): the last connected owner's facts, kept over a lost connection and replaced by the
 * next connected owner. What a screen shows reads it; whether an action may run now reads `model.connection`.
 */
export function recordInfo(data: OwnerSource): OwnerInfo | undefined {
  return (data as unknown as ShellboyData).ownerRecord.value;
}

/**
 * The connected owner proves it has no such operation. A lost connection proves nothing: that is the status bar's fact
 * (Studio issue 676).
 */
export function ownerLacks(data: OwnerSource, capability: string): boolean {
  const info = ownerInfo(data);
  return info !== undefined && !info.capabilities.includes(capability);
}

/** `ownerInfo` without subscribing, for a check at the moment of an action or a reply. */
export function peekOwnerInfo(data: OwnerSource): OwnerInfo | undefined {
  return connectedInfo(raw(data).owner.peek());
}

/** The owner lifetime screen state belongs to. Compare it by identity; it names no fact a screen may read. */
export function ownerScope(data: OwnerSource): OwnerScope {
  return raw(data).owner.value as unknown as OwnerScope;
}

/** `ownerScope` without subscribing. */
export function peekOwnerScope(data: OwnerSource): OwnerScope {
  return raw(data).owner.peek() as unknown as OwnerScope;
}

/** The identity of a captured owner scope; undefined unless that scope was a connected owner. */
export function scopeInfo(scope: OwnerScope): OwnerInfo | undefined {
  return connectedInfo(viewOf(scope));
}

function connectedInfo(view: OwnerView): OwnerInfo | undefined {
  return view.state === "connected" ? view.info : undefined;
}

/** A remount key that follows the owner lifetime: the connected instance, else the owner's state word. */
export function scopeKey(scope: OwnerScope): string {
  const view = viewOf(scope);
  return connectedInfo(view)?.instance_id ?? view.state;
}

/** Core refused this Studio's protocol (the incompatible-Core notice). */
export function ownerRefusal(scope: OwnerScope): ProtocolRefusal | undefined {
  const view = viewOf(scope);
  return view.state === "protocol_refused" ? view.refusal : undefined;
}

/** The bridge link to this Studio is open. A link fact, not the owner's readability (that is `model.connection`). */
export function bridgeOpen(data: OwnerSource): boolean {
  return raw(data).connection.value === "open";
}

/**
 * The Core mark's owner facts (#14, kept apart from `model.connection`): Core answers (`running`), Studio is still
 * reaching it (`connecting`: the link connects, or is open before the owner reports), or Core answered that it is not
 * usable (`absent`: unreachable or protocol refused).
 */
export function coreOwnerFacts(data: OwnerSource): { running: boolean; connecting: boolean; absent: boolean } {
  const owner = raw(data).owner.value, link = raw(data).connection.value;
  return { running: owner.state === "connected", connecting: link === "connecting" || link === "open" && owner.state === "unknown",
    absent: owner.state === "unreachable" || owner.state === "protocol_refused" };
}

/** The owner instance whose paths the Core path picker browses: the readable owner, when it offers browsing here. */
export function pathBrowseOwner(data: OwnerSource & Pick<ScreenData, "pathBrowse" | "availability">): string | undefined {
  return data.pathBrowse.value === "available" && data.availability.value === "connected" ? ownerInfo(data)?.instance_id ?? undefined : undefined;
}

/** Why the Core path picker is not offered. The owner's own reason counts only while the link is open. */
export function pathBrowseUnavailable(data: OwnerSource & Pick<ScreenData, "pathBrowse">): "picker.remote" | "picker.rescue" | "picker.unavailable" {
  if (bridgeOpen(data)) {
    switch (data.pathBrowse.value) {
      case "remote_owner": return "picker.remote";
      case "rescue_session": return "picker.rescue";
    }
  }
  return "picker.unavailable";
}
