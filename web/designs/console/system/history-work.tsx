import { WorkElementRow, type WorkElementRowProps } from "./components/WorkElementRow";

/** History owns the disclosure lifetime and accepted output; the shared renderer owns the line. */
export function HistoryWork(props: WorkElementRowProps) {
  return <WorkElementRow {...props} />;
}

export { formatWorkElementDisplay } from "./components/WorkElementRow";
