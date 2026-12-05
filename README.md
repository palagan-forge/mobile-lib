# Mobile Lib

A personal offline library and reader for PDF and EPUB, built with [React Native](https://reactnative.dev/), [Expo](https://expo.dev/) and [React Native Reusables](https://reactnativereusables.com/). Books are imported into the app's own storage and listed in SQLite; reading happens in a WebView powered by pdf.js and epub.js, with no network access and no native viewer module, so the app runs in Expo Go.

The project started from the React Native Reusables **Minimal (Uniwind)** template:

```bash
npx @react-native-reusables/cli@latest init
```

## Getting Started

To run the development server:

```bash
    npm run dev
    # or
    yarn dev
    # or
    pnpm dev
    # or
    bun dev
```

This will start the Expo Dev Server. Open the app in:

- **iOS**: press `i` to launch in the iOS simulator _(Mac only)_
- **Android**: press `a` to launch in the Android emulator
- **Web**: press `w` to run in a browser

You can also scan the QR code using the [Expo Go](https://expo.dev/go) app on your device. This project fully supports running in Expo Go for quick testing on physical devices.

## Adding components

You can add more reusable components using the CLI:

```bash
npx react-native-reusables/cli@latest add [...components]
```

> e.g. `npx react-native-reusables/cli@latest add input textarea`

If you don't specify any component names, you'll be prompted to select which components to add interactively. Use the `--all` flag to install all available components at once.

## Project Features

- ⚛️ Built with [Expo Router](https://expo.dev/router)
- 🎨 Styled with [Tailwind CSS](https://tailwindcss.com/) via [Uniwind](https://uniwind.dev/)
- 📦 UI powered by [React Native Reusables](https://github.com/founded-labs/react-native-reusables)
- 🚀 New Architecture enabled
- 🔥 Edge to Edge enabled
- 📱 Runs on iOS, Android, and Web

## Learn More

To dive deeper into the technologies used:

- [React Native Docs](https://reactnative.dev/docs/getting-started)
- [Expo Docs](https://docs.expo.dev/)
- [Uniwind Docs](https://docs.uniwind.dev/)
- [React Native Reusables](https://reactnativereusables.com)

## Reader (Tahap 2)

PDF and EPUB are rendered offline by pdf.js and epub.js inside `react-native-webview`; no native
viewer module is required, so the reader runs in Expo Go. The viewer libraries are inlined into
`lib/reader/generated/vendor.ts` at build time so the reader never needs a network.

Each book remembers its reading mode. **Paged** keeps the tap zones and the
Sebelumnya/Berikutnya bar; **scroll** renders the book as one continuous vertical strip with no
page-turn controls. The mode is picked on the book detail screen and stored per book in SQLite.
Both PDF and EPUB support both modes.

Book cards and the detail screen show a cover thumbnail. The automatic thumbnail is a render of
page one for PDF and the embedded cover (or the first image on the first page) for EPUB. If that
fails, the detail screen can pick a custom image from the gallery; **Pakai halaman 1** restores the
automatic one. Thumbnail files live in the app-owned `thumbnails/` directory and are tracked by
`thumbnail_uri` / `thumbnail_source` in SQLite.

After upgrading `pdfjs-dist`, `epubjs` or `jszip`, rebuild the inlined bundle:

```bash
bun run reader:bundle
```

Reading position, total pages, progress and per-page notes are stored in SQLite. Destinations:

- `lib/reader/` — WebView bridge, chunked book feed, palettes, generated viewer bundle
- `lib/reader/webview/` — the runtime that runs inside the WebView
- `app/reader/[id].tsx` — reader screen
- `components/reader/notes-dialog.tsx` — per-position notes

## Search, table of contents and zoom (Tahap 3)

The reader header has two more buttons once the first page is rendered:

- **Cari di buku** searches the whole book (PDF text layer, or every EPUB spine
  item) and lists up to 200 hits with their page or chapter. Picking a hit jumps
  there, and every match is marked on the page it lives on; a bar above the page
  walks through the hits in order (wrapping at both ends) until it is closed.
  After a translation, the same query is also run against the cached rows: those
  hits are listed as their own group, and picking one jumps to the section and
  outlines the paragraph it landed on (a PDF hit lands on its page).
- **Daftar isi** shows the book's outline, nested by level and with page numbers
  for PDF. Tapping an entry jumps to it, the chapter on screen is highlighted,
  and the list opens scrolled to that chapter. A book without an outline says so
  instead of showing an empty dialog.

A PDF in paged mode reports pinch and double-tap zoom; while zoomed in, a pill in
the top-right corner shows the level and resets it to fit-to-page when tapped.

EPUB outline hrefs are resolved against the navigation document's folder at open
time (`resolveTocHrefs` in the runtime), because epub.js hands them back verbatim
and a nav document in a sub-folder would otherwise produce entries no spine item
matches.

Pure position helpers live in `lib/reader/navigation.ts`; the messages the
runtime sends are typed in `lib/reader/types.ts`.

## Notes from a selection

Selecting a passage in an EPUB shows a bar over the page with **Simpan ke
catatan**. The notes dialog opens on that quote: save it as is, or add a comment
first. The note keeps the quote and the CFI range it came from, so tapping it in
the list jumps back to the passage, and every saved quote stays tinted amber in
the book (separate from search marks, which use the accent colour). Plain
position notes work as before.

A PDF page is a rendered image, so there is no text to select there — PDF notes
remain position notes. The `quote` column is nullable for that reason.

## AI translation (Tahap 4)

The reader can translate what it shows through an AI provider. **Kenari**
(kenari.id) is the only provider for now; it speaks the OpenAI Chat Completions
API, so the domain needs nothing but a base URL, a model and a key.

- The API key lives in `expo-secure-store`; it is never written to SQLite and
  never reaches the WebView. Base URL, model and `reasoning_effort` are ordinary
  settings in `app_settings`. **Settings → AI provider** saves them and offers
  *Test koneksi* (a tiny round trip that reports model and latency) and a model
  list fetched from `/models`.
- Translating the current section (EPUB) or a range of up to five pages (PDF)
  is started from the translate entry in the reader's action sheet, or
  automatically on opening a chapter when that option is on.
- The runtime extracts the blocks — a paragraph-like element with its inline
  markup flattened into numbered tags (`He <1>said</1> hi.`) — and the model must
  return the same tags, balanced and complete. A block that comes back with
  broken tags or not at all is asked for again on its own, then counted as
  failed rather than stored. A paragraph larger than one request is split at
  sentence boundaries (tags open at the cut are closed and re-opened), and the
  translated parts are joined back into that block's own row, so a whole
  chapter wrapped in a single paragraph still gets translated.
- A rate limit is not a dead end: the engine waits as long as `Retry-After`
  asks (up to 30 s) and gives a 429 more attempts than an ordinary failure.
  Whatever still fails stays on hand, and the panel offers **Coba lagi yang
  gagal** — it re-runs only those blocks instead of the whole section.
- An EPUB is shown as the original, as the translation in place of it, or
  bilingual with the translation under each paragraph (kept inside table cells
  and list items rather than replacing them). A PDF page is a picture, so its
  translation is listed in the panel instead.
- Every translated block is cached in `translations`, keyed by book, language,
  `href` (spine href or `page:N`) and block index, together with a hash of the
  source. A block whose text changed no longer matches its cache and is
  translated again; the rest are skipped, so a job interrupted mid-book resumes
  where it stopped. Recurring proper nouns are collected in `translation_terms`
  and replayed as a glossary in later requests to keep names consistent.
- Requests carry about 1800 characters of source. A batch never spans two EPUB
  sections, while consecutive PDF pages may share one so a passage cut by a page
  break keeps its context. Inside a request a block is addressed by its position:
  a PDF page restarts its own block indexes, so those are not unique across a
  range. The engine maps the reply back by position for the same reason.
- **Terjemahkan seluruh buku** prepares every block first: the runtime walks the
  EPUB spine (or every PDF page range) and streams the sections back, and only
  then does the app-wide job start. Once prepared it no longer needs the
  WebView, so leaving the reader — even opening another book — does not stop it;
  quitting the app does, and the cache resumes on the blocks still missing. The
  job is one at a time (`lib/translate/queue.ts`).
- While reading, the next section is prefetched once the current one finishes,
  so moving on does not wait for a request.
- The glossary (`translation_terms`) is folded into every request, and can be
  read and edited under **Glosarium** in the reader's action sheet. It is kept
  per book and language; an edit changes what gets translated next, not what is
  already stored.
- Translating a selected passage sends the same glossary plus the book title and
  chapter it came from, so a name in the selection reads like the page
  translation beside it. The result is shown once and not cached.
- A book can carry its own instruction (for example “pakai bahasa sehari-hari”
  or “jangan terjemahkan istilah teknis”), typed in the translate panel and kept
  in `books.translation_prompt`. It rides along with every batch, the whole-book
  job, a prefetch and a selection translation of that book.
- Before a run the panel says what is left — paragraphs, characters and the
  number of requests — and names the model behind the cached rows, so switching
  the model (and paying for a re-translation) is a visible choice.
- The library card shows `Terjemahan ~n%` once the reader has reported the
  book's section count (`books.translation_span`) and some sections hold cached
  rows. Counts are refreshed when the library screen regains focus.

Destinations:

- `lib/ai/` — the provider contract, Kenari, secure storage, target languages
- `lib/translate/` — markup encoding, batching, prompts, oversized-block
  splitting (`split.ts`), the job engine, the app-wide queue and the reader hook
  (`use-book-translation.ts`)
- `app/settings/ai-provider.tsx`, `components/reader/translate-dialog.tsx`,
  `components/reader/glossary-dialog.tsx`
- `bun run test` covers markup, batching, reply parsing, splitting, the job
  engine (retries, rate limits, cancellation, caching, and a PDF range that
  spans pages) and the queue.

---

## Illustrations (Tahap 5)

A selected passage can be turned into a picture and placed in the book:

- **Pilih teks → Ilustrasi.** The selection is anchored to the paragraph it sits
  in (the block whose text contains it, or whose opening it shares when the
  selection spans paragraphs), then the dialog offers a style (Realistis, Cat
  air, Komik, Noir, Fantasi) and a size — **Potret (default)**, Persegi or
  Lanskap — together with the model and its price from the catalogue. An
  optional **Arahan tambahan** field is sent along with the passage, for the
  times the scene in the text is too vague on its own.
- Generation runs in `lib/image/queue.ts`, one job at a time, outside React:
  closing the dialog (or leaving the reader) does not lose a picture that may
  take minutes, and the dialog keeps the screen awake while it runs.
- The reply is written as a downscaled JPEG in `illustrations/` and a row in
  `illustrations` (book, href, block index, source hash, quote, prompt, model,
  size, style, file).
- The picture is inserted **after the paragraph** through
  `Reader.setIllustrations`. A row whose hash no longer matches its block is
  skipped, so an edited paragraph never carries a picture of the text it used to
  hold. The action sheet hides/shows a book's illustrations
  (`books.show_illustrations`) and opens the gallery, where they can be removed;
  deleting a book removes its picture files too. A PDF page is a picture the app
  does not own, so its illustrations live in the gallery only.
- Settings → **Gambar** picks the image model from `/v1/models` (only entries
  whose `endpoints` include `images`), plus the default size and style.

Generation is slow and billed per image: Kenari sends the headers at 45 s and
then a whitespace heartbeat until the JSON arrives, and a failure after that
point comes back as HTTP 200 with an `error` body — the adapter reads the whole
body and checks `error` before `data`, and its own budget is six minutes.
`bun run test` covers the prompt, the anchor lookup and the queue.

---

## Deploy with EAS

The easiest way to deploy your app is with [Expo Application Services (EAS)](https://expo.dev/eas). `eas.json` defines a `preview` profile that produces an installable APK for testing and a `production` profile with automatic version bumps.

- [EAS Build](https://docs.expo.dev/build/introduction/)
- [EAS Updates](https://docs.expo.dev/eas-update/introduction/)
- [EAS Submit](https://docs.expo.dev/submit/introduction/)

---

If you enjoy using React Native Reusables, please consider giving it a ⭐ on [GitHub](https://github.com/founded-labs/react-native-reusables). Your support means a lot!
