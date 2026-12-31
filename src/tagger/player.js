// What Spotify is playing, on whichever device is active, kept current by asking (the Web API can't push).
// No React in here, so it can be tested with a scripted Spotify and a fake clock.

export const POLL_PLAYING_MS = 3_000
export const POLL_IDLE_MS = 5_000
const MIN_DELAY_MS = 1_000
const AFTER_END_MS = 350          // a song ends, then Spotify needs a moment to report the next one
const AFTER_COMMAND_MS = [300, 900, 1_800]
const HOLD_MS = 2_500             // how long a command's result is believed over Spotify's older answer
const BACKOFF_MAX_MS = 60_000
const QUOTA_BACKOFF_MS = 300_000

export const BACK_MS = 10_000
export const FORWARD_MS = 20_000
const END_MARGIN_MS = 1_000
const RESTART_AFTER_MS = 3_000

/** Back 10s, clamped at the start. */
export const backTarget = (positionMs) => Math.max(0, positionMs - BACK_MS)

/** Forward 20s, or null to skip to the next track because that reaches the end. */
export function forwardTarget(positionMs, durationMs) {
  const target = Math.max(0, positionMs) + FORWARD_MS
  return durationMs > 0 && target >= durationMs - END_MARGIN_MS ? null : target
}

/** A playback state from the Web API as the screen needs it. `null` (no active device) means nothing playing. */
export function parsePlayback(data, at) {
  const type = data?.currently_playing_type
  const raw = data?.item
  if (!data || (!raw && type !== 'ad')) return { item: null, isPlaying: false, progressMs: 0, at, disallows: {} }

  const kind = type === 'ad' ? 'ad' : raw.is_local || raw.uri?.startsWith('spotify:local:') ? 'local' : raw.type
  const by = kind === 'episode' ? raw.show?.name : raw?.artists?.map(a => a.name).filter(Boolean).join(', ')
  return {
    item: {
      uri: raw?.uri ?? null,
      kind,
      title: raw?.name || (kind === 'ad' ? 'Advertisement' : 'Unknown title'),
      by: (kind !== 'ad' && by) || '',
      durationMs: raw?.duration_ms ?? 0,
      taggable: kind === 'track' || kind === 'episode',
    },
    isPlaying: !!data.is_playing,
    progressMs: data.progress_ms ?? 0,
    at,
    disallows: data.actions?.disallows ?? {},
  }
}

export function positionAt(state, now) {
  if (!state.item) return 0
  const position = state.progressMs + (state.isPlaying ? Math.max(0, now - state.at) : 0)
  return state.item.durationMs > 0 ? Math.min(position, state.item.durationMs) : position
}

/**
 * State: { status, item, isPlaying, progressMs, at, disallows, changing, problem }
 * - status: 'loading' until the first answer, then 'ready'
 * - changing: a skip was sent and the new track isn't known yet, so nothing should be tagged
 * - problem: null, 'offline' or 'busy'; the last known track stays on screen
 */
export function createPlayer({ api, now = () => Date.now(), onError = () => {} }) {
  let state = {
    status: 'loading', item: null, isPlaying: false, progressMs: 0, at: now(), disallows: {},
    changing: false, problem: null,
  }
  const listeners = new Set()
  let running = false
  let timer = null
  let burst = []            // polls still due after a command
  let failures = 0
  let generation = 0        // bumped by every command, so an answer asked for earlier is dropped
  let inFlight = null
  let hold = null           // { until, uri, isPlaying?, position? }: what the last command did
  let skippingFrom = null   // { uri, until }

  const set = (patch) => {
    state = { ...state, ...patch }
    listeners.forEach(fn => fn())
  }

  function nextDelay() {
    if (burst.length) return burst.shift()
    if (!state.isPlaying || !state.item) return POLL_IDLE_MS
    if (state.item.durationMs > 0) {
      const left = state.item.durationMs - positionAt(state, now())
      if (left + AFTER_END_MS < POLL_PLAYING_MS) return Math.max(MIN_DELAY_MS, left + AFTER_END_MS)
    }
    return POLL_PLAYING_MS
  }

  function schedule(delay) {
    clearTimeout(timer)
    if (running) timer = setTimeout(poll, delay)
  }

  function accept(data) {
    const next = parsePlayback(data, now())
    if (hold && (now() > hold.until || (next.item?.uri ?? null) !== hold.uri)) hold = null
    if (hold) {
      if (hold.isPlaying !== undefined) next.isPlaying = hold.isPlaying
      if (hold.position) next.progressMs = positionAt(state, now())
    }
    let changing = false
    if (skippingFrom) {
      changing = (next.item?.uri ?? null) === skippingFrom.uri && now() < skippingFrom.until
      if (!changing) skippingFrom = null
    }
    set({ ...next, status: 'ready', changing, problem: null })
  }

  /** Asks Spotify now. Resolves with the state afterwards; failures show as `problem`, never as a throw. */
  function poll() {
    if (inFlight && inFlight.generation === generation) return inFlight.promise
    clearTimeout(timer)
    const asked = generation
    const promise = (async () => {
      let delay = null
      try {
        const data = await api.fetchPlayback()
        if (asked !== generation) return state
        failures = 0
        accept(data)
      } catch (err) {
        if (asked !== generation) return state
        failures++
        burst = []
        const busy = err?.status === 429
        delay = busy
          ? Math.max((err.retryAfter ?? 0) * 1000,
              err.quotaExceeded ? QUOTA_BACKOFF_MS : Math.min(BACKOFF_MAX_MS, POLL_IDLE_MS * 2 ** (failures - 1)))
          : Math.min(BACKOFF_MAX_MS, POLL_IDLE_MS * 2 ** Math.min(failures - 1, 2))
        const expired = skippingFrom && now() >= skippingFrom.until
        if (expired) skippingFrom = null
        set({ status: 'ready', problem: busy ? 'busy' : 'offline', changing: state.changing && !expired })
      } finally {
        if (inFlight?.generation === asked) inFlight = null
      }
      if (asked === generation) schedule(delay ?? nextDelay())
      return state
    })()
    inFlight = { generation: asked, promise }
    return promise
  }

  /** Shows a command's effect at once, sends it, then checks what really happened. */
  async function command(patch, held, send) {
    const before = state
    generation++
    const mine = generation
    clearTimeout(timer)
    hold = held && { until: now() + HOLD_MS, uri: state.item?.uri ?? null, ...held }
    set(patch)
    try {
      await send()
    } catch (err) {
      if (mine === generation) {
        hold = null
        skippingFrom = null
        set({
          isPlaying: before.isPlaying, progressMs: before.progressMs, at: before.at, changing: false,
        })
      }
      onError(err)
    }
    if (mine === generation) {
      burst = [...AFTER_COMMAND_MS.slice(1)]
      schedule(AFTER_COMMAND_MS[0])
    }
  }

  const here = () => ({ progressMs: positionAt(state, now()), at: now() })

  function skip(send) {
    skippingFrom = { uri: state.item?.uri ?? null, until: now() + HOLD_MS }
    return command({ changing: true }, null, send)
  }

  const seek = (positionMs) =>
    command({ progressMs: positionMs, at: now() }, { position: true }, () => api.seekActive(positionMs))

  async function resume() {
    try {
      await api.resumePlayback()
    } catch (err) {
      if (!err?.noActiveDevice) throw err
      // Nothing active. With a single device there's no doubt where to play; otherwise the user chooses in Spotify.
      const devices = (await api.fetchDevices()).filter(d => d.id && !d.is_restricted)
      if (devices.length !== 1) throw err
      await api.resumePlayback(devices[0].id)
    }
  }

  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    start() {
      if (running) return
      running = true
      poll()
    },
    stop() {
      running = false
      clearTimeout(timer)
    },
    check: poll,
    togglePlay() {
      return state.isPlaying
        ? command({ ...here(), isPlaying: false }, { isPlaying: false }, () => api.pauseActive())
        : command({ ...here(), isPlaying: !!state.item }, state.item && { isPlaying: true }, resume)
    },
    next: () => skip(() => api.skipToNext()),
    /** Like Spotify's own button: restarts the track unless it has only just begun. */
    previous() {
      return positionAt(state, now()) > RESTART_AFTER_MS ? seek(0) : skip(() => api.skipToPrevious())
    },
    back: () => seek(backTarget(positionAt(state, now()))),
    forward() {
      const target = forwardTarget(positionAt(state, now()), state.item?.durationMs ?? 0)
      return target === null ? skip(() => api.skipToNext()) : seek(target)
    },
  }
}
