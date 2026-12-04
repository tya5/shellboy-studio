export function waitForCondition<T>(
  label: string,
  observe: () => T | false | null | undefined | Promise<T | false | null | undefined>,
  options?: { timeout?: number; interval?: number },
): Promise<Exclude<T, false | null | undefined>>;
