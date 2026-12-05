'use client'

import { useState, type ReactNode } from 'react'

/** Wraps the header cropper in a form that reports the file size and the crop fields it would post instead of posting them. */
export default function HeaderReport({ children }: { children: ReactNode }) {
  const [out, setOut] = useState('')
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const file = data.get('file') as File
        const bmp = await createImageBitmap(file)
        const crop = ['cropX', 'cropY', 'cropWidth'].map((k) => String(data.get(k) ?? ''))
        setOut(`${bmp.width}x${bmp.height} crop=${crop.every((v) => v === '') ? 'none' : crop.join(',')}`)
        bmp.close()
      }}
    >
      {children}
      <button type="submit">Submit</button>
      <output data-testid="result">{out}</output>
    </form>
  )
}
