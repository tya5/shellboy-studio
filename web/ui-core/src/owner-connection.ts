import type { OwnerInfo, OwnerView, ShellboyData } from "../../data/src";

// Connectedness (Studio 558 #13) has one owner: whether the owner is readable is `model.connection`
// (`data.availability`). This module only names which owner a read or an action targets, so screens never
// narrow `OwnerView` or compare link states themselves (designs/console/system/check-count-slots.mjs).

/** The connected owner's identity; undefined while no owner is connected. */
export function ownerInfo(owner: OwnerView): OwnerInfo | undefined {
  return owner.state === "connected" ? owner.info : undefined;
}

type PathBrowseData = Pick<ShellboyData, "owner" | "pathBrowse" | "connection">;

/** The owner instance whose paths the Core path picker browses: the readable owner, when it offers browsing here. */
export function pathBrowseOwner(data: PathBrowseData): string | undefined {
  return data.pathBrowse.value === "available" && data.connection.value === "open" ? ownerInfo(data.owner.value)?.instance_id ?? undefined : undefined;
}

/** Why the Core path picker is not offered. The owner's own reason counts only while the link is open. */
export function pathBrowseUnavailable(data: Pick<PathBrowseData, "pathBrowse" | "connection">): "picker.remote" | "picker.rescue" | "picker.unavailable" {
  if (data.connection.value === "open") {
    switch (data.pathBrowse.value) {
      case "remote_owner": return "picker.remote";
      case "rescue_session": return "picker.rescue";
    }
  }
  return "picker.unavailable";
}
