import type { OwnerView } from "../../../../data/src";
import type { OwnerScope, ScreenData } from "../../../../ui-core/src/owner-connection";

/**
 * Test fakes for what a screen holds (Studio 558 step 12). A fake keeps the raw members the named facts read at run
 * time; the screen under test sees only the screen type, as in production.
 */
export const screenData = (fake: object): ScreenData => fake as ScreenData;

/** A captured owner scope built from an owner view, as `ownerScope` captures one. */
export const scopeOf = (view: OwnerView): OwnerScope => view as unknown as OwnerScope;
