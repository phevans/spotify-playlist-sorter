# CLAUDE.md

Read `README.md` first; it documents setup, deployment, tags and keys.

- **Pushing to `main` deploys to production** (Netlify, sps.djgibbon.co.uk). Only commit and push when asked.
- **Login page / `index.html` changes:** follow "Avoiding phishing flags" in `README.md`. This means no
  Spotify logo, green or branded buttons, keeping the "not affiliated" line and the sign-in explanation,
  never adding credential fields, and keeping `index.html` in sync with `LoginPage.jsx`. Breaking these
  rules once got the site flagged as phishing by Chrome.
- Never commit `.DS_Store`, `.env` or other secrets.
