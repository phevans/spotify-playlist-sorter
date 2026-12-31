import { getAccessToken } from './auth.js'

const API = 'https://api.spotify.com/v1'
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** The longest `Retry-After` worth sitting out: someone is waiting for a tap, nobody for a background read. */
const MAX_WAIT_S = 5
const MAX_BACKGROUND_WAIT_S = 60
const UNKNOWN_WAIT_S = 2 // a 429 that doesn't say how long

export class SpotifyError extends Error {
  constructor(status, body, retryAfter = null) {
    super(`Spotify API ${status}: ${body}`)
    this.name = 'SpotifyError'
    this.status = status
    this.retryAfter = retryAfter // seconds, if Spotify said
    this.quotaExceeded = status === 429 && body.includes('QUOTA_EXCEEDED')
    this.noActiveDevice = status === 404 && body.includes('NO_ACTIVE_DEVICE')
  }
}

/**
 * Calls the Web API. Retries once after a rejected token, a short 429 or a 5xx. A POST isn't repeated after
 * a 5xx: Spotify may have applied it already, and a repeat would add a track or create a playlist twice.
 * `background` waits longer for a 429; `retry: false` leaves 429s and 5xxs to the caller.
 */
async function apiFetch(path, { background = false, retry = true, ...options } = {}) {
  const method = options.method ?? 'GET'
  let refreshed = false
  let force = false
  let waited = false

  for (;;) {
    const token = await getAccessToken({ force })
    force = false
    if (!token) throw new Error('Not authenticated')

    const res = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    })

    if (res.status === 204) return null
    const text = await res.text()
    if (res.ok) return parseBody(text)

    const header = Number.parseInt(res.headers.get('Retry-After') ?? '', 10)
    const error = new SpotifyError(res.status, text, Number.isFinite(header) ? header : null)

    if (res.status === 401 && !refreshed) {
      refreshed = true
      force = true
      continue
    }
    if (!retry || waited) throw error
    if (res.status === 429 && !error.quotaExceeded) {
      const wait = error.retryAfter ?? UNKNOWN_WAIT_S
      if (wait > (background ? MAX_BACKGROUND_WAIT_S : MAX_WAIT_S)) throw error
      waited = true
      await sleep(wait * 1000)
      continue
    }
    if (res.status >= 500 && method !== 'POST') {
      waited = true
      await sleep(1000)
      continue
    }
    throw error
  }
}

/** Some writes answer 200 with an empty body, and player commands with one that isn't JSON. */
function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const nextPath = (next) => (next ? next.replace('https://api.spotify.com/v1', '') : null)

export async function fetchCurrentUser() {
  return apiFetch('/me')
}

export async function fetchAllPlaylists() {
  const playlists = []
  let url = '/me/playlists?limit=50'
  while (url) {
    const data = await apiFetch(url, { background: true })
    playlists.push(...data.items)
    url = data.next ? data.next.replace('https://api.spotify.com/v1', '') : null
  }
  return playlists
}

export async function fetchAllPlaylistTracks(playlistId) {
  const tracks = []
  const fields = 'next,items(track(id,uri,name,duration_ms,artists(name),album(name,images)))'
  let url = `/playlists/${playlistId}/tracks?limit=100&fields=${encodeURIComponent(fields)}`
  while (url) {
    const data = await apiFetch(url)
    for (const item of data.items) {
      if (item.track && item.track.id) tracks.push(item.track)
    }
    url = data.next ? data.next.replace('https://api.spotify.com/v1', '') : null
  }
  return tracks
}

export async function fetchPlaylistSnapshot(playlistId) {
  const data = await apiFetch(`/playlists/${playlistId}?fields=snapshot_id`)
  return data.snapshot_id
}

export async function reorderPlaylistTracks(playlistId, rangeStart, insertBefore, snapshotId) {
  return apiFetch(`/playlists/${playlistId}/tracks`, {
    method: 'PUT',
    body: JSON.stringify({
      range_start: rangeStart,
      insert_before: insertBefore,
      range_length: 1,
      snapshot_id: snapshotId,
    }),
  })
}

export async function playTrack(deviceId, trackUri, positionMs = 0) {
  const body = { uris: [trackUri] }
  if (positionMs > 0) body.position_ms = positionMs
  return apiFetch(`/me/player/play?device_id=${deviceId}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export async function savePlaylistOrder(playlistId, uris) {
  // PUT replaces the playlist but is capped at 100; POST appends subsequent batches
  await apiFetch(`/playlists/${playlistId}/tracks`, {
    method: 'PUT',
    body: JSON.stringify({ uris: uris.slice(0, 100) }),
  })
  for (let i = 100; i < uris.length; i += 100) {
    await apiFetch(`/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
    })
  }
}

export async function pausePlayback(deviceId) {
  return apiFetch(`/me/player/pause?device_id=${deviceId}`, { method: 'PUT' })
}

export async function seekPlayback(deviceId, positionMs) {
  return apiFetch(`/me/player/seek?device_id=${deviceId}&position_ms=${positionMs}`, {
    method: 'PUT',
  })
}

// ── Tag playlists (see src/tags.js). Post-February-2026 endpoints: /items, /me/playlists. ──

/** Every item URI in a playlist (tracks and episodes), in order, duplicates included. */
export async function fetchPlaylistItemUris(playlistId) {
  const uris = []
  const fields = 'next,items(item(uri,type))'
  let url = `/playlists/${playlistId}/items?limit=50&fields=${encodeURIComponent(fields)}`
  while (url) {
    const data = await apiFetch(url, { background: true })
    for (const entry of data.items ?? []) {
      const uri = entry?.item?.uri
      if (uri && !uri.startsWith('spotify:local:')) uris.push(uri)
    }
    url = nextPath(data.next)
  }
  return uris
}

/** Adds up to 100 URIs. Spotify doesn't deduplicate, so callers must check membership first. */
export async function addPlaylistItems(playlistId, uris) {
  const data = await apiFetch(`/playlists/${playlistId}/items`, {
    method: 'POST',
    body: JSON.stringify({ uris }),
  })
  return data?.snapshot_id ?? null
}

/** Removes every copy of up to 100 URIs. */
export async function removePlaylistItems(playlistId, uris) {
  const data = await apiFetch(`/playlists/${playlistId}/items`, {
    method: 'DELETE',
    body: JSON.stringify({ items: uris.map(uri => ({ uri })) }),
  })
  return data?.snapshot_id ?? null
}

export async function createPlaylist({ name, description, isPublic = false }) {
  return apiFetch('/me/playlists', {
    method: 'POST',
    body: JSON.stringify({ name, description, public: isPublic }),
  })
}

export async function updatePlaylistDetails(playlistId, details) {
  return apiFetch(`/playlists/${playlistId}`, {
    method: 'PUT',
    body: JSON.stringify(details),
  })
}

// ── Whatever is playing, on any device (TrackTagger, see src/tagger/) ──

/** The playback state, or null when no device is active. Never retried here: the poller has its own pace. */
export async function fetchPlayback() {
  return apiFetch('/me/player?additional_types=track,episode', { retry: false })
}

export async function fetchDevices() {
  return (await apiFetch('/me/player/devices'))?.devices ?? []
}

/** Resumes on the active device, or on `deviceId`. */
export async function resumePlayback(deviceId) {
  return apiFetch(`/me/player/play${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''}`, { method: 'PUT' })
}

export async function pauseActive() {
  return apiFetch('/me/player/pause', { method: 'PUT' })
}

export async function seekActive(positionMs) {
  return apiFetch(`/me/player/seek?position_ms=${Math.round(positionMs)}`, { method: 'PUT' })
}

export async function skipToNext() {
  return apiFetch('/me/player/next', { method: 'POST' })
}

export async function skipToPrevious() {
  return apiFetch('/me/player/previous', { method: 'POST' })
}

// ── Liked Songs. Needs the user-library-* scopes. ──

export async function isLiked(uri) {
  return (await apiFetch(`/me/library/contains?uris=${encodeURIComponent(uri)}`))?.[0] === true
}

export async function setLiked(uri, liked) {
  return apiFetch(`/me/library?uris=${encodeURIComponent(uri)}`, { method: liked ? 'PUT' : 'DELETE' })
}
