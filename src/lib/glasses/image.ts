import { ImageRawDataUpdate } from '@evenrealities/even_hub_sdk'
import { getBridge } from '../bridge'
import { encodeGray4Png } from './png'

const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16))

export interface RenderOptions {
  /** Ordered-dither for smoother tone on photos (album art). Default true. */
  dither?: boolean
}

// Set from App.vue so on-device timings land in the Debug panel.
let trace: ((label: string, detail?: string) => void) | null = null
export function setImageTrace(fn: typeof trace): void {
  trace = fn
}

const since = (t: number) => `${Math.round(performance.now() - t)}ms`

/** Draw a source into w*h and return one 0-15 gray level per pixel. */
function toGrayLevels(
  source: CanvasImageSource,
  width: number,
  height: number,
  dither: boolean,
): Uint8Array {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, width, height)
  const d = ctx.getImageData(0, 0, width, height).data

  const levels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const a = d[i + 3] / 255
      const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * a
      let level = (lum / 255) * 15
      if (dither) level += BAYER_4[y & 3][x & 3] - 0.5
      levels[y * width + x] = Math.max(0, Math.min(15, Math.round(level)))
    }
  }
  return levels
}

/** Encode any image source to 4-bit grayscale PNG bytes at w*h. */
export function imageToPng(
  source: CanvasImageSource,
  width: number,
  height: number,
  opts: RenderOptions = {},
): Promise<Uint8Array> {
  return encodeGray4Png(toGrayLevels(source, width, height, opts.dither ?? true), width, height)
}

/**
 * Fetch an image and encode it as 4-bit grayscale PNG bytes at w*h.
 * Returns null on any failure so the caller can fall back to the placeholder.
 */
export async function loadImagePng(
  url: string,
  width: number,
  height: number,
  opts?: RenderOptions,
): Promise<Uint8Array | null> {
  try {
    const t0 = performance.now()
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    const tFetch = since(t0)

    const t1 = performance.now()
    const bitmap = await createImageBitmap(blob)
    const tDecode = since(t1)

    try {
      const t2 = performance.now()
      const png = await imageToPng(bitmap, width, height, opts)
      trace?.(
        `Art encoded ${png.length}B`,
        `fetch ${tFetch} · decode ${tDecode} · encode ${since(t2)}`,
      )
      return png
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

/** A "no art" placeholder: a hollow box outline. */
export function placeholderPng(width: number, height: number): Promise<Uint8Array> {
  const levels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2
      levels[y * width + x] = edge ? 8 : 0
    }
  }
  return encodeGray4Png(levels, width, height)
}

/** Push encoded image bytes to an existing image container. */
export async function pushImage(
  containerID: number,
  containerName: string,
  imageData: Uint8Array,
): Promise<void> {
  const bridge = await getBridge()
  const t0 = performance.now()
  await bridge.updateImageRawData(
    new ImageRawDataUpdate({ containerID, containerName, imageData }),
  )
  trace?.(`Art pushed ${imageData.length}B`, `bridge ${since(t0)}`)
}
