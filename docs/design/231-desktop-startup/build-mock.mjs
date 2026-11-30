// Design fixture only. Run from any directory: node build-mock.mjs > mock.html.
import { readFileSync } from 'node:fs';
const system = new URL('../../../web/designs/console/system/', import.meta.url);
const styles = ['tokens/console.css', 'tokens/light.css', ...['PageHeader', 'EmptyState', 'Button'].map(name => `components/${name}/style.css`)];
const cases = {
  starting: ['Studio tab', 'Core is still starting', 'Studio is open. Core has not said it is ready yet.', 'Try again to check whether Core is ready. This does not stop or launch another process.', 'Startup stage', 'Waiting for Core to become ready'],
  exited: ['Studio tab', 'Core exited before it was ready', 'Look in the Core log for what happened before the process exited.', 'After checking the log, try starting Core again.', 'Exit status', '1'],
  locked: ['Studio tab', 'The Core data directory is locked', 'A recorded Core process holds the lock and is not answering. Studio will not start another process over it.', 'Retry first. If it still does not answer, you can choose to end that specific process.', 'Last recorded by', 'PID 8420 started on Nov 30, 2026 at 09:14:22 local time at stage: opening data directory (coming with Core #512)'],
  settings: ['Local file', 'Startup settings are unavailable', 'Studio could not read its startup settings or resolve the Core data directory.', 'Check the selected configuration and directory, then open Studio again.', 'What happened', 'The configured data directory could not be resolved'],
  storage: ['Local file', 'Studio cannot use its settings or log folder', 'Studio could not open a file it needs to start.', 'Check that your account can write to the Studio settings folder. On a managed computer, ask IT to check access.', 'What happened', 'Access denied opening studio.log'],
  missing: ['Local file', 'The bundled Core is missing', 'Studio could not find the Core executable in this desktop package.', 'Extract the complete Studio download and open Studio from the extracted folder.', 'What happened', 'Bundled Shellboy executable not found'],
  port: ['Local file', 'Studio could not open a local port', 'Studio could not bind its preferred loopback port or a system-assigned alternative.', 'Check local network restrictions or ask IT for help, then open Studio again.', 'What happened', 'Loopback bind refused by the operating system'],
  server: ['Local file', 'The Studio server could not start', 'The Studio server stopped before it could open the regular tab.', 'Check the Studio log if it exists, then open Studio again.', 'What happened', 'Studio server exited with status 1'],
  verify: ['Local file', 'Studio could not verify its server', 'Studio could not confirm that the responding local server was the one it expected.', 'Check the Studio log, then open Studio again. This does not stop an existing server.', 'What happened', 'No verified Studio response before the startup deadline'],
  directory: ['Local file', 'Studio is open with another data directory', 'Studio will not change the directory of an existing session.', 'Use Exit in the already-running Studio, then open Studio again with the directory you want.', 'Running directory', '{other}'],
  attach: ['Studio tab', 'Studio cannot connect to the existing Core', 'The existing Core refused the connection. Studio will not replace a running owner.', 'Check that Studio and Core are compatible, then try connecting again.', 'Example detail', 'Core reports an incompatible protocol version'],
  config: ['Studio tab', 'Core configuration could not be initialized', 'Core did not finish creating its initial configuration.', 'Check the Core log and configuration-folder access, then try again.', 'Example detail', 'Core config initialization timed out'],
  spawn: ['Studio tab', 'Core could not start', 'Studio could not launch Core. It has not confirmed that any new Core process is running.', 'Check the Core log, if available, and try again.', 'Example detail', 'The operating system refused to start Core'],
  warning: ['Studio tab', 'Studio opened with a setup warning', 'Core is available. The bundled Studio user guide could not be registered.', 'You can continue in Studio or retry guide setup without restarting Core.', 'Example detail', 'Studio user guide registration was refused'],
  browser: ['Local file', 'The browser could not open the Studio tab', 'Studio could not pass its tab to the default browser. This page can be opened independently.', 'Check your default browser settings, then open Studio again.', 'What happened', 'The operating system did not open the Studio URL'],
};
console.log(`<!doctype html><html lang="en" data-ds="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studio startup troubleshooting | Design mock</title><style>
${styles.map(name => readFileSync(new URL(name, system), 'utf8')).join('\n')}
*{box-sizing:border-box}body{margin:0;background:var(--panel);color:var(--fg);font:var(--type-body)}
header{background:var(--bg);padding:var(--space-12) var(--space-24);border-bottom:1px solid var(--line);display:flex;gap:var(--space-16);align-items:baseline}.brand{font:var(--type-label);font-weight:600}.surface{color:var(--muted);font:var(--type-caption)}
main{padding:var(--space-24);max-width:80ch;display:grid;gap:var(--space-24)}.actions:not([hidden]){display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-8);margin-top:var(--space-8)}
:where(button){min-height:var(--size-control);cursor:pointer;border:1px solid var(--line);border-radius:var(--radius-s);padding:0 var(--space-12);color:inherit;background:var(--panel);font:var(--type-label)}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.facts{border-top:1px solid var(--line);padding-top:var(--space-16)}.facts h2,dialog h2{margin:0;font:var(--type-heading)}dl{display:grid;grid-template-columns:max-content 1fr;gap:var(--space-8) var(--space-16);margin:var(--space-12) 0}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}.path{font:var(--type-code)}.feedback{color:var(--muted);margin:0}dialog{max-width:50ch;padding:var(--space-24);border:1px solid var(--line);border-radius:var(--radius-s);color:var(--fg);background:var(--panel)}dialog::backdrop{background:var(--scrim)}
@media(max-width:600px){main,header{padding-inline:var(--space-12)}dl{grid-template-columns:1fr}}
</style><header><span class="brand">Shellboy Studio</span><span class="surface" id="surface"></span></header><main>
<div class="page-header"><div class="page-header-copy"><h1>Startup troubleshooting</h1></div></div>
<section class="empty-state-root" aria-labelledby="cause"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v1" stroke-linecap="round"/></svg><h2 id="cause"></h2><p id="explanation"></p><p id="next"></p><div class="actions" id="recovery-actions" hidden><button type="button" class="btn-primary" id="retry">Retry</button><button type="button" class="btn-stop" id="end" hidden>End that process and start again</button></div></section>
<section class="facts" aria-labelledby="details"><h2 id="details">Startup details</h2><dl id="facts"></dl><button type="button" class="btn-ghost" id="copy">Copy details</button><p id="feedback" class="feedback" role="status"></p></section>
</main><dialog aria-labelledby="confirm-title" aria-describedby="confirm-body"><h2 id="confirm-title">End that process and start again?</h2><p id="confirm-body">End Core process <strong>PID 8420</strong>, started on <strong>Nov 30, 2026 at 09:14:22 local time</strong>? Any work still running in that process may be interrupted. Studio will only proceed if the same process still holds the lock and is not answering.</p><form method="dialog" class="actions"><button autofocus value="cancel">Cancel</button><button class="btn-stop-confirm" value="end">End that process and start again</button></form></dialog>
<script>
const cases = ${JSON.stringify(cases)};
const q = new URLSearchParams(location.search);
const id = Object.hasOwn(cases, q.get('case')) ? q.get('case') : 'starting';
const win = q.get('os') === 'windows';
const profile = win ? 'C:/Users/Example/AppData/Roaming/' : '/Users/example/Library/Application Support/';
const data = profile + 'shellboy';
const studio = profile + 'shellboy-studio';
const [surface, cause, explanation, next, label, detail] = cases[id];
const localFile = surface === 'Local file';
const handoff = localFile && q.get('handoff') === 'authorized';
const canRetry = !localFile || handoff;
const el = name => document.getElementById(name);
for (const [key, value] of Object.entries({surface: localFile ? 'Local troubleshooting page' : 'Desktop startup', cause, explanation, next: handoff ? next.replace('open Studio again.', 'choose Retry to reopen Studio.') : next})) el(key).textContent = value;
const facts = [[label, detail.replace('{other}', data + '-work')], ['Data directory', id === 'settings' ? 'Not resolved' : data], ['Studio log', studio + '/studio.log' + (id === 'storage' ? ' (not writable)' : '')], ['Core log', studio + '/owner.log' + (surface === 'Local file' ? ' (if available)' : '')]];
const pathText = value => win && value.startsWith('C:/') ? value.replaceAll('/', '\\\\') : value;
for (const [key, value] of facts) { const dt = document.createElement('dt'); const dd = document.createElement('dd'); dt.textContent = key; dd.textContent = pathText(value); if (value.includes('/')) dd.className = 'path'; el('facts').append(dt, dd); }
const say = text => { el('feedback').textContent = text; };
if (canRetry) {
  el('recovery-actions').hidden = false;
  el('retry').onclick = () => say(handoff ? 'Mock: Retry handed off to the desktop launcher. No process was started.' : 'Mock: retry requested. No process was started.');
} else {
  el('recovery-actions').remove();
}
el('copy').onclick = async () => { const text = [cause, ...facts.map(([key, value]) => key + ': ' + pathText(value))].join('\\n'); try { await navigator.clipboard.writeText(text); say('Details copied.'); } catch { say('Clipboard unavailable. Select the startup details to copy them.'); } };
const dialog = document.querySelector('dialog');
if (id === 'locked') { el('end').hidden = false; el('end').onclick = () => { dialog.returnValue = ''; dialog.showModal(); }; }
dialog.onclose = () => { el('end').focus(); if (dialog.returnValue === 'end') say('Mock: confirmed. No process was ended.'); };
document.documentElement.dataset.ready = 'true';
</script></html>`);
