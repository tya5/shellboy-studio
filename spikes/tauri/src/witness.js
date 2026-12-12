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
  const visibleText = document.body.innerText;
  // The empty conversation is the loaded state of this specific fixture.
  if (!visibleText.includes('Disposable Tauri spike')
    || !visibleText.includes('Send a message to start this thread.')) return;
  const composer = document.querySelector('textarea#composer');
  if (!composer || composer.matches(':disabled, [readonly]') || !composer.getClientRects().length) return;

  observer.disconnect();
  composer.focus();
  const focused = composer === document.activeElement;
  const sample = '\u65e5\u672c\u8a9e';
  if (focused) document.execCommand('insertText', false, sample);
  const inserted = composer.value === sample;
  document.title = `Spike fixture: thread=true focus=${focused} inserted=${inserted}`;
}
