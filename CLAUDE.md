# CLAUDE.md

Read `README.md` first; it documents setup, deployment, tags and keys.

- **Pushing to `main` deploys to production** (Netlify, sps.djgibbon.co.uk). Only commit and push when asked.
- **Login page / `index.html` changes:** follow "Avoiding phishing flags" in `README.md`. This means no
  Spotify logo, green or branded buttons, keeping the "not affiliated" line and the sign-in explanation,
  never adding credential fields, and keeping `index.html` in sync with `LoginPage.jsx`. Breaking these
  rules once got the site flagged as phishing by Chrome.
- `src/tagger/` and `tagger.html` are TrackTagger, a separate page at `/tagger` that shares `api.js`, `auth.js`, `tags.js`
  and `useTags.js` with the sorter. The phishing rules apply to its sign-in page too. Run `npm test` after changing any of these.
- Never commit `.DS_Store`, `.env` or other secrets.
