import { createInterface } from 'node:readline';
import WebSocket from '../web/node_modules/ws/index.js';

const [url, origin, cookie] = process.argv.slice(2);
const socket = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let reportedState = false;
let quitSent = false;
input.on('line', line => {
  if (line === 'config') {
    socket.send(JSON.stringify({ t: 'call', id: 1, command: 'config.get', args: {} }));
    return;
  }
  const sendQuit = () => socket.send(JSON.stringify({ t: 'launcher', action: 'exit' }), error => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
    } else {
      quitSent = true;
    }
    socket.close();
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
  if (!reportedState && frame.t === 'launcher_state' &&
      (frame.state.phase === 'running' || ['failed', 'exited', 'stopped'].includes(frame.state.phase))) {
    reportedState = true;
    console.log(JSON.stringify(frame.state));
  }
  if (frame.t === 'result' && frame.id === 1) {
    console.log(JSON.stringify({ config_path: frame.response?.result?.config_path ?? null }));
  }
});
socket.on('close', () => {
  input.close();
  if (!quitSent) {
    console.error('authenticated Quit send did not complete');
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
});
