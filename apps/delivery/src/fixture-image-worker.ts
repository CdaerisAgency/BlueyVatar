// Forked by syntheticOriginal() in fixture-resolver.ts (issue #149). Makes the synthetic load-test
// original once and exits, so sharp stays out of the delivery process.
import sharp from 'sharp'

try {
  const jpeg = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 50 } } })
    .jpeg({ quality: 90 })
    .toBuffer()
  process.send!({ ok: true, output: jpeg.toString('base64') }, () => process.exit(0))
} catch (err) {
  process.send!({ ok: false, error: String(err) }, () => process.exit(1))
}
