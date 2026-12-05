/** Observe a committed DOM change without scheduling retries. */
export function domPublication(root: Node, published: () => boolean) {
  let stop = () => {};
  const promise = new Promise<void>(resolve => {
    const check = () => {
      if (!published()) return;
      stop();
      resolve();
    };
    const observer = new MutationObserver(check);
    stop = () => observer.disconnect();
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
    check();
  });
  return { promise, dispose: stop };
}
