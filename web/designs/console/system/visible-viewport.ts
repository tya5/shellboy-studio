const HEIGHT = "--visible-viewport-height";

/** Keeps a phone-width box inside the visual viewport, so an open keyboard shrinks it; its CSS reads the property. */
export function followVisibleViewport(box: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const update = () => {
    // Ignore pinch zoom: it should magnify the page without reflowing it.
    if (box.clientWidth > 0 && box.clientWidth <= 899 && viewport.scale === 1 && viewport.height > 0) {
      const bottom = viewport.offsetTop + viewport.height;
      box.style.setProperty(HEIGHT, `${Math.max(0, bottom - box.getBoundingClientRect().top)}px`);
    } else box.style.removeProperty(HEIGHT);
  };
  update();
  window.addEventListener("resize", update);
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    window.removeEventListener("resize", update);
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    box.style.removeProperty(HEIGHT);
  };
}
