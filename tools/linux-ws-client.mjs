import { createInterface } from 'node:readline';
import WebSocket from '../web/node_modules/ws/index.js';

const [url, origin, cookie] = process.argv.slice(2);
const socket = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
const watchdog = setTimeout(() => {
  console.error('timed out waiting for managed Studio state');
  socket.terminate();
  process.exitCode = 1;
}, 60000);
socket.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
socket.on('message', data => {
  let frame;
  try { frame = JSON.parse(data.toString()); } catch { return; }
  if (frame.t === 'launcher_state' && (frame.state.phase === 'running' || ['failed', 'exited', 'stopped'].includes(frame.state.phase))) {
    clearTimeout(watchdog);
    console.log(JSON.stringify(frame.state));
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    input.once('line', () => {
      socket.send(JSON.stringify({ t: 'launcher', action: 'exit' }), error => {
        if (error) {
          console.error(error.message);
          process.exitCode = 1;
        }
        socket.close();
      });
    });
  }
});
socket.on('close', () => {
  clearTimeout(watchdog);
  process.exit(process.exitCode ?? 0);
});
