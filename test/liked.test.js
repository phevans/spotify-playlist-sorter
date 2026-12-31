import { expect, it, vi } from 'vitest'
import { createLiked } from '../src/tagger/liked.js'

const U = 'spotify:track:1'

it('shows a tap at once and sends only the last wanted state', async () => {
  let release
  const api = { isLiked: async () => false, setLiked: vi.fn(() => new Promise(r => { release = r })) }
  const liked = createLiked({ api })
  await liked.check(U)
  const done = liked.set(U, true)
  liked.set(U, false); liked.set(U, true); liked.set(U, false)
  expect(liked.has(U)).toBe(false)
  release(); await Promise.resolve(); await Promise.resolve()
  expect(api.setLiked.mock.calls).toEqual([[U, true], [U, false]])
  release(); await done
  expect(liked.has(U)).toBe(false)
})

it('reverts a failed tap and reports it', async () => {
  const onError = vi.fn()
  const liked = createLiked({ api: { isLiked: async () => false, setLiked: async () => { throw new Error('x') } }, onError })
  await liked.check(U)
  await liked.set(U, true)
  expect(liked.has(U)).toBe(false)
  expect(onError).toHaveBeenCalledOnce()
})

it('ignores an answer older than a tap', async () => {
  let answer
  const liked = createLiked({ api: { isLiked: () => new Promise(r => { answer = r }), setLiked: async () => null } })
  const check = liked.check(U)
  await liked.set(U, true)
  answer(false); await check
  expect(liked.has(U)).toBe(true)
})

it('notices when the sign-in does not cover Liked Songs', async () => {
  const liked = createLiked({ api: { isLiked: async () => { throw Object.assign(new Error('x'), { status: 403 }) } } })
  await liked.check(U)
  expect(liked.isAllowed()).toBe(false)
})
