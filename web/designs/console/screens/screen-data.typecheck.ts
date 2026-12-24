import type { AppModel } from "../../../ui-core/src";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { bridgeOpen, ownerInfo, ownerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

// Studio 558 step 12: the data a screen holds has no raw owner view, link state or link.
declare const model: AppModel;
declare const owners: OwnerSwitch;

// @ts-expect-error A screen takes ownerInfo, ownerScope or another named fact, not the owner view.
void model.data.owner;
// @ts-expect-error A screen takes bridgeOpen, not the link state.
void model.data.connection;
// @ts-expect-error A screen takes the named bridge actions (data.bridge), not the link.
void model.data.link;
// @ts-expect-error The enrolled owner's store reaches screens with the same type.
void owners.session.value?.data.owner;
// @ts-expect-error The named bridge actions have no generic call.
void model.data.bridge.call;

const scope = ownerScope(model.data);
// @ts-expect-error A captured owner scope is opaque; scopeInfo, scopeKey and ownerRefusal read it.
void scope.state;

// @ts-expect-error A named fact reads only the store's data, not a look-alike object with an owner member.
void ownerInfo({ owner: model.data.availability });

void [ownerInfo(model.data), scopeInfo(scope), bridgeOpen(model.data)];
