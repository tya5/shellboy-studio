// These standalone functions run in Chrome via Runtime.evaluate.
export function watchReadingAnchor(selector = '.conversation-row', minimumVisible = 1, paintedOnly = false) {
  const view = document.querySelector('.convo .scroll');
  const top = () => view.getBoundingClientRect().top + view.clientTop;
  const intersects = (rect, minimum = 0) => rect.height > 0 && rect.bottom > top() + minimum && rect.top < top() + view.clientHeight;
  const identity = row => row.dataset.viewportKey ?? row.dataset.itemKey ?? row.dataset.node;
  const rows = () => [...view.querySelectorAll(selector)];
  const row = rows().find(candidate => identity(candidate) && intersects(candidate.getBoundingClientRect(), minimumVisible));
  if (!row) throw Error('No keyed reading row intersects the viewport');
  const key = identity(row);
  const offset = () => {
    const matches = rows().filter(candidate => identity(candidate) === key);
    const rect = matches.length === 1 && matches[0].getBoundingClientRect();
    return rect && intersects(rect) ? rect.top - top() : NaN;
  };
  const witness = { key, node: row.dataset.node, initial: offset(), drift: 0, lost: false };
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
  return { key, node: witness.node, initial: witness.initial };
}

export function checkReadingAnchor(done = false) {
  const { witness, sample, stop } = window.tailAnchor;
  sample();
  if (done) stop();
  return witness;
}
