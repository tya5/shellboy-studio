import { installMountedClock } from "../../test/mounted-clock";
import { fixtureModel as createModel } from "./fixture";

export function fixtureModel(...args: Parameters<typeof createModel>) {
  installMountedClock();
  return createModel(...args);
}
