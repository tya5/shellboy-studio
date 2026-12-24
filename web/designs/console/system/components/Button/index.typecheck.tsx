import { Button } from "./index";
import { HELD, running } from "../../connection-status";

// What a Button can do now is its `state`; the attributes that state writes are not props.
export const accepted = [
  <Button state={running("Saving")}>Save</Button>,
  <Button variant="ghost" icon label="Close" state={HELD}>x</Button>,
];

export const refused = [
  // @ts-expect-error disabled is the unavailable state
  <Button disabled>Save</Button>,
  // @ts-expect-error aria-disabled is the unavailable or running state
  <Button aria-disabled>Save</Button>,
  // @ts-expect-error aria-disabled is the unavailable or running state
  <Button variant="ghost" aria-disabled="true">Save</Button>,
  // @ts-expect-error aria-disabled is the unavailable or running state
  <Button variant="ghost" icon label="Close" aria-disabled>x</Button>,
  // @ts-expect-error aria-busy is the running state
  <Button aria-busy>Save</Button>,
  // @ts-expect-error aria-description is the running words or the reason
  <Button aria-description="Saving">Save</Button>,
];
