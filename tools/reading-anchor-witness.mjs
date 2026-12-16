// These standalone functions run in Chrome via Runtime.evaluate.
export function watchReadingAnchor(selector = '.conversation-row', minimumVisible = 1, paintedOnly = false) {
  const view = document.querySelector('.convo .scroll');
  const top = () => view.getBoundingClientRect().top;
  const row = [...view.querySelectorAll(selector)].find(candidate => {
    const box = candidate.getBoundingClientRect();
    return box.height > 0 && box.bottom > top() + minimumVisible && box.top < top() + view.clientHeight;
  });
  if (!row) throw Error('No mounted reading row intersects the viewport');
  const offset = () => row.isConnected ? row.getBoundingClientRect().top - top() : NaN;
  const witness = { node: row.dataset.node, initial: offset(), drift: 0, lost: false };
  const sample = () => {
    const now = offset();
    if (Number.isNaN(now)) witness.lost = true;
    else witness.drift = Math.max(witness.drift, Math.abs(now - witness.initial));
  };
  const observer = new MutationObserver(sample);
  if (!paintedOnly) {
    observer.observe(view, { subtree: true, childList: true, attributes: true, characterData: true });
    view.addEventListener('scroll', sample);
  }
  const frame = () => { sample(); if (window.tailAnchor) requestAnimationFrame(frame); };
  window.tailAnchor = { witness, sample, stop: () => { observer.disconnect(); view.removeEventListener('scroll', sample); delete window.tailAnchor; } };
  requestAnimationFrame(frame);
  return { node: witness.node, initial: witness.initial };
}

export function checkReadingAnchor(done = false) {
  const { witness, sample, stop } = window.tailAnchor;
  sample();
  if (done) stop();
  return witness;
}
