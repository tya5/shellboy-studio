// Snapshot only in the disposable fixture. Do not send or modify Studio records.
let observer;
function start() {
  observer = new MutationObserver(captureWhenReady);
  observer.observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true});
  captureWhenReady();
}
if (document.readyState === 'complete') start();
else window.addEventListener('load', start, {once: true});

function captureWhenReady() {
  if (!document.body.innerText.includes('Disposable Tauri spike')) return;
  const conversation = document.querySelector('.convo[data-conversation-panel]');
  const empty = conversation?.querySelector('.scroll-frame > .scroll > .empty-state-root');
  const composer = conversation?.querySelector('textarea#composer');
  if (!empty?.getClientRects().length || !composer?.getClientRects().length
    || composer.matches(':disabled, [readonly]')) return;

  observer.disconnect();
  composer.focus();
  const focused = composer === document.activeElement;
  const sample = '\u65e5\u672c\u8a9e';
  if (focused) document.execCommand('insertText', false, sample);
  const inserted = composer.value === sample;
  document.title = `Spike fixture: thread=true focus=${focused} inserted=${inserted}`;
}
