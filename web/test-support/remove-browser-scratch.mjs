import { rm } from 'node:fs/promises';

export async function removeBrowserScratch(path) {
  try {
    // Chrome helpers can still write to the profile after the browser closes.
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    console.warn(`Could not remove temporary browser directory ${path}:`, error);
  }
}
