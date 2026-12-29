/** Pure formatting helpers for the admin account pages. Dates use the same UTC format as AdminBits `fmt`. */

export function handleLabel(handle: string | null | undefined): string {
  return handle ? `@${handle}` : 'No handle on record'
}

export function repoLabel(repo: { active: boolean; status: string | null } | null): string {
  if (!repo) return 'Not indexed'
  const state = repo.active ? 'Active' : 'Inactive'
  return repo.status ? `${state} (${repo.status})` : state
}

/** Web sessions are kept for 30 days, so an empty result means nothing retained, not never. */
export function lastSeenLabel(d: Date | null): string {
  return d ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'None retained'
}

export function onOff(v: boolean | null | undefined): string {
  return v === null || v === undefined ? 'Unknown' : v ? 'On' : 'Off'
}

/** Device labels are coarse "Browser on OS" strings written at sign-in, so they are safe to show. */
export function deviceLabel(device: string | null | undefined): string {
  return device && device.trim() ? device : 'Unknown device'
}

export function hostList(hosts: string[] | null | undefined): string {
  return hosts && hosts.length ? hosts.join(', ') : 'None'
}
