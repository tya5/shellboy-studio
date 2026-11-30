// Design fixture only. Run from any directory: node build-mock.mjs > mock.html.
import { readFileSync } from 'node:fs';
import { cases, lock } from './fixtures.mjs';
const system = new URL('../../../web/designs/console/system/', import.meta.url);
const styles = ['tokens/console.css', 'tokens/light.css', ...['PageHeader', 'EmptyState', 'Button'].map(name => `components/${name}/style.css`)];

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
</main><dialog aria-labelledby="confirm-title" aria-describedby="confirm-body"><h2 id="confirm-title">End that process and start again?</h2><p id="confirm-body">End Core process <strong>PID ${lock.pid}</strong>, started on <strong>${lock.started}</strong>? Any work still running in that process may be interrupted. Studio will only proceed if the same process still holds the lock and is not answering.</p><form method="dialog" class="actions"><button autofocus value="cancel">Cancel</button><button class="btn-stop-confirm" value="end">End that process and start again</button></form></dialog>
<script>
const cases = ${JSON.stringify(cases)};
const q = new URLSearchParams(location.search);
const requested = q.get('case') === 'server' && q.get('handoff') === 'authorized' ? 'server-handoff' : q.get('case');
const id = Object.hasOwn(cases, requested) ? requested : 'starting';
const win = q.get('os') === 'windows';
const profile = win ? 'C:/Users/Example/AppData/Roaming/' : '/Users/example/Library/Application Support/';
const data = profile + 'shellboy';
const studio = profile + 'shellboy-studio';
const [surface, cause, explanation, next, label, detail] = cases[id];
const handoff = surface === 'Authorized handoff';
const localFile = surface === 'Local file' || handoff;
const canRetry = surface !== 'Local file';
const el = name => document.getElementById(name);
for (const [key, value] of Object.entries({surface: localFile ? 'Local troubleshooting page' : 'Desktop startup', cause, explanation, next})) el(key).textContent = value;
const facts = [[label, detail.replace('{other}', data + '-work')], ['Data directory', id === 'settings' ? 'Not resolved' : data], ['Studio log', studio + '/studio.log' + (id === 'storage' ? ' (not writable)' : '')], ['Core log', studio + '/owner.log' + (localFile ? ' (if available)' : '')]];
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
