/** A validation result: the parsed value, or the message to show the user. Generic, so any module may use it. */
export type Check<T> = { ok: true; value: T } | { ok: false; error: string }
export const ok = <T>(value: T): Check<T> => ({ ok: true, value })
export const fail = (error: string): Check<never> => ({ ok: false, error })
