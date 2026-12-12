import { tokenAmount as formatTokenAmount, tokenTotal as formatTokenTotal } from "../../../ui-core/src";
import { CompactValue } from "../system/components/CompactValue";

export function tokenTotal(...args: Parameters<typeof formatTokenTotal>) {
  const value = formatTokenTotal(...args);
  return typeof value === "string" ? value : <CompactValue {...value} />;
}

export function tokenAmount(...args: Parameters<typeof formatTokenAmount>) {
  return <CompactValue {...formatTokenAmount(...args)} />;
}
