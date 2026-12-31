import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backTarget, createPlayer, forwardTarget, parsePlayback, positionAt } from '../src/tagger/player.js'
import { times } from '../src/tagger/time.js'

const track = (n, over = {}) => ({
  currently_playing_type: 'track', is_playing: true, progress_ms: 10_000,
  item: { type: 'track', uri: `spotify:track:${n}`, name: `Song ${n}`, duration_ms: 200_000, artists: [{ name: 'A' }, { name: 'B' }] },
  ...over,
})
const flush = () => vi.advanceTimersByTimeAsync(0)

let api, player, onError
beforeEach(() => {
  vi.useFakeTimers()
  onError = vi.fn()
  api = {
    playing: track(1),
    fetchPlayback: vi.fn(async () => api.playing),
    fetchDevices: vi.fn(async () => []),
    resumePlayback: vi.fn(async () => null),
    pauseActive: vi.fn(async () => null),
    seekActive: vi.fn(async () => null),
    skipToNext: vi.fn(async () => null),
    skipToPrevious: vi.fn(async () => null),
  }
  player = createPlayer({ api, onError })
})
afterEach(() => { player.stop(); vi.useRealTimers() })
const uri = () => player.getState().item?.uri

describe('seeking and times', () => {
  it('clamps back and skips when forward reaches the end', () => {
    expect(backTarget(4_000)).toBe(0)
    expect(forwardTarget(100_000, 200_000)).toBe(120_000)
    expect(forwardTarget(179_000, 200_000)).toBe(null)
    expect(forwardTarget(179_000, 0)).toBe(199_000)
  })
  it('shows whole seconds that add up', () => {
    expect(times(73_900, 245_000)).toEqual({ elapsed: '1:13', left: '−2:52' })
    expect(times(5_000, 0)).toEqual({ elapsed: '0:05', left: '–:––' })
  })
})

describe('parsePlayback', () => {
  it('reads tracks, episodes, ads, local files and nothing', () => {
    expect(parsePlayback(track(1), 0).item).toMatchObject({ by: 'A, B', taggable: true })
    const episode = { currently_playing_type: 'episode', item: { type: 'episode', uri: 'spotify:episode:1', name: 'E', show: { name: 'S' } } }
    expect(parsePlayback(episode, 0).item).toMatchObject({ by: 'S', taggable: true })
    expect(parsePlayback({ currently_playing_type: 'ad', item: null }, 0).item).toMatchObject({ kind: 'ad', taggable: false })
    const local = track(1); local.item.uri = 'spotify:local:a:b:c:1'
    expect(parsePlayback(local, 0).item.taggable).toBe(false)
    expect(parsePlayback(null, 0).item).toBe(null)
  })
})

describe('polling', () => {
  it('asks every 3 seconds while playing, and not at all once stopped', async () => {
    player.start(); await flush()
    expect(uri()).toBe('spotify:track:1')
    api.playing = track(2)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(uri()).toBe('spotify:track:2')
    player.stop()
    const calls = api.fetchPlayback.mock.calls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(api.fetchPlayback).toHaveBeenCalledTimes(calls)
  })
  it('asks right after the song should have ended', async () => {
    api.playing = track(1, { progress_ms: 198_500 })
    player.start(); await flush()
    api.playing = track(2)
    await vi.advanceTimersByTimeAsync(1_850)
    expect(uri()).toBe('spotify:track:2')
  })
  it('backs off when Spotify is busy, keeps the track, then recovers', async () => {
    player.start(); await flush()
    api.fetchPlayback.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 429, retryAfter: 20 }))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(player.getState()).toMatchObject({ problem: 'busy', item: { uri: 'spotify:track:1' } })
    const calls = api.fetchPlayback.mock.calls.length
    await vi.advanceTimersByTimeAsync(19_000)
    expect(api.fetchPlayback).toHaveBeenCalledTimes(calls)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(player.getState().problem).toBe(null)
  })
})

describe('commands', () => {
  it('pauses at once and ignores an older answer', async () => {
    player.start(); await flush()
    player.togglePlay()
    expect(player.getState().isPlaying).toBe(false)
    await vi.advanceTimersByTimeAsync(300) // Spotify still says playing
    expect(player.getState().isPlaying).toBe(false)
    api.playing = track(1, { is_playing: false })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(player.getState().isPlaying).toBe(false)
  })
  it('drops an answer that was asked for before a command', async () => {
    player.start(); await flush()
    let answer
    api.fetchPlayback.mockImplementationOnce(() => new Promise(r => { answer = r }))
    player.check()
    player.togglePlay()
    answer(track(9))
    await flush()
    expect(uri()).toBe('spotify:track:1')
  })
  it('reverts and reports a failed pause', async () => {
    player.start(); await flush()
    api.pauseActive.mockRejectedValue(new Error('no'))
    await player.togglePlay()
    expect(player.getState().isPlaying).toBe(true)
    expect(onError).toHaveBeenCalledOnce()
  })
  it('marks the track as changing until the next one is known', async () => {
    player.start(); await flush()
    player.next()
    expect(player.getState().changing).toBe(true)
    await vi.advanceTimersByTimeAsync(300)
    expect(player.getState().changing).toBe(true)
    api.playing = track(2)
    await vi.advanceTimersByTimeAsync(900)
    expect(player.getState()).toMatchObject({ changing: false, item: { uri: 'spotify:track:2' } })
  })
  it('stops waiting if the track never changes', async () => {
    player.start(); await flush()
    player.next()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(player.getState().changing).toBe(false)
  })
  it('adds up repeated seeks and keeps them over an older answer', async () => {
    player.start(); await flush()
    player.forward(); player.forward()
    expect(api.seekActive).toHaveBeenLastCalledWith(50_000)
    await vi.advanceTimersByTimeAsync(300)
    expect(positionAt(player.getState(), Date.now())).toBe(50_300)
  })
  it('previous restarts, or goes back when only just begun', async () => {
    player.start(); await flush()
    await player.previous()
    expect(api.seekActive).toHaveBeenCalledWith(0)
    player.previous()
    expect(api.skipToPrevious).toHaveBeenCalledOnce()
  })
  it('wakes the only device, but never guesses between several', async () => {
    api.playing = null
    player.start(); await flush()
    const asleep = Object.assign(new Error('x'), { status: 404, noActiveDevice: true })
    api.resumePlayback.mockRejectedValueOnce(asleep)
    api.fetchDevices.mockResolvedValueOnce([{ id: 'phone' }])
    await player.togglePlay()
    expect(api.resumePlayback).toHaveBeenLastCalledWith('phone')
    api.resumePlayback.mockRejectedValueOnce(asleep)
    api.fetchDevices.mockResolvedValueOnce([{ id: 'phone' }, { id: 'speaker' }])
    await player.togglePlay()
    expect(onError).toHaveBeenCalledWith(asleep)
  })
})
