// Snapshot only in the disposable fixture. Do not send or modify Studio records.
window.addEventListener('load', () => {
  setTimeout(() => {
    const rendered = document.body.innerText.includes('Disposable Tauri spike');
    const composer = document.querySelector('[placeholder="Send a message or add an instruction"]');
    composer?.focus();
    const focused = composer === document.activeElement;
    const sample = '\u65e5\u672c\u8a9e';
    if (focused) document.execCommand('insertText', false, sample);
    const text = composer?.value === sample || composer?.textContent === sample;
    document.title = `Spike fixture: thread=${rendered} focus=${focused} inserted=${text}`;
  }, 1500);
});
