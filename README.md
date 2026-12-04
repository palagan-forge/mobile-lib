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

## Deploy with EAS

The easiest way to deploy your app is with [Expo Application Services (EAS)](https://expo.dev/eas). `eas.json` defines a `preview` profile that produces an installable APK for testing and a `production` profile with automatic version bumps.

- [EAS Build](https://docs.expo.dev/build/introduction/)
- [EAS Updates](https://docs.expo.dev/eas-update/introduction/)
- [EAS Submit](https://docs.expo.dev/submit/introduction/)

---

If you enjoy using React Native Reusables, please consider giving it a ⭐ on [GitHub](https://github.com/founded-labs/react-native-reusables). Your support means a lot!
