import { WorkSheet } from "./index";

const common = { open: true, title: "Sheet", onClose() {}, getReturnFocusTarget: () => null } as const;
const action = <button type="button">Do</button>;

// Footer props exist only with a footer placement: a header sheet would drop them.
export const accepted = [
  <WorkSheet {...common} close={{ label: "Close" }}>body</WorkSheet>,
  <WorkSheet {...common} close={{ label: "Cancel", placement: "footer" }} footerActions={action}>body</WorkSheet>,
  <WorkSheet {...common} close={{ label: "Cancel", placement: "compact-footer" }} footerActions={action} afterFooterActions={action}>body</WorkSheet>,
];

export const refused = [
  // @ts-expect-error footerActions need a footer placement
  <WorkSheet {...common} close={{ label: "Cancel" }} footerActions={action}>body</WorkSheet>,
  // @ts-expect-error footerActions need a footer placement
  <WorkSheet {...common} close={{ label: "Cancel", placement: "header" }} footerActions={action}>body</WorkSheet>,
  // @ts-expect-error confirmation needs a footer placement
  <WorkSheet {...common} close={{ label: "Cancel" }} confirmation={{ label: "Go", visible: true, pending: false, activate() {} }}>body</WorkSheet>,
];
