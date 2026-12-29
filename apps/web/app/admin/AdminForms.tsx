'use client'

import { useActionState, useRef } from 'react'
import { Button } from '../../components/Button'
import { FieldError, FormNotices, fieldProps, useFocusResult } from '../../components/FormNotices'
import type { CodeStepState, InviteFormState, ResetLinkState } from '../../lib/admin/admin-form-state'
import { ADMIN_ROLES } from '../../lib/admin/config'

const CODE_FIELDS = ['code'] as const
const INVITE_FIELDS = ['email', 'role'] as const

/** Shows the ten recovery codes once. They are not kept anywhere the page can show them again. */
export function RecoveryCodes({ codes, next }: { codes: string[]; next: string }) {
  return (
    <section aria-labelledby="recovery-codes">
      <h2 id="recovery-codes">Recovery codes</h2>
      <p>Save these ten codes now. Each one works once, in place of an authenticator code. They will not be shown again. You can make a new set from the account page.</p>
      <ol>{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <p><a href={next}>I saved these codes. Continue</a></p>
    </section>
  )
}

/** Scan-and-confirm step for an authenticator, used on a setup link. Success swaps in the recovery codes. */
export function AuthenticatorSetup({ svg, secret, action, next }: { svg: string; secret: string; action: (prev: CodeStepState, form: FormData) => Promise<CodeStepState>; next: string }) {
  const [state, submit, pending] = useActionState(action, {} as CodeStepState)
  const summary = useRef<HTMLDivElement>(null)
  useFocusResult(state, 'code', CODE_FIELDS, summary)
  if (state.codes) return <RecoveryCodes codes={state.codes} next={next} />
  const error = state.errors?.code
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt="QR code for your authenticator app" width={256} height={256} />
      <p>Cannot scan the code? Enter this key in the app: <code>{secret}</code></p>
      <form action={submit} noValidate>
        <FormNotices prefix="code" labels={CODE_FIELDS} state={state} summary={summary} />
        <label>
          Six-digit code from the app{' '}
          <input {...fieldProps('code', 'code', error)} name="code" inputMode="numeric" autoComplete="one-time-code" required />
        </label>
        <FieldError prefix="code" name="code" error={error} />
        <Button type="submit" variant="primary" disabled={pending}>Confirm</Button>
      </form>
    </>
  )
}

/** Makes a fresh set of recovery codes after a current authenticator or recovery code. */
export function RegenerateCodes({ action }: { action: (prev: CodeStepState, form: FormData) => Promise<CodeStepState> }) {
  const [state, submit, pending] = useActionState(action, {} as CodeStepState)
  const summary = useRef<HTMLDivElement>(null)
  useFocusResult(state, 'code', CODE_FIELDS, summary)
  if (state.codes) return <RecoveryCodes codes={state.codes} next="/admin/profile" />
  const error = state.errors?.code
  return (
    <form action={submit} noValidate>
      <FormNotices prefix="code" labels={CODE_FIELDS} state={state} summary={summary} />
      <label>
        Six-digit code or a recovery code{' '}
        <input {...fieldProps('code', 'code', error)} name="code" autoComplete="one-time-code" required />
      </label>
      <FieldError prefix="code" name="code" error={error} />
      <Button type="submit" disabled={pending}>Make new recovery codes</Button>
    </form>
  )
}

/** Owner control that resets one admin's authenticator. The setup link appears here once; it is not stored for later display. */
export function ResetAuthenticator({ adminId, email, action }: { adminId: number; email: string; action: (prev: ResetLinkState, form: FormData) => Promise<ResetLinkState> }) {
  const [state, submit, pending] = useActionState(action, {} as ResetLinkState)
  return (
    <>
      <form action={submit}>
        <input type="hidden" name="admin" value={adminId} />
        {state.formError && <p role="alert">{state.formError}</p>}
        <Button type="submit" disabled={pending}>Reset authenticator</Button>
      </form>
      {state.link && (
        <section role="status" aria-label={`Setup link for ${email}`}>
          <p>{state.mailed ? `An email with a setup link was sent to ${email}.` : `The email could not be sent. Share this link with ${email} yourself.`} The link works once, for 24 hours. It is shown only now.</p>
          <p><code>{state.link}</code></p>
        </section>
      )}
    </>
  )
}

/** Owner form that creates an invite. The sign-up link appears here once; it is not stored for later display. */
export function InviteForm({ action }: { action: (prev: InviteFormState, form: FormData) => Promise<InviteFormState> }) {
  const [state, submit, pending] = useActionState(action, {} as InviteFormState)
  const summary = useRef<HTMLDivElement>(null)
  useFocusResult(state, 'invite', INVITE_FIELDS, summary)
  const emailError = state.errors?.email
  return (
    <>
      <form action={submit} noValidate>
        <FormNotices prefix="invite" labels={INVITE_FIELDS} state={state} summary={summary} />
        <label>
          Email{' '}
          <input {...fieldProps('invite', 'email', emailError)} name="email" type="email" autoComplete="off" required defaultValue={state.values?.email ?? ''} />
        </label>
        <FieldError prefix="invite" name="email" error={emailError} />
        <label>
          Role{' '}
          <select name="role" defaultValue={state.values?.role ?? 'admin'}>
            {ADMIN_ROLES.map((r) => <option key={r} value={r}>{r === 'owner' ? 'Owner' : 'Admin'}</option>)}
          </select>
        </label>
        <Button type="submit" variant="primary" disabled={pending}>Send invite</Button>
      </form>
      {state.link && (
        <section role="status" aria-labelledby="invite-link">
          <h2 id="invite-link">Invite link</h2>
          <p>{state.mailed ? 'An email with this link was sent.' : 'The email could not be sent. Share this link with the person yourself.'} The link works once, for 24 hours. It is shown only now.</p>
          <p><code>{state.link}</code></p>
        </section>
      )}
    </>
  )
}
