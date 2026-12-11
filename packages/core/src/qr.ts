import { encode } from 'uqr'
import { QR_MIN_QUIET, renderQrSvg } from './qr-layout.js'

/**
 * Render a QR code as a square SVG, `size` pixels on a side (spec section 8).
 * Medium error correction. Rows are merged into one path so the output stays small.
 */
export function qrSvg(text: string, size: number): string {
  const { data, size: n, version } = encode(text, { ecc: 'M', border: 0 })
  return renderQrSvg(data, { style: 'square', version, modules: n, quiet: QR_MIN_QUIET, totalModules: n + QR_MIN_QUIET * 2, pixels: size, plate: null })
}
