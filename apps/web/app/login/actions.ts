'use server'

import { parseIdentifier } from '@blueyvatar/core'
import { redirect } from 'next/navigation'
import { oauthClient, rememberNext } from '../../lib/auth'
import { runCreateHandle, runLogin, type CreateHandleState, type LoginState } from '../../lib/login-form'
import { safeNext } from '../../lib/next-path'
import { CREATE_ACCOUNT_SERVER, signInScope } from '../../lib/oauth'
import { isUnknownHandle } from '../../lib/oauth-errors'
import { failed, limited, lockedOut } from '../../lib/rate-guard'
import { reportError } from '../../lib/obs'

const blocked = async () => (await lockedOut('loginFail.ip')) ?? (await limited(['login.ip']))

/** Returns failures to the form so the typed handle stays. Success redirects to the OAuth page. */
export async function loginWithHandle(_prev: LoginState, form: FormData): Promise<LoginState> {
  const next = safeNext(String(form.get('next') ?? ''))
  const r = await runLogin(form, next, {
    blocked,
    parse: (h) => parseIdentifier(h),
    failed: () => failed('loginFail.ip'),
    remember: () => rememberNext(next),
    start: async (id) => {
      try {
        const url = await (await oauthClient()).authorize(id, { scope: signInScope(), state: 'login' })
        return { ok: true, url: url.toString() }
      } catch (err) {
        if (isUnknownHandle(err)) return { ok: false, notFound: true }
        reportError('oauth authorize failed', err)
        return { ok: false }
      }
    },
  })
  if (r.redirectTo) return redirect(r.redirectTo)
  return r
}

/** Sends the person to account creation on bsky.social (OAuth `prompt=create`); they come back signed in. */
export async function createHandle(_prev: CreateHandleState, form: FormData): Promise<CreateHandleState> {
  const next = safeNext(String(form.get('next') ?? ''))
  const r = await runCreateHandle({
    blocked,
    remember: () => rememberNext(next),
    start: async () => {
      try {
        const url = await (await oauthClient()).authorize(CREATE_ACCOUNT_SERVER, { scope: signInScope(), state: 'login', prompt: 'create' })
        return { ok: true, url: url.toString() }
      } catch (err) {
        reportError('oauth create-account authorize failed', err)
        return { ok: false }
      }
    },
  })
  if (r.redirectTo) return redirect(r.redirectTo)
  return r
}
