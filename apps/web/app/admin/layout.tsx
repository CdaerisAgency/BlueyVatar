import type { ReactNode } from 'react'

// A plain string title here would stop the root `%s | BlueyVatar` template from reaching the pages below /admin (#486).
export const metadata = { title: { default: 'Admin', template: '%s | BlueyVatar' }, robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default function AdminLayout({ children }: { children: ReactNode }) {
  return children
}
