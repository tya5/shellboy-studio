// Serialized into the owned Chrome page by the browser witnesses.
export function observeDom(readSource, args) {
  const read = (0, eval)(`(${readSource})`);
  return new Promise((resolve, reject) => {
    const changes = new MutationObserver(check);
    const geometry = new ResizeObserver(check);
    const events = ['focusin', 'scroll', 'resize', 'hashchange', 'load', 'transitionend'];
    function stop() {
      changes.disconnect();
      geometry.disconnect();
      for (const event of events) removeEventListener(event, check, true);
    }
    function check() {
      try {
        const value = read(...args);
        if (value) { stop(); resolve(value); }
      } catch (error) { stop(); reject(error); }
    }
    changes.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    geometry.observe(document.documentElement);
    for (const event of events) addEventListener(event, check, true);
    check();
  });
}
