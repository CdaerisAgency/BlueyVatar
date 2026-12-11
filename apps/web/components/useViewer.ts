'use client'

import { useSyncExternalStore } from 'react'
import { getServerViewer, getViewer, subscribeViewer, type ClientViewer } from '../lib/viewer-store'

export type { ClientViewer }

/**
 * Who is signed in, shared by the header, footer, and pricing buttons (one /api/viewer request per page load).
 * Null while unknown: always on the server and in the first render, until /api/viewer answers. Never render
 * "Sign in" for null (issue #424).
 */
export function useViewer(): ClientViewer | null {
  return useSyncExternalStore(subscribeViewer, getViewer, getServerViewer)
}
