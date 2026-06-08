# How `data/dictionary.json` was built

The app ships a single pre-built data file, `data/dictionary.json`. It is a
static asset — generated once, committed to the repo, and cached by the service
worker. This document records where it came from and how it was produced, so it
can be regenerated if the source ever updates.

## Source

[Wordset Dictionary](https://github.com/wordset/wordset-dictionary) — a
community-maintained, openly-licensed English dictionary derived from
[Princeton WordNet](https://wordnet.princeton.edu/). Wordset is released under a
Creative Commons Attribution-ShareAlike license; see that repository for details.

The full dataset is distributed both as per-letter files
(`data/<a..z>.json` plus `data/misc.json`) and as one merged
`allwords_wordset.json`. A merged copy was used here.

A source entry looks like this:

```json
{
  "word": "a cappella",
  "wordset_id": "5feb6f679a",
  "meanings": [
    {
      "id": "492099d426",
      "def": "without musical accompaniment",
      "example": "they performed a cappella",
      "speech_part": "adverb",
      "synonyms": ["..."]
    }
  ]
}
```

## Normalization

Each entry was reduced to the minimum the app needs, keeping **only** definitions,
part of speech, and the stable Wordset ids:

- **Kept:** the word, its `wordset_id`, and for each meaning the `def`, the
  `speech_part` (as `pos`), and the meaning `id`.
- **Dropped:** `example`, `synonyms`, `labels`, `editors`, `contributors`, and
  any `-example` fields.
- **Cleaned:** definitions deduped case-insensitively within a word; entries with
  no usable definition skipped; results sorted alphabetically by word.

The output is a single minified JSON **array** of entries in this shape:

```json
{
  "w": "a cappella",
  "id": "5feb6f679a",
  "m": [
    { "def": "without musical accompaniment", "pos": "adverb", "id": "492099d426" },
    { "def": "sung without instrumental accompaniment", "pos": "adjective", "id": "0bf8d49e2e" }
  ]
}
```

Short keys (`w`, `m`) keep the payload smaller; the part-of-speech strings repeat
heavily and compress well under gzip.

## Result

| Metric                | Value                         |
| --------------------- | ----------------------------- |
| Entries               | ~108,000                      |
| Definitions           | ~163,000 (avg ~1.5 per word)  |
| Multi-sense words     | ~22% (max: `cut`, 70 senses)  |
| File size             | ~19 MB raw / ~6 MB gzipped    |

GitHub Pages serves the file gzipped, and the service worker caches it after the
first load, so the size only matters on the initial visit.

## Regenerating

The transformation above is mechanical: fetch the Wordset data, map each entry to
the `{ w, id, m: [{ def, pos, id }] }` shape (dropping the fields listed above),
dedupe definitions, sort by word, and write minified JSON to
`data/dictionary.json`. Any small script (Node, Python, etc.) that performs those
steps will reproduce the file.
