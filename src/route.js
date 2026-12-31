// The selected playlist lives in the URL as /playlist/<id>, so it survives a refresh and
// Back/Forward step through playlists. Netlify's `/*` rewrite and Vite's SPA fallback both
// serve index.html for these paths.

const PLAYLIST_RE = /^\/playlist\/([A-Za-z0-9]+)\/?$/
const RETURN_KEY = 'return_to'

/** TrackTagger's page: a separate HTML file (tagger.html), so going there is a real navigation. */
export const TAGGER_PATH = '/tagger'
const isTagger = (path) => path === TAGGER_PATH || path === `${TAGGER_PATH}/`
const canReturnTo = (path) => PLAYLIST_RE.test(path) || isTagger(path)

export function playlistIdFromPath(pathname = window.location.pathname) {
  return pathname.match(PLAYLIST_RE)?.[1] ?? null
}

export const playlistPath = (id) => (id ? `/playlist/${id}` : '/')

/** Before leaving for Spotify's login: remember where to come back to. */
export function rememberReturnPath() {
  const path = window.location.pathname
  if (canReturnTo(path)) localStorage.setItem(RETURN_KEY, path)
  else localStorage.removeItem(RETURN_KEY)
}

/** After login: the path to return to (a playlist or TrackTagger, never anything else), or '/'. */
export function takeReturnPath() {
  const path = localStorage.getItem(RETURN_KEY)
  localStorage.removeItem(RETURN_KEY)
  return path && canReturnTo(path) ? path : '/'
}
