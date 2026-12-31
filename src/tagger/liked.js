// Whether items are in Liked Songs. Taps show at once; one request per item at a time, and only the last
// wanted state is sent, as with tags.

export function createLiked({ api, onError = () => {} }) {
  const confirmed = new Map() // uri → liked, as Spotify last said
  const wanted = new Map()    // uri → the state being asked for
  const working = new Set()
  const writes = new Map()    // uri → writes so far, so an older answer can't undo one
  const listeners = new Set()
  let allowed = true          // false when the sign-in doesn't cover Liked Songs
  let version = 0

  const changed = () => { version++; listeners.forEach(fn => fn()) }
  const refused = (err) => err?.status === 403

  async function check(uri) {
    if (!allowed || working.has(uri)) return
    const seen = writes.get(uri) ?? 0
    try {
      const liked = await api.isLiked(uri)
      if (working.has(uri) || (writes.get(uri) ?? 0) !== seen) return
      confirmed.set(uri, liked)
    } catch (err) {
      if (!refused(err)) return // unknown shows unlit; saving something already saved does no harm
      allowed = false
    }
    changed()
  }

  async function set(uri, liked) {
    wanted.set(uri, liked)
    changed()
    if (working.has(uri)) return
    working.add(uri)
    try {
      while (wanted.has(uri) && wanted.get(uri) !== confirmed.get(uri)) {
        const target = wanted.get(uri)
        writes.set(uri, (writes.get(uri) ?? 0) + 1)
        try {
          await api.setLiked(uri, target)
          confirmed.set(uri, target)
        } catch (err) {
          if (refused(err)) allowed = false
          if (wanted.get(uri) === target) wanted.delete(uri)
          onError(err)
        }
      }
    } finally {
      wanted.delete(uri)
      working.delete(uri)
      changed()
    }
  }

  return {
    check,
    set,
    has: (uri) => wanted.get(uri) ?? confirmed.get(uri) ?? false,
    isAllowed: () => allowed,
    getVersion: () => version,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
