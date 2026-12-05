import type { DesignScheduler } from "./src/design";

export const browserScheduler: DesignScheduler = {
  timeout(callback, ms) {
    const id = setTimeout(callback, ms);
    return () => clearTimeout(id);
  },
  frame(callback) {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  },
};
