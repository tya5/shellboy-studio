import { render as renderView } from "preact";
import { installMountedClock } from "./mounted-clock";

export const render: typeof renderView = (node, parent) => {
  if (node != null) installMountedClock();
  renderView(node, parent);
};
