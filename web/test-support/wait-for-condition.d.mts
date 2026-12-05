export function setTestWaitSignalProvider(provider: () => AbortSignal | undefined): void;

export function waitForCondition<T>(
  label: string,
  observe: () => T | false | null | undefined | Promise<T | false | null | undefined>,
  options?: { signal?: AbortSignal; interval?: number },
): Promise<Exclude<T, false | null | undefined>>;
