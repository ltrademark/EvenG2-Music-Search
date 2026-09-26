import { getBridge } from '../bridge'
import type { TrackMatch } from '../types'

/** Newest activity on an entry, so a repeat sorts above an older first-hear. */
const seenAt = (m: TrackMatch): number => m.lastIdentifiedAt ?? m.identifiedAt ?? 0

const minDefined = (a?: number, b?: number): number | undefined =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b)

const maxDefined = (a?: number, b?: number): number | undefined =>
  a === undefined ? b : b === undefined ? a : Math.max(a, b)

const HISTORY_KEY = 'musicid.history'
// Higher than the glasses' short list — entries now carry base64 art, so watch
// the localStorage footprint if this grows much further.
const MAX_ENTRIES = 50

export async function loadHistory(): Promise<TrackMatch[]> {
  const bridge = await getBridge()
  const raw = await bridge.getLocalStorage(HISTORY_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as TrackMatch[]) : []
  } catch {
    return []
  }
}

/**
 * Prepend a match to the history, drop an immediately-repeated track, and cap
 * the list. Returns the updated list so callers can reuse it without re-reading.
 */
export async function addToHistory(match: TrackMatch): Promise<TrackMatch[]> {
  const existing = await loadHistory()
  const prior = existing.find((m) => m.acoustId === match.acoustId)

  // A repeat keeps its original identifiedAt and just bumps the count, so the
  // first-heard date survives while lastIdentifiedAt tracks the newest hit.
  const entry: TrackMatch = prior
    ? {
        ...match,
        coverArtData: match.coverArtData ?? prior.coverArtData,
        coverArtUrl: match.coverArtUrl ?? prior.coverArtUrl,
        identifiedAt: prior.identifiedAt ?? match.identifiedAt,
        lastIdentifiedAt: match.identifiedAt,
        identifyCount: (prior.identifyCount ?? 1) + 1,
      }
    : { ...match, identifyCount: 1 }

  const deduped = existing.filter((m) => m.acoustId !== match.acoustId)
  const updated = [entry, ...deduped].slice(0, MAX_ENTRIES)

  const bridge = await getBridge()
  await bridge.setLocalStorage(HISTORY_KEY, JSON.stringify(updated))
  return updated
}

export async function clearHistory(): Promise<void> {
  const bridge = await getBridge()
  await bridge.setLocalStorage(HISTORY_KEY, JSON.stringify([]))
}

/**
 * Merge an imported list into the existing history: imported entries win on
 * `acoustId` collisions, order is newest-first by `identifiedAt`, and the whole
 * thing is capped. Returns the persisted list.
 */
export async function importHistory(incoming: TrackMatch[]): Promise<TrackMatch[]> {
  const existing = await loadHistory()
  const byId = new Map<string, TrackMatch>()
  for (const m of existing) byId.set(m.acoustId, m)

  for (const m of incoming) {
    const prior = byId.get(m.acoustId)
    if (!prior) {
      byId.set(m.acoustId, m)
      continue
    }
    // Imported fields win, but keep the earliest first-heard, the newest
    // repeat, and the higher count. Max rather than sum, since an import
    // usually overlaps the local history instead of extending it.
    byId.set(m.acoustId, {
      ...prior,
      ...m,
      identifiedAt: minDefined(prior.identifiedAt, m.identifiedAt),
      lastIdentifiedAt: maxDefined(prior.lastIdentifiedAt, m.lastIdentifiedAt),
      identifyCount: Math.max(prior.identifyCount ?? 1, m.identifyCount ?? 1),
    })
  }

  const merged = [...byId.values()]
    .sort((a, b) => seenAt(b) - seenAt(a))
    .slice(0, MAX_ENTRIES)

  const bridge = await getBridge()
  await bridge.setLocalStorage(HISTORY_KEY, JSON.stringify(merged))
  return merged
}
