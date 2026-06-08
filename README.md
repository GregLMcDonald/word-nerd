# Word Nerd

A static, **offline-capable dictionary PWA** with Anki-style spaced-repetition
flashcards. Plain HTML, CSS, and vanilla JavaScript — no frameworks, no runtime
dependencies, no bundler. Built to be hosted on **GitHub Pages as a project page**
(`https://<user>.github.io/<repo>/`): every path is relative and the service
worker registers with a relative scope.

## Features

- **Dictionary search** over ~108k words, held in memory. Matching is tiered and
  ranked — exact → prefix → substring → a light, dependency-free fuzzy fallback
  (bounded edit distance) for typos when the higher tiers are sparse. Results are
  debounced and capped at 50.
- **Definitions** with part-of-speech labels, shown as a numbered list. The best
  match is shown immediately; other matches are selectable below.
- **Flashcards + spaced repetition (SM-2).** One card per word; the back reveals
  all of that word's definitions. Review shows the word, you recall, reveal the
  answer, then rate **Again / Hard / Good / Easy**. Keyboard: **Space** reveals,
  **1–4** rate. A badge shows how many cards are due.
- **Light & dark themes**, defaulting to your OS preference and persisting your
  explicit choice.
- **Accessible by design:** semantic landmarks, real buttons/labels, full keyboard
  operability, visible focus, WCAG 2.1 AA contrast in both themes, `aria-live`
  announcements, and `prefers-reduced-motion` support.
- **Works fully offline** after the first visit — the service worker caches the
  app shell and the dictionary.

All data stays local: theme and flashcards live in `localStorage`; the dictionary
is a static asset cached by the service worker (never stored in `localStorage`).

## Run locally

The app must be served over HTTP (service workers don't run from `file://`). From
the project root:

```bash
npx serve
# or: python3 -m http.server 8000
```

Open the printed URL. To check offline support: load once, then in DevTools go
**Application → Service Workers**, tick **Offline**, and reload — search and
review keep working.

## Deploy to GitHub Pages

This is a **project page**, so the app lives at `https://<user>.github.io/<repo>/`.
All paths are already relative, so no configuration is needed:

1. Push the repository (including `data/dictionary.json`) to GitHub.
2. In **Settings → Pages**, set the source to your branch (`main` or `gh-pages`),
   root folder.
3. Visit `https://<user>.github.io/<repo>/`.

When you change any precached asset, bump `CACHE_VERSION` in `sw.js` so clients
fetch the new files.

## Project layout

```
index.html              App shell (semantic landmarks, three views)
styles.css              Themes, typography, accessibility
app.js                  Search, definitions, flashcards, SM-2 review, theming, SW registration
sw.js                   Service worker (cache-first, versioned)
manifest.webmanifest    PWA manifest (relative start_url/scope)
icons/                  App / favicon / install icons
data/dictionary.json    Pre-built dictionary (static asset, cached by the SW)
docs/data.md            How the dictionary was sourced and built
```

## Attribution

Definitions come from the
[Wordset Dictionary](https://github.com/wordset/wordset-dictionary), derived from
[Princeton WordNet](https://wordnet.princeton.edu/). See [docs/data.md](docs/data.md)
for provenance and how `data/dictionary.json` was produced. This attribution is
also shown in the app footer.
