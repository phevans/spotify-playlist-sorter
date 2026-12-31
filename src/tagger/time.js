/** "0:05", "1:13", "1:02:03". */
export function clock(ms) {
  const total = Math.floor(Math.max(0, ms) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** Elapsed and time left. Both in whole seconds, so together they always make the duration. */
export function times(positionMs, durationMs) {
  if (!(durationMs > 0)) return { elapsed: clock(positionMs), left: '–:––' }
  const left = Math.max(0, Math.floor(durationMs / 1000) - Math.floor(positionMs / 1000))
  return { elapsed: clock(positionMs), left: `−${clock(left * 1000)}` }
}
