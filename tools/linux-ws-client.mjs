import { createInterface } from 'node:readline';
import WebSocket from '../web/node_modules/ws/index.js';

const [url, origin, cookie] = process.argv.slice(2);
const socket = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let reportedState = false;
let quitSent = false;
const watchdog = setTimeout(() => {
  console.error('timed out waiting for managed Studio state');
  socket.terminate();
  process.exitCode = 1;
}, 60000);

input.once('line', () => {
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
    clearTimeout(watchdog);
    console.log(JSON.stringify(frame.state));
  }
});
socket.on('close', () => {
  clearTimeout(watchdog);
  input.close();
  if (!quitSent) {
    console.error('authenticated Quit send did not complete');
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
});
