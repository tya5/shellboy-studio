import type { OwnerInfo, OwnerView, ProtocolRefusal, ShellboyData } from "../../data/src";

// Connectedness (Studio 558 #13) has one source. Whether the owner is readable is `model.connection`
// (`data.availability`). Screens never read the owner view signal, the link state signal or an owner view's fields
// (designs/console/system/check-count-slots.mjs); they take the named facts below.

type OwnerData = Pick<ShellboyData, "owner">;

/** The connected owner's identity; undefined while no owner is connected. */
export function ownerInfo(data: OwnerData): OwnerInfo | undefined {
  return scopeInfo(data.owner.value);
}

/** `ownerInfo` without subscribing, for a check at the moment of an action or a reply. */
export function peekOwnerInfo(data: OwnerData): OwnerInfo | undefined {
  return scopeInfo(data.owner.peek());
}

/** The owner lifetime screen state belongs to. Compare it by identity; it names no fact a screen may read. */
export function ownerScope(data: OwnerData): OwnerView {
  return data.owner.value;
}

/** `ownerScope` without subscribing. */
export function peekOwnerScope(data: OwnerData): OwnerView {
  return data.owner.peek();
}

/** The identity of a captured owner scope; undefined unless that scope was a connected owner. */
export function scopeInfo(scope: OwnerView): OwnerInfo | undefined {
  return scope.state === "connected" ? scope.info : undefined;
}

/** A remount key that follows the owner lifetime: the connected instance, else the owner's state word. */
export function scopeKey(scope: OwnerView): string {
  return (scope.state === "connected" ? scope.info.instance_id : undefined) ?? scope.state;
}

/** Core refused this Studio's protocol (the incompatible-Core notice). */
export function ownerRefusal(scope: OwnerView): ProtocolRefusal | undefined {
  return scope.state === "protocol_refused" ? scope.refusal : undefined;
}

/** The bridge link to this Studio is open. A link fact, not the owner's readability (that is `model.connection`). */
export function bridgeOpen(data: Pick<ShellboyData, "connection">): boolean {
  return data.connection.value === "open";
}

/**
 * The Core mark's owner facts (#14, kept apart from `model.connection`): Core answers (`running`), Studio is still
 * reaching it (`connecting`: the link connects, or is open before the owner reports), or Core answered that it is not
 * usable (`absent`: unreachable or protocol refused).
 */
export function coreOwnerFacts(data: Pick<ShellboyData, "owner" | "connection">): { running: boolean; connecting: boolean; absent: boolean } {
  const owner = data.owner.value, link = data.connection.value;
  return { running: owner.state === "connected", connecting: link === "connecting" || link === "open" && owner.state === "unknown",
    absent: owner.state === "unreachable" || owner.state === "protocol_refused" };
}

/** The owner instance whose paths the Core path picker browses: the readable owner, when it offers browsing here. */
export function pathBrowseOwner(data: Pick<ShellboyData, "owner" | "pathBrowse" | "availability">): string | undefined {
  return data.pathBrowse.value === "available" && data.availability.value === "connected" ? ownerInfo(data)?.instance_id ?? undefined : undefined;
}

/** Why the Core path picker is not offered. The owner's own reason counts only while the link is open. */
export function pathBrowseUnavailable(data: Pick<ShellboyData, "pathBrowse" | "connection">): "picker.remote" | "picker.rescue" | "picker.unavailable" {
  if (bridgeOpen(data)) {
    switch (data.pathBrowse.value) {
      case "remote_owner": return "picker.remote";
      case "rescue_session": return "picker.rescue";
    }
  }
  return "picker.unavailable";
}
