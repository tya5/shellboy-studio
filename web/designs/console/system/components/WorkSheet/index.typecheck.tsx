import { WorkSheet } from "./index";
import { translator } from "../../../../../ui-core/src/i18n";

const common = { t: translator("en"), open: true, title: "Sheet", onClose() {}, getReturnFocusTarget: () => null } as const;
const action = <button type="button">Do</button>;

// Footer props exist only with a footer placement: a header sheet would drop them.
export const accepted = [
  <WorkSheet {...common} close={{}}>body</WorkSheet>,
  <WorkSheet {...common} close={{ placement: "footer" }} footerActions={action}>body</WorkSheet>,
  <WorkSheet {...common} close={{ placement: "compact-footer" }} footerActions={action}>body</WorkSheet>,
];

export const refused = [
  // @ts-expect-error footerActions need a footer placement
  <WorkSheet {...common} close={{}} footerActions={action}>body</WorkSheet>,
  // @ts-expect-error footerActions need a footer placement
  <WorkSheet {...common} close={{ placement: "header" }} footerActions={action}>body</WorkSheet>,
  // @ts-expect-error confirmation needs a footer placement
  <WorkSheet {...common} close={{}} confirmation={{ label: "Go", visible: true, activate() {} }}>body</WorkSheet>,
];
