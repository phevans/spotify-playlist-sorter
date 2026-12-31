import { useCallback, useState } from 'react'
import { clearAuth, getStoredAuth, LIBRARY_SCOPES, startLogin } from '../auth.js'
import TaggerScreen from './TaggerScreen.jsx'

export const signIn = () => startLogin(LIBRARY_SCOPES)

export default function TaggerApp() {
  const [authed, setAuthed] = useState(() => !!getStoredAuth())

  const signOut = useCallback(() => {
    clearAuth()
    setAuthed(false)
  }, [])

  return authed ? <TaggerScreen onSignOut={signOut} onSignedOut={signOut} /> : <SignIn />
}

/** Follow "Avoiding phishing flags" in README.md, and keep this in step with the shell in tagger.html. */
function SignIn() {
  return (
    <main className="signin">
      <img src="/icons/tagger-192.png" width="72" height="72" alt="" />
      <h1>TrackTagger</h1>
      <p>Tag the song you’re playing. Each tag is one of your own Spotify playlists.</p>
      <button onClick={signIn}>Continue to Spotify to sign in</button>
      <p className="small">
        You sign in on <strong>accounts.spotify.com</strong>, Spotify’s own site. This app never sees your
        password: Spotify only gives it permission to read and change your playlists and Liked Songs, and to
        control playback. You can revoke that at any time in your Spotify account settings.
      </p>
      <p className="small">An independent tool, not affiliated with or endorsed by Spotify.</p>
    </main>
  )
}
