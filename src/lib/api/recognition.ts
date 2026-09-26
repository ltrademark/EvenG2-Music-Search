// On-device audio recognition. We generate a compact acoustic signature
// locally with the `shazam-api` library's browser-safe pieces, then POST it to
// the recognition endpoint ourselves so we control the request (and can route
// it through a CORS relay when the webview blocks the direct call).
//
// Deep imports avoid the package index, which pulls in node-fetch and would
// break the browser build.
import { SignatureGenerator } from 'shazam-api/dist/algorithm'
import { s16LEToSamplesArray } from 'shazam-api/dist/utils'
import type { CapturedAudio, TrackMatch } from '../types'

// Recognition requests go through a CORS relay (the Cloudflare Worker in
// proxy/) — the endpoint sends no CORS headers and the webview enforces it.
// Baked in so no .env is needed; swap the constant, or override at build time
// with VITE_RECOGNITION_PROXY, to point at a different relay.
const RECOGNITION_PROXY = 'https://szm-prx.ltrademark.workers.dev'
const BASE = import.meta.env.VITE_RECOGNITION_PROXY || RECOGNITION_PROXY

// Sample roughly the last ~12s; cap to keep the signature reasonable.
const MAX_SAMPLES = 16000 * 12

const PARAMS: Record<string, string> = {
  sync: 'true',
  webv3: 'true',
  sampling: 'true',
  connected: '',
  shazamapiversion: 'v3',
  sharehub: 'true',
  video: 'v3',
}

export interface RecognitionResult {
  match: TrackMatch | null
  /** Whether the service returned a match. */
  matched: boolean
  /** Signature length in ms (for debugging). */
  sampleMs: number
  /** True when a rate-limited first attempt was quietly retried. */
  retried?: boolean
}

// The endpoint rate-limits hard but briefly, so one quiet retry turns most
// 429s into a normal result instead of a dead end.
const RETRY_MS = 2500
const MAX_RETRY_MS = 8000

const retryAfterMs = (res: Response): number => {
  const header = Number(res.headers.get('retry-after'))
  return Number.isFinite(header) && header > 0 ? Math.min(header * 1000, MAX_RETRY_MS) : RETRY_MS
}

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })

// Glasses show err.message, Debug panel shows err.detail. Keep raw response
// text out of message or it ends up printed across the lenses.
function appError(message: string, detail?: string): Error {
  const err = new Error(message)
  if (detail) (err as Error & { detail?: string }).detail = detail
  return err
}

const uuid = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
    .replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
    })
    .toUpperCase()

/**
 * Recognize the captured audio. Returns the best match (or null), plus
 * signature info for the debug panel. Throws on network/CORS failure.
 */
export async function recognize(
  audio: CapturedAudio,
  signal?: AbortSignal,
): Promise<RecognitionResult> {
  // Raw 16-bit LE PCM bytes → int16 sample array (the format the encoder wants).
  const bytes = new Uint8Array(
    audio.samples.buffer,
    audio.samples.byteOffset,
    Math.min(audio.samples.byteLength, MAX_SAMPLES * 2),
  )
  const samples = s16LEToSamplesArray(bytes)

  const signature = new SignatureGenerator().getSignature(samples)
  if (!signature) throw new Error('Failed to generate the audio signature.')

  const sampleMs = Math.round((signature.numberSamples / signature.sampleRateHz) * 1000)
  const body = JSON.stringify({
    timezone: 'Europe/Paris',
    signature: { uri: signature.encodeToUri(), samplems: sampleMs },
    timestamp: Date.now(),
    context: {},
    geolocation: {},
  })

  const url = new URL(`${BASE}/discovery/v5/en/US/android/-/tag/${uuid()}/${uuid()}`)
  for (const [k, v] of Object.entries(PARAMS)) url.searchParams.append(k, v)

  const send = async (): Promise<Response> => {
    try {
      return await fetch(url.toString(), {
        method: 'POST',
        // User-Agent / Accept-Encoding are set by the browser and can't be overridden.
        headers: {
          'X-Shazam-Platform': 'IPHONE',
          'X-Shazam-AppVersion': '14.1.0',
          Accept: '*/*',
          'Content-Type': 'application/json',
          'Accept-Language': 'en',
        },
        body,
        signal,
      })
    } catch (err) {
      // A cross-origin fetch that's blocked surfaces only as a generic TypeError.
      throw appError(
        'Could not reach the music service.',
        `${new URL(BASE).host}: ${(err as Error).message}. Check the proxy is deployed and whitelisted in app.json.`,
      )
    }
  }

  let res = await send()
  let retried = false
  if (res.status === 429 && !signal?.aborted) {
    await delay(retryAfterMs(res), signal)
    if (!signal?.aborted) {
      res = await send()
      retried = true
    }
  }

  // Relay labels everything JSON but passes the body straight through, so an
  // upstream error page lands here as HTML. Parse by hand to keep the status.
  const raw = await res.text()
  const snippet = () => raw.replace(/\s+/g, ' ').trim().slice(0, 120)

  // Status first. A rate-limited reply is an HTML page wearing the relay's
  // JSON label, so parsing it would bury the useful part.
  if (!res.ok) {
    const retry = res.headers.get('retry-after')
    throw appError(
      res.status === 429
        ? 'Too many searches right now. Give it a minute.'
        : 'The music service is having trouble.',
      `HTTP ${res.status} ${res.statusText || ''}${retry ? ` retry-after ${retry}` : ''}: ${snippet()}`,
    )
  }

  let data: any
  try {
    data = JSON.parse(raw)
  } catch {
    throw appError('The music service sent something unexpected.', `HTTP ${res.status} not JSON: ${snippet()}`)
  }
  return { match: toTrackMatch(data), matched: !!data?.matches?.length, sampleMs, retried }
}

/** Map a recognition response to our TrackMatch, or null if no usable match. */
function toTrackMatch(data: any): TrackMatch | null {
  if (!data?.matches?.length || !data.track) return null
  const track = data.track
  const song = (track.sections ?? []).find((s: any) => s.type === 'SONG')
  const meta: any[] = song?.metadata ?? []
  const field = (title: string) => meta.find((m) => m.title === title)?.text

  return {
    acoustId: track.key ?? `${track.title} - ${track.subtitle}`,
    title: track.title,
    artist: track.subtitle,
    album: field('Album'),
    year: field('Released'),
    coverArtUrl: track.images?.coverarthq ?? track.images?.coverart,
    score: 1,
  }
}
