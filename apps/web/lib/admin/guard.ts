import type pg from 'pg'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { PUBLIC_URL } from '../oauth'
import { getPool } from '../pool'
import { ADMIN_COOKIE, ADMIN_PENDING_COOKIE, ADMIN_PENDING_TTL_MS, ADMIN_SESSION_TTL_MS, adminActor } from './config'
import { readAdminSession, type AdminSession } from './session'

export type AdminContext = { actor: string; admin: AdminSession; pool: pg.Pool }

/** Admin pages and actions. Without a database or a live admin session the page answers 404 or sends to sign-in. */
export async function requireAdmin(): Promise<AdminContext> {
  const pool = getPool()
  if (!pool) return notFound()
  const admin = await readAdminSession(pool, await adminToken())
  if (!admin) return redirect('/admin/login')
  return { actor: adminActor(admin.id), admin, pool }
}

/** Owners only. Other admins get 404, the same answer as a page that does not exist. */
export async function requireOwner(): Promise<AdminContext> {
  const ctx = await requireAdmin()
  if (ctx.admin.role !== 'owner') return notFound()
  return ctx
}

const cookieOpts = { httpOnly: true, secure: PUBLIC_URL.startsWith('https://'), sameSite: 'strict' as const, path: '/admin' }

export async function setAdminCookie(token: string): Promise<void> {
  ;(await cookies()).set(ADMIN_COOKIE, token, { ...cookieOpts, maxAge: ADMIN_SESSION_TTL_MS / 1000 })
}

export async function adminToken(): Promise<string | undefined> {
  return (await cookies()).get(ADMIN_COOKIE)?.value
}

export async function clearAdminCookie(): Promise<void> {
  ;(await cookies()).delete({ name: ADMIN_COOKIE, path: '/admin' })
}

export async function setPendingCookie(token: string): Promise<void> {
  ;(await cookies()).set(ADMIN_PENDING_COOKIE, token, { ...cookieOpts, maxAge: ADMIN_PENDING_TTL_MS / 1000 })
}

export async function pendingToken(): Promise<string | undefined> {
  return (await cookies()).get(ADMIN_PENDING_COOKIE)?.value
}

export async function clearPendingCookie(): Promise<void> {
  ;(await cookies()).delete({ name: ADMIN_PENDING_COOKIE, path: '/admin' })
}
