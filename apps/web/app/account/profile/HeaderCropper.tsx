'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { HEADER_MIN_WIDTH } from '@blueyvatar/core/profile-header'
import { Button } from '../../../components/Button'
import { decodeImage } from '../../../lib/client-resize'
import {
  centerHeaderRect,
  headerCropFromRect,
  headerDragDelta,
  headerKeyResult,
  headerStep,
  headerZoomOf,
  maxHeaderZoom,
  moveHeaderRect,
  rectHeight,
  sameHeaderRect,
  zoomHeaderRect,
  type HeaderRect,
} from '../../../lib/header-crop'

const PREVIEW_W = 600
const PREVIEW_H = PREVIEW_W / 3
const MIN_H = HEADER_MIN_WIDTH / 3
const pct = (n: number) => Math.round(n * 100)

/**
 * File input and drag cropper for the profile header (issue #289). The frame is fixed at 3:1 and shows
 * exactly what the header will show. Drag the picture, or focus the frame and use the arrow keys (Shift
 * moves further), plus and minus to zoom, and Home to reset. The zoom slider and the Move buttons do the
 * same. The file is uploaded as is; the chosen region goes in three hidden fields (cropX, cropY, cropWidth,
 * integers in 1/10000 of the image) and the server cuts it out. A region left at the default center sends
 * no fields, so the server keeps the center, the same as the old "middle" choice. No animation, so nothing
 * moves unless the person moves it.
 */
export default function HeaderCropper() {
  const id = useId()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bmpRef = useRef<ImageBitmap | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [error, setError] = useState('')
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [rect, setRect] = useState<HeaderRect | null>(null)

  const closeBitmap = () => {
    bmpRef.current?.close()
    bmpRef.current = null
  }
  useEffect(() => closeBitmap, [])

  useEffect(() => {
    const bmp = bmpRef.current
    const ctx = canvasRef.current?.getContext('2d')
    if (!rect || !bmp || !ctx) return
    ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H)
    ctx.drawImage(bmp, rect.x, rect.y, rect.width, rectHeight(rect), 0, 0, PREVIEW_W, PREVIEW_H)
  }, [rect])

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget
    const file = input.files?.[0]
    setError('')
    setRect(null)
    setDims(null)
    closeBitmap()
    if (!file) return
    const bmp = await decodeImage(file)
    if (!bmp) return // The browser could not decode it: no preview, and the server checks the file.
    if (bmp.width < HEADER_MIN_WIDTH || bmp.height < MIN_H) {
      bmp.close()
      setError(`Header images must be at least ${HEADER_MIN_WIDTH} by ${MIN_H} pixels. Choose a larger image.`)
      input.value = ''
      return
    }
    bmpRef.current = bmp
    setDims({ w: bmp.width, h: bmp.height })
    setRect(centerHeaderRect(bmp.width, bmp.height))
  }

  const update = (f: (r: HeaderRect, w: number, h: number) => HeaderRect) =>
    dims && setRect((r) => (r ? f(r, dims.w, dims.h) : r))
  const move = (dx: number, dy: number) => update((r, w, h) => moveHeaderRect(r, dx, dy, w, h))
  const zoom = (z: number) => update((r, w, h) => zoomHeaderRect(r, z, w, h))

  function onKeyDown(e: React.KeyboardEvent) {
    if (!rect || !dims) return
    const next = headerKeyResult(e.key, e.shiftKey, rect, dims.w, dims.h)
    if (!next) return
    e.preventDefault()
    setRect(next)
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { x: e.clientX, y: e.clientY }
  }
  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const last = drag.current
    if (!last || !rect) return
    const width = e.currentTarget.getBoundingClientRect().width || PREVIEW_W
    const { dx, dy } = headerDragDelta(e.clientX - last.x, e.clientY - last.y, width, rect)
    drag.current = { x: e.clientX, y: e.clientY }
    move(dx, dy)
  }
  const endDrag = () => {
    drag.current = null
  }

  const crop = rect && dims && !sameHeaderRect(rect, centerHeaderRect(dims.w, dims.h)) ? headerCropFromRect(rect, dims.w, dims.h) : null
  const step = rect ? headerStep(rect) : 1
  const hintId = `${id}-hint`
  const helpId = `${id}-help`
  const position =
    rect && dims
      ? `Zoom ${headerZoomOf(rect, dims.w, dims.h).toFixed(1)} times. Showing ${pct(rect.width / dims.w)} percent of the width and ${pct(rectHeight(rect) / dims.h)} percent of the height, starting ${pct(rect.x / dims.w)} percent from the left and ${pct(rect.y / dims.h)} percent from the top.`
      : ''

  return (
    <>
      <label>
        Image file (PNG or JPEG){' '}
        <input name="file" type="file" accept="image/png,image/jpeg" required onChange={onChange} aria-describedby={hintId} />
      </label>
      <input type="hidden" name="cropX" value={crop?.x ?? ''} />
      <input type="hidden" name="cropY" value={crop?.y ?? ''} />
      <input type="hidden" name="cropWidth" value={crop?.width ?? ''} />
      <p id={hintId}>
        After you choose a file, a 3 to 1 frame shows what your header will show. Drag the picture or use the arrow keys to choose the part to keep, and zoom in
        if you want less of it. If you leave it alone, the middle of the picture is kept.
      </p>
      {error && <p role="alert">{error}</p>}
      {rect && dims && (
        <div role="group" aria-label="Crop header image">
          <p id={helpId}>
            Drag the picture to move it inside the frame, or select the frame and use the arrow keys (hold Shift to move faster), plus and minus to zoom, and
            Home to go back to the middle.
          </p>
          <canvas
            ref={canvasRef}
            width={PREVIEW_W}
            height={PREVIEW_H}
            tabIndex={0}
            role="img"
            aria-label="Header preview: the part of the picture that will show"
            aria-describedby={helpId}
            aria-roledescription="crop frame"
            data-testid="header-crop-preview"
            className="block w-full max-w-xl rounded-bv-card border border-bv-line"
            style={{ aspectRatio: '3 / 1', touchAction: 'none', cursor: 'grab' }}
            onKeyDown={onKeyDown}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          />
          <p role="status" aria-live="polite" data-testid="header-crop-status">{position}</p>
          <p>
            <label>
              Zoom{' '}
              <input
                type="range"
                className="min-h-11 w-full max-w-xs align-middle"
                min={1}
                max={maxHeaderZoom(dims.w, dims.h)}
                step={0.01}
                value={headerZoomOf(rect, dims.w, dims.h)}
                onChange={(e) => zoom(Number(e.currentTarget.value))}
              />
            </label>
          </p>
          <p className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => move(-step, 0)}>Move left</Button>
            <Button type="button" onClick={() => move(step, 0)}>Move right</Button>
            <Button type="button" onClick={() => move(0, -step)}>Move up</Button>
            <Button type="button" onClick={() => move(0, step)}>Move down</Button>
            <Button type="button" onClick={() => setRect(centerHeaderRect(dims.w, dims.h))}>Reset to the middle</Button>
          </p>
        </div>
      )}
    </>
  )
}
