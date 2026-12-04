import { render } from "preact";
import { useState } from "preact/hooks";
import { IconButton } from "../../system/components/Button";
import "../../system/components/Tooltip/style.css";

function Fixture() {
  const [calls, setCalls] = useState(0);
  const [held, setHeld] = useState(false);
  return <>
    <IconButton glyph="action.retry" label="Refresh" disabled={held} disabledReason="Waiting for refresh" onClick={() => {
      setCalls(calls + 1);
      setHeld(true);
    }} />
    <button onClick={() => setHeld(false)}>Release fixture</button>
    <output>{calls}</output>
  </>;
}

render(<Fixture />, document.getElementById("app")!);
