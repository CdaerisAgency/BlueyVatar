'use client'

import { useEffect } from 'react'
import { Button } from '../components/Button'
import { PageMain } from '../components/Page'
import { COPY } from '../lib/copy'

/** Client components cannot export metadata, so the tab title is set here. It matches the h1, as on every page. */
const ERROR_TITLE = `${COPY.error.title} | BlueyVatar`

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    document.title = ERROR_TITLE
  }, [])
  return (
    <PageMain narrow>
      <h1>{COPY.error.title}</h1>
      <p>{COPY.error.body}</p>
      <Button type="button" variant="primary" onClick={() => reset()}>
        {COPY.error.retry}
      </Button>
    </PageMain>
  )
}
