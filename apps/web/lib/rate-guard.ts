import { headers } from 'next/headers'
import { singleton } from './pool'
import { reportError } from './obs'
import {
  checkLimits, clientIp, isLockedOut, limitedMessage, memoryRateStore, pgRateStore, recordFailure,
  type BucketName, type LimitResult, type RateStore, type Who,
} from './rate-limit'

export function getRateStore(): RateStore {
  return singleton('__bvRate', pgRateStore, memoryRateStore)
}

async function whoFor(did?: string | null): Promise<Who> {
  return { ip: clientIp(await headers()), did }
}

/**
 * For server actions and pages: counts one hit per bucket for this request's IP and, when given, DID.
 * Returns an error message to show, or null to go ahead. A limiter failure is logged and lets the request through,
 * so a database blip cannot lock everyone out. Lockout buckets are checked by `lockedOut` instead, which fails closed.
 */
export async function limited(buckets: readonly BucketName[], did?: string | null): Promise<string | null> {
  try {
    const r = await checkLimits(getRateStore(), buckets, await whoFor(did))
    return r.ok ? null : limitedMessage(r.retryAfterSec)
  } catch (err) {
    reportError('rate limit check failed', err)
    return null
  }
}

/** Same check for route handlers, returning the raw result so the handler can answer 429 with `Retry-After`. */
export async function limitedResult(buckets: readonly BucketName[], did?: string | null): Promise<LimitResult> {
  try {
    return await checkLimits(getRateStore(), buckets, await whoFor(did))
  } catch (err) {
    reportError('rate limit check failed', err)
    return { ok: true }
  }
}

/** Shown when a lockout bucket cannot be read. Lockouts fail closed: the attempt is refused until the store answers. */
export const LOCKOUT_CHECK_FAILED = 'We could not check recent attempts. Try again in a few minutes.'

/** Message while a failure bucket is full, else null. Does not count. A store error refuses the attempt. */
export async function lockedOut(bucket: BucketName, did?: string | null): Promise<string | null> {
  try {
    const r = await isLockedOut(getRateStore(), bucket, await whoFor(did))
    return r.ok ? null : limitedMessage(r.retryAfterSec)
  } catch (err) {
    reportError('lockout check failed', err)
    return LOCKOUT_CHECK_FAILED
  }
}

export async function failed(bucket: BucketName, did?: string | null): Promise<void> {
  try {
    await recordFailure(getRateStore(), bucket, await whoFor(did))
  } catch (err) {
    reportError('failure count failed', err)
  }
}
