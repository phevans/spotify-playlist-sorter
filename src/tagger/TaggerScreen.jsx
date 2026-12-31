import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as api from '../api.js'
import { getStoredAuth } from '../auth.js'
import { textColourOn } from '../tags.js'
import { useTags } from '../useTags.js'
import ControlBar from './ControlBar.jsx'
import { createLiked } from './liked.js'
import { createPlayer } from './player.js'
import { signIn } from './TaggerApp.jsx'

const LIKED_COLOUR = '#CC3D3D'
const FRESH_MS = 500 // a track confirmed this recently needn't be checked again after a tap
const TOAST_MS = 4_000
const UNDO_TOAST_MS = 8_000

function playerErrorText(err) {
  if (err instanceof TypeError) return 'Couldn’t reach Spotify.'
  if (err?.noActiveDevice) return 'Spotify isn’t active on any device. Open it and press play.'
  if (err?.status === 403) return 'Spotify didn’t allow that. Playback control needs Premium.'
  if (err?.status === 429) return 'Spotify is busy. Try again shortly.'
  return 'Spotify returned an error.'
}

export default function TaggerScreen({ onSignOut, onSignedOut }) {
  const [toast, setToast] = useState(null)
  const show = useCallback((text, undo = null) => setToast({ id: Math.random(), text, undo }), [])

  const [player] = useState(() => createPlayer({ api, onError: err => show(playerErrorText(err)) }))
  const [liked] = useState(() => createLiked({
    api,
    onError: err => show(err?.status === 403
      ? 'TrackTagger isn’t allowed to change your Liked Songs. Tap Liked to allow it.'
      : `Couldn’t update Liked Songs. ${err instanceof TypeError ? 'Couldn’t reach Spotify.' : 'Try again shortly.'}`),
  }))
  const now = useSyncExternalStore(player.subscribe, player.getState)
  useSyncExternalStore(liked.subscribe, liked.getVersion)
  const tags = useTags()

  const uri = now.item?.taggable ? now.item.uri : null
  const enabled = !!uri && !now.changing

  // Ask only while on screen, and straight away on coming back
  useEffect(() => {
    const follow = () => {
      if (document.visibilityState === 'visible') player.start()
      else player.stop()
    }
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      player.stop()
    }
  }, [player])

  useEffect(() => {
    if (!uri) return
    liked.check(uri)
    const onReturn = () => { if (document.visibilityState === 'visible') liked.check(uri) }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [liked, uri])

  // A refused token refresh clears the sign-in; show the sign-in page rather than endless errors
  useEffect(() => {
    if ((now.problem || tags.playlistsError) && !getStoredAuth()) onSignedOut()
  }, [now.problem, tags.playlistsError, onSignedOut])

  useWakeLock()

  const { message, dismissMessage } = tags
  useEffect(() => {
    if (!message) return
    show(message.text)
    dismissMessage(message.id)
  }, [message, dismissMessage, show])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.undo ? UNDO_TOAST_MS : TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  /**
   * Changes the track on screen. The song may have moved on without us knowing yet (a skip from headphones),
   * so check, and if it has, say which song was changed and offer to undo it.
   */
  const change = (what, apply, undo) => {
    const { item, at } = player.getState()
    apply(item.uri)
    if (Date.now() - at < FRESH_MS) return
    player.check().then(after => {
      if (after.problem || !after.item || after.item.uri === item.uri) return
      show(`The song had just changed. ${what} “${item.title}”.`, () => undo(item.uri))
    })
  }

  const toggleTag = (tag) => {
    const on = !tags.has(tag.id, uri)
    change(on ? `“${tag.name}” was added to` : `“${tag.name}” was removed from`,
      u => tags.setTagged(tag.id, [u], on), u => tags.setTagged(tag.id, [u], !on))
  }

  const toggleLiked = () => {
    if (!liked.isAllowed()) { signIn(); return }
    const on = !liked.has(uri)
    change(on ? 'You liked' : 'You unliked', u => liked.set(u, on), u => liked.set(u, !on))
  }

  const rating = uri ? tags.ratingFor(uri) : null
  const rate = (n) => {
    const target = rating === n ? null : n
    change(target ? `${n} star${n === 1 ? '' : 's'} went to` : 'The rating was cleared from',
      u => tags.setRating([u], target), u => tags.setRating([u], rating))
  }

  const [dialog, setDialog] = useState(null) // 'new' | 'menu' | null
  const close = useCallback(() => setDialog(null), [])
  const [newTile, newTileVisible] = useOnScreen()

  return (
    <div className="screen">
      <header className="top">
        <button onClick={() => setDialog('menu')} aria-label="Menu"><MenuIcon /></button>
        <span className="sync" role="status">
          {tags.progress ? `Loading tags… ${tags.progress.done}/${tags.progress.total}`
            : tags.playlistsLoading ? 'Loading tags…' : ''}
        </span>
        {newTileVisible
          ? <span className="spacer" />
          : <button onClick={() => setDialog('new')} aria-label="New tag" className="plus">＋</button>}
      </header>

      <main className="grid-area">
        <div className="grid" style={{ '--rows': Math.ceil((tags.tags.length + 2) / 2) }}>
          <Tile
            name="Liked" colour={LIKED_COLOUR} lit={!!uri && liked.has(uri)} disabled={!enabled}
            symbol={uri && liked.has(uri) ? '♥\uFE0E' : '♡\uFE0E'} onClick={toggleLiked}
          />
          {tags.tags.map(tag => (
            <Tile
              key={tag.id} name={tag.name} colour={tag.colour} loading={!tags.isLoaded(tag.id)}
              lit={!!uri && tags.has(tag.id, uri)} disabled={!enabled} onClick={() => toggleTag(tag)}
              duplicate={tag.hasDuplicate}
            />
          ))}
          <button className="tile new" ref={newTile} onClick={() => setDialog('new')}>＋ New</button>
        </div>
        {tags.playlistsError && !tags.syncing && (
          <p className="notice">Couldn’t load your tags. <button onClick={tags.refresh}>Try again</button></p>
        )}
      </main>

      <Stars
        value={tags.creatingRating ?? rating ?? 0} current={rating} onRate={rate}
        disabled={!enabled || !tags.ratingsLoaded || tags.creatingRating !== null || tags.playlistsLoading}
      />
      <ControlBar player={player} now={now} />

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => { toast.undo(); setToast(null) }}>Undo</button>}
        </div>
      )}
      {dialog === 'new' && <NewTag tags={tags} item={enabled ? now.item : null} onClose={close} />}
      {dialog === 'menu' && <Menu tags={tags} onClose={close} onSignOut={onSignOut} />}
    </div>
  )
}

function Tile({ name, colour, lit, loading, disabled, symbol, duplicate, onClick }) {
  const style = useMemo(() => ({ '--tag': colour, '--tag-text': textColourOn(colour) }), [colour])
  return (
    <button
      className={`tile ${loading ? 'loading' : lit ? 'lit' : ''}`} style={style}
      disabled={disabled || loading} aria-pressed={lit} onClick={onClick}
    >
      {symbol ? <span aria-hidden="true">{symbol}</span> : lit && <span aria-hidden="true">✓</span>}
      <span className="name">{name}</span>
      {loading && <span className="spinner" aria-label="loading" />}
      {duplicate && (
        <span className="duplicate" role="img" aria-label="More than one playlist has this tag’s name">⚠︎</span>
      )}
    </button>
  )
}

function Stars({ value, current, onRate, disabled }) {
  return (
    <div className="stars" role="group" aria-label="Rating">
      {[1, 2, 3, 4, 5].map(n => (
        <button
          key={n} disabled={disabled} className={n <= value ? 'on' : ''} onClick={() => onRate(n)}
          aria-pressed={current === n} aria-label={`${n} star${n === 1 ? '' : 's'}`}
        >★</button>
      ))}
    </div>
  )
}

/** A native modal dialog: keeps focus inside and closes on Escape or a tap outside. */
function Dialog({ label, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.showModal() }, [])
  return (
    <dialog
      ref={ref} aria-label={label} onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="dialog">{children}</div>
    </dialog>
  )
}

function NewTag({ tags, item, onClose }) {
  const [name, setName] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    const result = await tags.createTag(name)
    setBusy(false)
    if (result.error) { setError(result.error); return }
    if (item) tags.setTagged(result.tag.id, [item.uri], true)
    onClose()
  }

  // The song named here is the one that gets the tag, even if another starts while typing
  const [target] = useState(item)
  item = target

  return (
    <Dialog label="New tag" onClose={onClose}>
      <form onSubmit={submit}>
        <h2>New tag</h2>
        <input
          autoFocus value={name} onChange={e => { setName(e.target.value); setError(null) }}
          placeholder="Tag name" aria-label="Tag name" maxLength={96} disabled={busy} autoComplete="off" enterKeyHint="done"
        />
        {error ? <p className="error" role="alert">{error}</p>
          : <p className="small">{item ? `It will be added to “${item.title}”.` : 'Nothing is playing, so it starts empty.'}</p>}
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </Dialog>
  )
}

function Menu({ tags, onClose, onSignOut }) {
  return (
    <Dialog label="Menu" onClose={onClose}>
      <h2>TrackTagger</h2>
      <div className="menu">
        <button onClick={() => { tags.refresh(); onClose() }} disabled={tags.syncing}>Refresh tags</button>
        <a href="/">Open Playlist Sorter</a>
        <button onClick={onSignOut}>Sign out</button>
        <button onClick={onClose}>Close</button>
      </div>
      <p className="small">
        On an iPhone, open this page in Safari and choose Share, then Add to Home Screen, to use it like an app.
      </p>
    </Dialog>
  )
}

/** Keeps the screen on while the app is in front. The lock is lost on leaving, so take it again on return. */
function useWakeLock() {
  useEffect(() => {
    if (!navigator.wakeLock) return
    let lock = null
    let done = false
    const take = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return
      try {
        const got = await navigator.wakeLock.request('screen')
        if (done) got.release()
        else lock = got
      } catch { /* refused, e.g. in Low Power Mode */ }
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', take)
      lock?.release()
    }
  }, [])
}

function useOnScreen() {
  const ref = useRef(null)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, visible]
}

const MenuIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
)
