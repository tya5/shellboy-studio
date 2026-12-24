import type { OwnerView } from "../../../../data/src";
import type { OwnerScope, OwnerSource } from "../../../../ui-core/src/owner-connection";

/**
 * Test fakes for what a screen holds (Studio 558 step 12). A fake keeps the raw members the named facts read at run
 * time and is marked as the store's data; its other members keep their own types, so the compiler still checks them
 * against the members the screen's input names.
 */
export const screenData = <T extends object>(fake: T): T & OwnerSource => fake as T & OwnerSource;

/** A captured owner scope built from an owner view, as `ownerScope` captures one. */
export const scopeOf = (view: OwnerView): OwnerScope => view as unknown as OwnerScope;
