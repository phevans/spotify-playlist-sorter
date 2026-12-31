import { useEffect, useState } from 'react'
import { positionAt } from './player.js'
import { times } from './time.js'

const BADGES = { ad: 'Ad', local: 'Local file', episode: 'Episode' }

export default function ControlBar({ player, now }) {
  const { item, isPlaying, disallows, problem, status } = now
  const noSeek = !item || !(item.durationMs > 0) || !!disallows.seeking
  const line = item ? [item.title, item.by].filter(Boolean).join(' · ')
    : status === 'loading' ? 'Checking Spotify…'
      : problem === 'offline' ? 'Can’t reach Spotify' : problem === 'busy' ? 'Spotify is busy' : 'Nothing playing'

  return (
    <footer className="bar">
      {status === 'ready' && !item && !problem && (
        <p className="banner">Start a song in Spotify, then come back. <a href="spotify:">Open Spotify</a></p>
      )}
      {problem && item && (
        <p className="banner" role="status">
          {problem === 'busy' ? 'Spotify is busy, so the song shown may be out of date.' : 'Can’t reach Spotify. Check your connection.'}
        </p>
      )}
      <p className={`line ${item ? '' : 'muted'} ${now.changing ? 'muted' : ''}`}>
        <span className="track">{line}</span>
        {BADGES[item?.kind] && <span className="badge">{BADGES[item.kind]}</span>}
      </p>
      <Progress now={now} />
      <div className="controls">
        <Control label="Previous" onClick={player.previous} disabled={!item || disallows.skipping_prev}>
          <path d="M6 5v14M19 5 9 12l10 7z" />
        </Control>
        <Control label="Back 10 seconds" onClick={player.back} disabled={noSeek} text="10">
          <path d="M4.5 9A8.5 8.5 0 1 1 3.5 13M4 4v5h5" className="open" />
        </Control>
        <Control
          label={isPlaying ? 'Pause' : 'Play'} onClick={player.togglePlay} big
          disabled={status === 'loading'}
        >
          {isPlaying ? <path d="M7 5h3v14H7zM14 5h3v14h-3z" /> : <path d="M7 4.5 19 12 7 19.5z" />}
        </Control>
        <Control label="Forward 20 seconds" onClick={player.forward} disabled={noSeek} text="20">
          <path d="M19.500 9A8.500 8.500 0 1 0 20.500 13M20 4v5h-5" className="open" />
        </Control>
        <Control label="Next" onClick={player.next} disabled={!item || disallows.skipping_next}>
          <path d="M18 5v14M5 5l10 7-10 7z" />
        </Control>
      </div>
    </footer>
  )
}

function Progress({ now }) {
  const [clockNow, setClockNow] = useState(() => Date.now())
  useEffect(() => {
    setClockNow(Date.now())
    if (!now.isPlaying) return
    const timer = setInterval(() => setClockNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [now])

  if (!now.item) return <div className="progress" />
  const position = positionAt(now, clockNow)
  const { elapsed, left } = times(position, now.item.durationMs)
  const fraction = now.item.durationMs > 0 ? position / now.item.durationMs : 0
  return (
    <div className="progress">
      <span>{elapsed}</span>
      <span className="rail" aria-hidden="true"><span style={{ transform: `scaleX(${fraction})` }} /></span>
      <span>{left}</span>
    </div>
  )
}

function Control({ label, onClick, disabled, big, text, children }) {
  return (
    <button aria-label={label} onClick={() => onClick()} disabled={!!disabled} className={big ? 'big' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {children}
        {text && <text x="12" y="16" textAnchor="middle">{text}</text>}
      </svg>
    </button>
  )
}
