import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addPlaylistItems, fetchCurrentUser, fetchPlayback, pauseActive, updatePlaylistDetails } from '../src/api.js'
import { getStoredAuth } from '../src/auth.js'

const reply = (status, body = '', headers = {}) => new Response(status === 204 ? null : body, { status, headers })
const signIn = () => localStorage.setItem('spotify_auth', JSON.stringify({
  access_token: 'old', refresh_token: 'r', expires_at: Date.now() + 3_600_000,
}))

beforeEach(() => {
  const store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k),
  })
  vi.useFakeTimers()
  signIn()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const respond = (...replies) => {
  const fetch = vi.fn(async () => replies.shift())
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('waits out a short 429 and tries again', async () => {
  const fetch = respond(reply(429, '', { 'Retry-After': '2' }), reply(200, '{"id":"me"}'))
  const result = fetchCurrentUser()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(await result).toEqual({ id: 'me' })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('gives up on a long 429 or a used-up quota', async () => {
  respond(reply(429, '', { 'Retry-After': '600' }))
  await expect(fetchCurrentUser()).rejects.toMatchObject({ status: 429, retryAfter: 600 })
  respond(reply(429, '{"reason":"QUOTA_EXCEEDED"}'))
  await expect(fetchCurrentUser()).rejects.toMatchObject({ quotaExceeded: true })
})

it('repeats a PUT after a 5xx, but never an add', async () => {
  let fetch = respond(reply(502), reply(200))
  const put = updatePlaylistDetails('p', {})
  await vi.advanceTimersByTimeAsync(1_000)
  await put
  expect(fetch).toHaveBeenCalledTimes(2)
  fetch = respond(reply(502))
  await expect(addPlaylistItems('p', ['u'])).rejects.toMatchObject({ status: 502 })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('refreshes a rejected token once', async () => {
  const fetch = respond(reply(401), reply(200, '{"access_token":"new","expires_in":3600}'), reply(200, '{"id":"me"}'))
  expect(await fetchCurrentUser()).toEqual({ id: 'me' })
  expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer new')
  expect(getStoredAuth().refresh_token).toBe('r')
})

it('signs out only when Spotify refuses the refresh', async () => {
  respond(reply(401), reply(503))
  await expect(fetchCurrentUser()).rejects.toThrow()
  expect(getStoredAuth()).not.toBe(null)
  respond(reply(401), reply(400, '{"error":"invalid_grant"}'))
  await expect(fetchCurrentUser()).rejects.toThrow()
  expect(getStoredAuth()).toBe(null)
})

it('copes with empty and non-JSON answers', async () => {
  respond(reply(204))
  expect(await fetchPlayback()).toBe(null)
  respond(reply(200, 'not json'))
  expect(await pauseActive()).toBe(null)
})
