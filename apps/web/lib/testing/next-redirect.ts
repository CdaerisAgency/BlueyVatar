/**
 * Stands in for the redirect, notFound and rethrow helpers of next/navigation in action tests. A redirect throws a
 * Redirect the test can read; notFound throws a plain error with its message; unstable_rethrow lets a redirect pass
 * through a catch, as Next does for the digest it carries.
 */
export class Redirect extends Error {
  url: string
  digest: string
  constructor(url: string) {
    super('NEXT_REDIRECT')
    this.url = url
    this.digest = `NEXT_REDIRECT;replace;${url};307;`
  }
}

export function redirect(url: string): never {
  throw new Redirect(url)
}

export function notFound(): never {
  throw new Error('NEXT_NOT_FOUND')
}

export function unstable_rethrow(err: unknown): void {
  if (err instanceof Redirect) throw err
}
