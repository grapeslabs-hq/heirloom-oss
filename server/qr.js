// A QR code as an SVG, made on the server (Book Studio: the audio QR code of a story with a voice memo). Error correction level
// M (a smudge in print still scans); the smallest version that fits. The picture has no script and no style attribute.
import qrcode from 'qrcode-generator'

/** `text` (an address) as an <svg> that scales to its box; `label` is what a screen reader says. */
export function qrSvg(text, label = '') {
  const code = qrcode(0, 'M')
  code.addData(String(text))
  code.make()
  const n = code.getModuleCount()
  const quiet = 2 // the quiet zone (the standard asks for 4; print margins around it supply the rest)
  let d = ''
  for (let y = 0; y < n; y++) {
    let x = 0
    while (x < n) {
      if (!code.isDark(y, x)) { x++; continue }
      let w = 1
      while (x + w < n && code.isDark(y, x + w)) w++
      d += `M${x + quiet} ${y + quiet}h${w}v1h${-w}z`
      x += w
    }
  }
  const size = n + quiet * 2
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}

/** The dark modules of the code for `text` as rows of 0 and 1 (tests compare them with another encoder's). */
export function qrMatrix(text) {
  const code = qrcode(0, 'M')
  code.addData(String(text))
  code.make()
  const n = code.getModuleCount()
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (code.isDark(y, x) ? 1 : 0)).join(''))
}
