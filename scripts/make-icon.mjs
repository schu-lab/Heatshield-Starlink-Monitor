// Generates resources/icon.png and resources/icon.ico from the original
// Lucide ShieldCheck geometry used by the app header. No image dependencies.
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PNG_SIZE = 256
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const SCALE = 4
const GLYPH_SIZE_RATIO = 20 / 36
const STROKE_WIDTH = 2
const CYAN = [0x40, 0xe0, 0xc1, 0xff]
const DARK = [0x06, 0x11, 0x0f, 0xff]

const LUCIDE_SHIELD_CHECK_PATHS = [
  'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
  'm9 12 2 2 4-4'
]

const GLYPH_SUBPATHS = LUCIDE_SHIELD_CHECK_PATHS.flatMap(flattenSvgPath)

function iconPixels(size) {
  const hi = size * SCALE
  const high = Buffer.alloc(hi * hi * 4)

  for (let y = 0; y < hi; y += 1) {
    for (let x = 0; x < hi; x += 1) {
      const px = (x + 0.5) / SCALE
      const py = (y + 0.5) / SCALE
      const pixel = high.subarray((y * hi + x) * 4, (y * hi + x) * 4 + 4)
      const background = roundedRectAlpha(px, py, 0, 0, size, size, size * 0.25)
      if (background > 0) blend(pixel, CYAN, background)

      const [gx, gy] = toGlyphPoint(px, py, size)
      const glyphAlpha = Math.max(...GLYPH_SUBPATHS.map((points) => polylineAlpha(gx, gy, points, STROKE_WIDTH)))
      if (glyphAlpha > 0) blend(pixel, DARK, glyphAlpha)
    }
  }

  return downsample(high, size, SCALE)
}

function toGlyphPoint(x, y, size) {
  const markSize = size * GLYPH_SIZE_RATIO
  const origin = (size - markSize) / 2
  return [((x - origin) / markSize) * 24, ((y - origin) / markSize) * 24]
}

function flattenSvgPath(path) {
  const tokens = path.match(/[a-zA-Z]|[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/g) ?? []
  const subpaths = []
  let points = []
  let index = 0
  let command = ''
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0

  const isCommand = (token) => /^[a-zA-Z]$/.test(token)
  const readNumber = () => Number(tokens[index++])
  const hasNumber = () => index < tokens.length && !isCommand(tokens[index])
  const currentPoint = () => [x, y]
  const flush = () => {
    if (points.length > 1) subpaths.push(points)
    points = []
  }
  const moveTo = (nextX, nextY) => {
    flush()
    x = nextX
    y = nextY
    startX = x
    startY = y
    points.push(currentPoint())
  }
  const lineTo = (nextX, nextY) => {
    x = nextX
    y = nextY
    points.push(currentPoint())
  }

  while (index < tokens.length) {
    if (isCommand(tokens[index])) command = tokens[index++]
    const relative = command === command.toLowerCase()
    const op = command.toLowerCase()

    if (op === 'm') {
      let first = true
      while (hasNumber()) {
        const nextX = readNumber()
        const nextY = readNumber()
        const targetX = relative ? x + nextX : nextX
        const targetY = relative ? y + nextY : nextY
        if (first) moveTo(targetX, targetY)
        else lineTo(targetX, targetY)
        first = false
      }
      command = relative ? 'l' : 'L'
    } else if (op === 'l') {
      while (hasNumber()) {
        const nextX = readNumber()
        const nextY = readNumber()
        lineTo(relative ? x + nextX : nextX, relative ? y + nextY : nextY)
      }
    } else if (op === 'h') {
      while (hasNumber()) {
        const nextX = readNumber()
        lineTo(relative ? x + nextX : nextX, y)
      }
    } else if (op === 'v') {
      while (hasNumber()) {
        const nextY = readNumber()
        lineTo(x, relative ? y + nextY : nextY)
      }
    } else if (op === 'c') {
      while (hasNumber()) {
        const c1 = [readNumber(), readNumber()]
        const c2 = [readNumber(), readNumber()]
        const end = [readNumber(), readNumber()]
        const p0 = currentPoint()
        const p1 = relative ? [x + c1[0], y + c1[1]] : c1
        const p2 = relative ? [x + c2[0], y + c2[1]] : c2
        const p3 = relative ? [x + end[0], y + end[1]] : end
        for (let step = 1; step <= 24; step += 1) {
          points.push(cubicPoint(p0, p1, p2, p3, step / 24))
        }
        x = p3[0]
        y = p3[1]
      }
    } else if (op === 'a') {
      while (hasNumber()) {
        const rx = readNumber()
        const ry = readNumber()
        const rotation = readNumber()
        const largeArc = readNumber()
        const sweep = readNumber()
        const nextX = readNumber()
        const nextY = readNumber()
        const endX = relative ? x + nextX : nextX
        const endY = relative ? y + nextY : nextY
        for (const point of arcPoints(x, y, rx, ry, rotation, largeArc, sweep, endX, endY)) points.push(point)
        x = endX
        y = endY
      }
    } else if (op === 'z') {
      lineTo(startX, startY)
      flush()
    } else {
      throw new Error(`Unsupported SVG path command: ${command}`)
    }
  }

  flush()
  return subpaths
}

function cubicPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t
  return [
    mt ** 3 * p0[0] + 3 * mt ** 2 * t * p1[0] + 3 * mt * t ** 2 * p2[0] + t ** 3 * p3[0],
    mt ** 3 * p0[1] + 3 * mt ** 2 * t * p1[1] + 3 * mt * t ** 2 * p2[1] + t ** 3 * p3[1]
  ]
}

function arcPoints(x1, y1, rxInput, ryInput, rotationDeg, largeArcFlag, sweepFlag, x2, y2) {
  let rx = Math.abs(rxInput)
  let ry = Math.abs(ryInput)
  if (rx === 0 || ry === 0) return [[x2, y2]]

  const phi = (rotationDeg * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const xPrime = cosPhi * dx + sinPhi * dy
  const yPrime = -sinPhi * dx + cosPhi * dy
  const lambda = xPrime ** 2 / rx ** 2 + yPrime ** 2 / ry ** 2
  if (lambda > 1) {
    const scale = Math.sqrt(lambda)
    rx *= scale
    ry *= scale
  }

  const sign = largeArcFlag === sweepFlag ? -1 : 1
  const numerator = rx ** 2 * ry ** 2 - rx ** 2 * yPrime ** 2 - ry ** 2 * xPrime ** 2
  const denominator = rx ** 2 * yPrime ** 2 + ry ** 2 * xPrime ** 2
  const factor = sign * Math.sqrt(Math.max(0, numerator / denominator))
  const cxPrime = factor * ((rx * yPrime) / ry)
  const cyPrime = factor * (-(ry * xPrime) / rx)
  const cx = cosPhi * cxPrime - sinPhi * cyPrime + (x1 + x2) / 2
  const cy = sinPhi * cxPrime + cosPhi * cyPrime + (y1 + y2) / 2

  const startVector = [(xPrime - cxPrime) / rx, (yPrime - cyPrime) / ry]
  const endVector = [(-xPrime - cxPrime) / rx, (-yPrime - cyPrime) / ry]
  const startAngle = vectorAngle([1, 0], startVector)
  let deltaAngle = vectorAngle(startVector, endVector)
  if (!sweepFlag && deltaAngle > 0) deltaAngle -= Math.PI * 2
  if (sweepFlag && deltaAngle < 0) deltaAngle += Math.PI * 2

  const count = Math.max(4, Math.ceil(Math.abs(deltaAngle) / (Math.PI / 16)))
  return Array.from({ length: count }, (_, index) => {
    const theta = startAngle + deltaAngle * ((index + 1) / count)
    const x = cx + cosPhi * rx * Math.cos(theta) - sinPhi * ry * Math.sin(theta)
    const y = cy + sinPhi * rx * Math.cos(theta) + cosPhi * ry * Math.sin(theta)
    return [x, y]
  })
}

function vectorAngle([ux, uy], [vx, vy]) {
  const sign = ux * vy - uy * vx < 0 ? -1 : 1
  const dot = ux * vx + uy * vy
  const length = Math.hypot(ux, uy) * Math.hypot(vx, vy)
  return sign * Math.acos(clamp(dot / length, -1, 1))
}

function roundedRectAlpha(x, y, left, top, width, height, radius) {
  const dx = Math.max(left - x, 0, x - (left + width))
  const dy = Math.max(top - y, 0, y - (top + height))
  const outside = Math.hypot(dx, dy)
  const cx = Math.min(Math.max(x, left + radius), left + width - radius)
  const cy = Math.min(Math.max(y, top + radius), top + height - radius)
  const corner = Math.hypot(x - cx, y - cy) - radius
  const distance = Math.max(outside, corner)
  return clamp(0.5 - distance, 0, 1)
}

function polylineAlpha(x, y, points, width) {
  let best = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length; index += 1) {
    best = Math.min(best, distanceToSegment(x, y, points[index - 1], points[index]))
  }
  return clamp((width / 2 + 0.18 - best) / 0.3, 0, 1)
}

function distanceToSegment(x, y, [x1, y1], [x2, y2]) {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq === 0 ? 0 : clamp(((x - x1) * dx + (y - y1) * dy) / lengthSq, 0, 1)
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))
}

function blend(pixel, color, alpha) {
  const srcAlpha = (color[3] / 255) * alpha
  const dstAlpha = pixel[3] / 255
  const outAlpha = srcAlpha + dstAlpha * (1 - srcAlpha)
  if (outAlpha <= 0) return
  for (let index = 0; index < 3; index += 1) {
    pixel[index] = Math.round((color[index] * srcAlpha + pixel[index] * dstAlpha * (1 - srcAlpha)) / outAlpha)
  }
  pixel[3] = Math.round(outAlpha * 255)
}

function downsample(high, size, scale) {
  const hi = size * scale
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const totals = [0, 0, 0, 0]
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const at = ((y * scale + sy) * hi + x * scale + sx) * 4
          for (let channel = 0; channel < 4; channel += 1) totals[channel] += high[at + channel]
        }
      }
      const target = (y * size + x) * 4
      for (let channel = 0; channel < 4; channel += 1) out[target + channel] = Math.round(totals[channel] / scale ** 2)
    }
  }
  return out
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function pngFromPixels(size, pixels) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    pixels.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function icoFromPngs(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  let offset = 6 + entries.length * 16
  const directory = []
  for (const entry of entries) {
    const record = Buffer.alloc(16)
    record[0] = entry.size === 256 ? 0 : entry.size
    record[1] = entry.size === 256 ? 0 : entry.size
    record[2] = 0
    record[3] = 0
    record.writeUInt16LE(1, 4)
    record.writeUInt16LE(32, 6)
    record.writeUInt32LE(entry.png.length, 8)
    record.writeUInt32LE(offset, 12)
    directory.push(record)
    offset += entry.png.length
  }
  return Buffer.concat([header, ...directory, ...entries.map((entry) => entry.png)])
}

const resourcesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources')
mkdirSync(resourcesDir, { recursive: true })

const png = pngFromPixels(PNG_SIZE, iconPixels(PNG_SIZE))
const ico = icoFromPngs(ICO_SIZES.map((size) => ({ size, png: pngFromPixels(size, iconPixels(size)) })))

const pngOut = join(resourcesDir, 'icon.png')
const icoOut = join(resourcesDir, 'icon.ico')
writeFileSync(pngOut, png)
writeFileSync(icoOut, ico)
console.log(`wrote ${pngOut} (${png.length} bytes)`)
console.log(`wrote ${icoOut} (${ico.length} bytes)`)
