import { createInterface } from 'node:readline';
import WebSocket from '../web/node_modules/ws/index.js';

const [url, origin, cookie] = process.argv.slice(2);
const socket = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let reportedState = false;
let launcher;
let owner;
let quitSent = false;
input.on('line', line => {
  if (line === 'config') {
    socket.send(JSON.stringify({ t: 'call', id: 1, command: 'config.get', args: {} }));
    return;
  }
  // Quit is its own answered call; the socket closes once the bridge accepts or refuses it.
  const sendQuit = () => socket.send(JSON.stringify({ t: 'call', id: 2, command: 'bridge.studio_exit' }), error => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
      socket.close();
    }
  });
  if (socket.readyState === WebSocket.OPEN) sendQuit();
  else socket.once('open', sendQuit);
});

socket.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
socket.on('message', data => {
  let frame;
  try { frame = JSON.parse(data.toString()); } catch { return; }
  if (frame.t === 'hello' || frame.t === 'owner') owner = frame.owner;
  if (frame.t === 'launcher_state') launcher = frame.state;
  if (!reportedState && launcher &&
      ((launcher.phase === 'running' && owner?.state === 'connected') ||
       ['failed', 'exited', 'stopped'].includes(launcher.phase))) {
    reportedState = true;
    console.log(JSON.stringify(launcher));
  }
  if (frame.t === 'result' && frame.id === 1) {
    console.log(JSON.stringify({ config_path: frame.response?.result?.config_path ?? null,
      owner_instance: owner?.state === 'connected' ? owner.info.instance_id : null,
      launcher_instance: launcher?.phase === 'running' ? launcher.instance_id : null }));
  }
  if (frame.t === 'result' && frame.id === 2) {
    if (frame.response?.result?.accepted === true) quitSent = true;
    else console.error(`Quit refused: ${JSON.stringify(frame.error ?? frame.response)}`);
    socket.close();
  }
});
socket.on('close', () => {
  input.close();
  if (!quitSent) {
    console.error('authenticated Quit was not accepted');
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
});
