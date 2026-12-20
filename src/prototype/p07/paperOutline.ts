import { context2d, makeCanvas } from './images'

type Point = { x: number; y: number }
export type PaperCorners = [Point, Point, Point, Point]

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

function validCorners(points: PaperCorners) {
  return points.every((point, index) => point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
    && distance(point, points[(index + 1) % 4]) >= 0.025
    && cross(point, points[(index + 1) % 4], points[(index + 2) % 4]) > 0.0004)
}

function otsuThreshold(gray: Uint8Array) {
  const counts = new Uint32Array(256)
  let total = 0
  for (const value of gray) {
    counts[value]++
    total += value
  }
  let lowerCount = 0
  let lowerSum = 0
  let best = 0
  let threshold = 255
  for (let value = 0; value < counts.length - 1; value++) {
    lowerCount += counts[value]
    lowerSum += counts[value] * value
    const upperCount = gray.length - lowerCount
    if (!lowerCount || !upperCount) continue
    const lowerMean = lowerSum / lowerCount
    const upperMean = (total - lowerSum) / upperCount
    const separation = upperMean - lowerMean
    const variance = lowerCount * upperCount * separation ** 2
    if (variance > best) {
      best = variance
      threshold = (lowerMean + upperMean) / 2
    }
  }
  return threshold
}

function hullChain(points: Point[]) {
  const chain: Point[] = []
  for (const point of points) {
    while (chain.length > 1 && cross(chain[chain.length - 2], chain[chain.length - 1], point) <= 0) chain.pop()
    chain.push(point)
  }
  return chain.slice(0, -1)
}

function polygonArea(points: Point[]) {
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length]
    return sum + point.x * next.y - point.y * next.x
  }, 0) / 2
}

function simplifySide(chain: Point[], tolerance: number): Point[] {
  const start = chain[0]
  const end = chain.at(-1)!
  const length = distance(start, end)
  let largest = tolerance
  let split = 0
  for (let index = 1; index < chain.length - 1; index++) {
    const deviation = Math.abs(cross(start, end, chain[index])) / length
    if (deviation > largest) {
      largest = deviation
      split = index
    }
  }
  if (!split) return [start]
  return simplifySide(chain.slice(0, split + 1), tolerance).concat(simplifySide(chain.slice(split), tolerance))
}

function fitCorners(boundary: Point[]) {
  boundary.sort((a, b) => a.x - b.x || a.y - b.y)
  const hull = hullChain(boundary).concat(hullChain(boundary.reverse()))
  if (hull.length < 4) return null
  const area = polygonArea(hull)
  // Split the closed contour across its longest diagonal before simplifying.
  let firstEnd = 0
  let secondEnd = 1
  let span = 0
  for (let first = 0; first < hull.length - 1; first++) {
    for (let second = first + 1; second < hull.length; second++) {
      const length = distance(hull[first], hull[second])
      if (length > span) {
        span = length
        firstEnd = first
        secondEnd = second
      }
    }
  }
  const firstArc = hull.slice(firstEnd, secondEnd + 1)
  const secondArc = hull.slice(secondEnd).concat(hull.slice(0, firstEnd + 1))
  for (const tolerance of [1, 1.5, 2, 3, 4, 6]) {
    const polygon = simplifySide(firstArc, tolerance).concat(simplifySide(secondArc, tolerance))
    if (polygon.length !== 4 || polygonArea(polygon) < area * 0.89) continue
    const first = polygon.reduce((best, point, index) => point.x + point.y < polygon[best].x + polygon[best].y ? index : best, 0)
    return polygon.slice(first).concat(polygon.slice(0, first)) as PaperCorners
  }
  return null
}

function supportedEdges(corners: PaperCorners, gray: Uint8Array, width: number, live: boolean) {
  return corners.every((point, index) => {
    const next = corners[(index + 1) % 4]
    const length = distance(point, next)
    const nx = (point.y - next.y) / length * 3
    const ny = (next.x - point.x) / length * 3
    let supported = 0
    for (let step = 1; step <= 9; step++) {
      const x = point.x + (next.x - point.x) * step / 10
      const y = point.y + (next.y - point.y) * step / 10
      const inside = gray[Math.round(y + ny) * width + Math.round(x + nx)]
      const outside = gray[Math.round(y - ny) * width + Math.round(x - nx)]
      if (inside - outside >= (live ? 13 : 22)) supported++
    }
    return supported >= (live ? 6 : 7)
  })
}

export function samplePaperGray(image: HTMLCanvasElement, width: number, height: number) {
  const ctx = context2d(makeCanvas(width, height), { willReadFrequently: true })
  ctx.drawImage(image, 0, 0, width, height)
  const { data } = ctx.getImageData(0, 0, width, height)
  const gray = new Uint8Array(width * height)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (77 * data[i * 4] + 150 * data[i * 4 + 1] + 29 * data[i * 4 + 2]) >> 8
  }

  return gray
}

export function detectPaperOutline(image: HTMLCanvasElement, live = false): PaperCorners | null {
  const scale = Math.min(1, 480 / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const gray = samplePaperGray(image, width, height)
  const threshold = otsuThreshold(gray)
  const visited = new Uint8Array(gray.length)
  const queue = new Int32Array(gray.length)
  const candidates: { corners: PaperCorners; area: number }[] = []
  for (let start = 0; start < gray.length; start++) {
    if (visited[start] || gray[start] <= threshold) continue
    let size = 1
    queue[0] = start
    visited[start] = 1
    let nearBorder = false
    const boundary: Point[] = []
    for (let head = 0; head < size; head++) {
      const pixel = queue[head]
      const x = pixel % width
      const y = Math.floor(pixel / width)
      if (x < 4 || y < 4 || x >= width - 4 || y >= height - 4) nearBorder = true
      const neighbors = [
        x > 0 ? pixel - 1 : -1, x < width - 1 ? pixel + 1 : -1,
        y > 0 ? pixel - width : -1, y < height - 1 ? pixel + width : -1,
      ]
      let edge = false
      for (const neighbor of neighbors) {
        if (neighbor < 0 || gray[neighbor] <= threshold) edge = true
        else if (!visited[neighbor]) {
          visited[neighbor] = 1
          queue[size++] = neighbor
        }
      }
      if (edge && !nearBorder) boundary.push({ x, y })
    }
    if (nearBorder || size < gray.length * 0.045 || size > gray.length * 0.85) continue
    const corners = fitCorners(boundary)
    if (!corners || size < polygonArea(corners) * 0.66 || !supportedEdges(corners, gray, width, live)) continue
    const normalized = corners.map(({ x, y }) => ({ x: (x + 0.5) / width, y: (y + 0.5) / height })) as PaperCorners
    if (validCorners(normalized)) candidates.push({ corners: normalized, area: polygonArea(corners) })
  }
  candidates.sort((a, b) => b.area - a.area)
  const [first, second] = candidates
  return first && (!second || second.area < first.area * 0.55) ? first.corners : null
}

export function rectifyPaper(image: HTMLCanvasElement, corners: PaperCorners) {
  if (!validCorners(corners)) throw new Error('四隅を画像内に置き、辺が交差しないように調整してください。')
  const [a, b, c, d] = corners.map(({ x, y }) => ({ x: x * image.width, y: y * image.height }))
  const targetWidth = (distance(a, b) + distance(d, c)) / 2
  const targetHeight = (distance(a, d) + distance(b, c)) / 2

  // Map the unit output rectangle back to the four source corners.
  const dx1 = b.x - c.x, dx2 = d.x - c.x, dx3 = a.x - b.x + c.x - d.x
  const dy1 = b.y - c.y, dy2 = d.y - c.y, dy3 = a.y - b.y + c.y - d.y
  const determinant = dx1 * dy2 - dx2 * dy1
  const g = (dx3 * dy2 - dx2 * dy3) / determinant
  const h = (dx1 * dy3 - dx3 * dy1) / determinant
  const ax = b.x - a.x + g * b.x, bx = d.x - a.x + h * d.x
  const ay = b.y - a.y + g * b.y, by = d.y - a.y + h * d.y

  // Keep the photographed surroundings available for an editor to expand the
  // crop. Project the original frame into the same coordinates as the paper.
  function project(x: number, y: number) {
    const m = ax - x * g, n = bx - x * h
    const p = ay - y * g, q = by - y * h
    const divisor = m * q - n * p
    return { x: ((x - a.x) * q - n * (y - a.y)) / divisor, y: (m * (y - a.y) - (x - a.x) * p) / divisor }
  }
  const sourceCorners = [project(0, 0), project(image.width, 0), project(image.width, image.height), project(0, image.height)]
  const xs = sourceCorners.map(({ x }) => x).filter(Number.isFinite)
  const ys = sourceCorners.map(({ y }) => y).filter(Number.isFinite)
  const xMin = Math.max(-3, Math.min(0, ...xs)), xMax = Math.min(4, Math.max(1, ...xs))
  const yMin = Math.max(-3, Math.min(0, ...ys)), yMax = Math.min(4, Math.max(1, ...ys))
  const xSpan = xMax - xMin, ySpan = yMax - yMin
  const scale = Math.min(1, 1920 / Math.max(targetWidth * xSpan, targetHeight * ySpan))
  const canvas = makeCanvas(Math.max(1, Math.round(targetWidth * xSpan * scale)), Math.max(1, Math.round(targetHeight * ySpan * scale)))
  const ctx = context2d(canvas)
  const { width, height } = canvas
  const input = context2d(image).getImageData(0, 0, image.width, image.height).data
  const output = ctx.createImageData(width, height)
  for (let row = 0; row < height; row++) {
    const v = yMin + (row + 0.5) / height * ySpan
    for (let column = 0; column < width; column++) {
      const u = xMin + (column + 0.5) / width * xSpan
      const divisor = g * u + h * v + 1
      const sourceX = (ax * u + bx * v + a.x) / divisor
      const sourceY = (ay * u + by * v + a.y) / divisor
      const out = (row * width + column) * 4
      if (!(sourceX >= 0 && sourceX < image.width && sourceY >= 0 && sourceY < image.height)) {
        output.data[out] = output.data[out + 1] = output.data[out + 2] = output.data[out + 3] = 255
        continue
      }
      const x = Math.max(0, Math.min(image.width - 1, sourceX - 0.5))
      const y = Math.max(0, Math.min(image.height - 1, sourceY - 0.5))
      const left = Math.floor(x), top = Math.floor(y)
      const right = Math.min(left + 1, image.width - 1), bottom = Math.min(top + 1, image.height - 1)
      const wx = x - left, wy = y - top
      for (let channel = 0; channel < 3; channel++) {
        const upper = input[(top * image.width + left) * 4 + channel] * (1 - wx)
          + input[(top * image.width + right) * 4 + channel] * wx
        const lower = input[(bottom * image.width + left) * 4 + channel] * (1 - wx)
          + input[(bottom * image.width + right) * 4 + channel] * wx
        output.data[out + channel] = upper * (1 - wy) + lower * wy
      }
      output.data[out + 3] = 255
    }
  }
  ctx.putImageData(output, 0, 0)
  return { canvas, rect: { left: -xMin / xSpan * width, right: (1 - xMin) / xSpan * width,
    top: -yMin / ySpan * height, bottom: (1 - yMin) / ySpan * height } }
}
