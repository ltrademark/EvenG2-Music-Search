// Shared domain types for the Music ID app.

/** Identification pipeline state, mirrored on both the phone UI and glasses. */
export type AppPhase = 'idle' | 'listening' | 'identifying' | 'result' | 'nomatch' | 'error'

/** Which phone-side tab is showing. Listening moved to the glasses. */
export type PhoneView = 'history' | 'settings'

/** One line in the debug log shown on the phone Debug tab. */
export interface DebugEntry {
  time: number
  label: string
  detail?: string
  /** true = healthy, false = problem, undefined = neutral/info. */
  ok?: boolean
}

/** Which screen the glasses are showing (independent of the phone view). */
export type GlassesScreen =
  | 'splash'
  | 'menu'
  | 'listening'
  | 'result'
  | 'nomatch'
  | 'historyList'
  | 'historyEmpty'
  | 'historyDetail'

/** A single identified track (normalized from AcoustID's response). */
export interface TrackMatch {
  /** AcoustID track id (stable across recordings). */
  acoustId: string
  /** MusicBrainz recording id, when available. */
  recordingId?: string
  /** MusicBrainz release-group id — used for the year and cover art. */
  releaseGroupId?: string
  title: string
  artist: string
  album?: string
  /** 4-digit release year, enriched from MusicBrainz when available. */
  year?: string
  /** Cover Art Archive URL (front-250) derived from the release group. */
  coverArtUrl?: string
  /** Cover art cached as a base64 data URI, so history renders offline and
   *  survives an export (the URL may 404 or be blocked later). */
  coverArtData?: string
  /** AcoustID match confidence, 0..1. */
  score: number
  /** Epoch millis of the FIRST time this track was identified. Never moves. */
  identifiedAt?: number
  /** Epoch millis of the most recent identification. Only set once seen again. */
  lastIdentifiedAt?: number
  /** How many times this track has been identified. Absent counts as 1. */
  identifyCount?: number
}

/** Captured audio ready for fingerprinting, plus mic-health stats. */
export interface CapturedAudio {
  /** Interleaved 16-bit PCM samples (mono → single channel). */
  samples: Int16Array
  /** Source sample rate in Hz (G2 mic = 16000). */
  sampleRate: number
  /** Channel count (G2 mic = 1). */
  channels: number
  /** Capture length in seconds. */
  durationSec: number
  /** Number of PCM chunks received from the mic (0 = mic delivered nothing). */
  chunkCount: number
  /** Total bytes received. */
  byteCount: number
  /** Peak absolute sample amplitude, 0–32767 (near 0 = silence). */
  peak: number
  /** RMS amplitude (loudness proxy). */
  rms: number
}
