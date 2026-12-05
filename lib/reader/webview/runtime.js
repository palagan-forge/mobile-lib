/*
 * Reader runtime — adapted from deinf/ebook_reader (MIT License).
 * Runs inside the WebView, on top of whichever viewer library the host inlined
 * for this book (JSZip + epub.js, or pdf.js).
 *
 * React Native drives it by calling `window.Reader.*` through
 * `webViewRef.injectJavaScript(...)`, and it reports back with
 * `postMessage(JSON.stringify(msg))`. Every message has a `type`; see
 * src/reader/bridge.ts for the typed mirror of this protocol.
 *
 * EPUB and PDF are two engines behind one protocol, so nothing on the React
 * Native side has to know which format it is looking at.
 *
 * This file is inlined verbatim into the WebView HTML by
 * scripts/build-reader-bundle.js, so it must stay dependency-free ES5-ish
 * (no imports, no optional chaining) for older Android WebViews.
 */
(function () {
  'use strict';

  var chunks = [];
  var engine = null;
  var flatToc = [];
  /** 'paged' or 'scroll'; scroll opens the engines in continuous mode. */
  var readerMode = 'paged';

  var settings = {
    fontSize: 18,
    lineHeight: 1.6,
    fontFamily: '',
    justify: true,
    margin: 24,
    fg: '#1a1a1a',
    bg: '#ffffff',
    accent: '#4c6ef5',
    dark: false,
    // How a PDF page image is recoloured for the current theme. The palette
    // names live on the React Native side; the runtime only needs the tone.
    tone: 'plain',
    // Page-turn animation length in ms. 0 turns pages instantly.
    flipMs: 320,
  };

  /**
   * Whether the reader is sitting on the first or last page, from the most
   * recent location report. Used to skip a page-turn animation that would
   * animate nothing.
   */
  var bounds = { atStart: false, atEnd: false };

  function send(msg) {
    if (msg.type === 'relocated') {
      bounds.atStart = !!msg.atStart;
      bounds.atEnd = !!msg.atEnd;
    }
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(msg));
    } catch (e) {
      /* the bridge is gone (view unmounted) — nothing useful to do */
    }
  }

  function fail(stage, error) {
    send({
      type: 'error',
      stage: stage,
      message: (error && (error.message || error.toString())) || 'Unknown error',
    });
  }

  function viewerEl() {
    return document.getElementById('viewer');
  }

  /**
   * Push the theme's highlight colour into the CSS variables both engines mark
   * matches with. `multiply` keeps dark text legible under a tint on paper, but
   * on a dark page it only darkens — there a plain tint is what stays visible.
   * Saved notes get their own amber so they read as the reader's marks rather
   * than as hits of a search.
   */
  function applyHitStyle(s) {
    var root = document.documentElement.style;
    root.setProperty('--hit-fill', s.accent);
    root.setProperty('--hit-opacity', s.dark ? '0.42' : '0.32');
    root.setProperty('--hit-blend', s.dark ? 'normal' : 'multiply');
    root.setProperty('--note-fill', s.dark ? '#fbbf24' : '#f59e0b');
    root.setProperty('--note-opacity', s.dark ? '0.36' : '0.28');
    root.setProperty('--note-blend', s.dark ? 'normal' : 'multiply');
  }

  /* ------------------------------------------------------------- utilities */

  /** Decode base64 to bytes in slices, so a large book doesn't block for long. */
  function base64ToBytes(b64) {
    var binary = atob(b64);
    var len = binary.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function flattenToc(items, depth, out) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      out.push({ id: it.id, label: (it.label || '').trim(), href: it.href, depth: depth });
      if (it.subitems && it.subitems.length) flattenToc(it.subitems, depth + 1, out);
    }
    return out;
  }

  /* ----------------------------------------------------- gesture detection */

  var TAP_SLOP = 12;
  var TAP_MS = 350;
  var SWIPE_MIN = 45;

  /**
   * Page-turn gestures. `handlers.shouldIgnore` lets an engine opt out while it
   * is doing something else with the touch (panning a zoomed PDF page).
   */
  function attachGestures(doc, handlers) {
    var startX = 0;
    var startY = 0;
    var startT = 0;
    var tracking = false;

    doc.addEventListener(
      'touchstart',
      function (e) {
        if (
          readerMode === 'scroll' ||
          !e.touches ||
          e.touches.length !== 1 ||
          (handlers.shouldIgnore && handlers.shouldIgnore())
        ) {
          tracking = false;
          return;
        }
        tracking = true;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startT = new Date().getTime();
      },
      { passive: true }
    );

    doc.addEventListener(
      'touchend',
      function (e) {
        if (readerMode === 'scroll' || !tracking) return;
        tracking = false;
        var t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        if (handlers.shouldIgnore && handlers.shouldIgnore()) return;

        var dx = t.clientX - startX;
        var dy = t.clientY - startY;
        var dt = new Date().getTime() - startT;

        // A long-press selection is not a page turn.
        var sel = doc.getSelection && doc.getSelection();
        if (sel && sel.toString().length > 0) return;

        if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (dx < 0) window.Reader.next();
          else window.Reader.prev();
          return;
        }

        if (Math.abs(dx) < TAP_SLOP && Math.abs(dy) < TAP_SLOP && dt < TAP_MS) {
          // Tap zones are relative to the visible viewport, not the iframe,
          // so a tap near the edge of a page still pages correctly.
          var width = window.innerWidth || doc.documentElement.clientWidth;
          var x = t.clientX;
          if (x < width * 0.3) window.Reader.prev();
          else if (x > width * 0.7) window.Reader.next();
          else send({ type: 'tap', zone: 'center' });
        }
      },
      { passive: true }
    );

    doc.addEventListener('click', function (e) {
      // Internal links are handled by the engine; stop external ones from
      // navigating the whole WebView away from the reader.
      var el = e.target;
      while (el && el.tagName !== 'A') el = el.parentNode;
      if (el && el.href && /^https?:/i.test(el.getAttribute('href') || '')) {
        e.preventDefault();
        send({ type: 'externalLink', url: el.href });
      }
    });
  }

  /* --------------------------------------------------------- page turn flip */

  /*
   * A page turn is animated as a leaf of paper swinging on the spine: the page
   * being left rotates away about its inner edge, and the page arriving swings
   * in from the opposite edge, both under one perspective with a shadow
   * gathering at the fold.
   *
   * Only `transform` and `opacity` move, so the WebView animates the whole turn
   * on the compositor and the duration is free to be whatever the reader asked
   * for.
   *
   * The content swap happens at the half-way point, while the leaf is edge-on
   * and hidden — and with the transform cleared, because epub.js sizes its
   * columns from the viewer's measured box and a rotated box measures as almost
   * no width at all.
   */

  var FLIP_EASE = 'cubic-bezier(0.33, 0, 0.2, 1)';
  /** Below this a half-turn is too short to read as motion; turn instantly. */
  var FLIP_MIN_MS = 120;
  /** How far the leaf swings. Short of 90° so it never fully disappears mid-turn. */
  var FLIP_ANGLE = 88;
  var FLIP_SHADE = 0.55;

  var flipping = false;
  /** At most one turn is remembered while another is running. */
  var flipQueued = 0;

  function shadeEl() {
    return document.getElementById('flip-shade');
  }

  /** The page and its shading move as one leaf. */
  function leaves() {
    var out = [];
    var viewer = viewerEl();
    var shade = shadeEl();
    if (viewer) out.push(viewer);
    if (shade) out.push(shade);
    return out;
  }

  function styleLeaf(origin, ms, transform) {
    var els = leaves();
    for (var i = 0; i < els.length; i++) {
      if (origin !== null) els[i].style.transformOrigin = origin;
      els[i].style.transition = ms
        ? 'transform ' + ms + 'ms ' + FLIP_EASE + ', opacity ' + ms + 'ms ' + FLIP_EASE
        : 'none';
      if (transform !== null) els[i].style.transform = transform;
    }
  }

  function clearLeaf() {
    var els = leaves();
    for (var i = 0; i < els.length; i++) {
      els[i].style.transition = 'none';
      els[i].style.transform = '';
      els[i].style.transformOrigin = '';
      els[i].style.opacity = '';
    }
  }

  /** Flush pending style changes so the next assignment actually transitions. */
  function reflow() {
    var viewer = viewerEl();
    if (viewer) void viewer.offsetWidth;
  }

  /**
   * Animate a page turn around `change`, which may return a promise for when the
   * new page is on screen.
   * @param dir 1 forward, -1 backward
   */
  function flipTurn(dir, change) {
    var viewer = viewerEl();
    var shade = shadeEl();
    var half = Math.round(settings.flipMs / 2);

    if (!viewer || settings.flipMs < FLIP_MIN_MS) {
      change();
      return;
    }

    if (flipping) {
      flipQueued = dir;
      return;
    }
    flipping = true;

    var outAngle = dir > 0 ? -FLIP_ANGLE : FLIP_ANGLE;
    var inAngle = dir > 0 ? FLIP_ANGLE : -FLIP_ANGLE;
    var originOut = dir > 0 ? '0% 50%' : '100% 50%';
    var originIn = dir > 0 ? '100% 50%' : '0% 50%';

    /** The shadow pools at the hinge, i.e. whichever edge the leaf pivots on. */
    function shadeToward(edge) {
      if (!shade) return;
      shade.style.background =
        'linear-gradient(to ' +
        edge +
        ', rgba(0,0,0,0) 40%, rgba(0,0,0,0.22) 80%, rgba(0,0,0,0.45) 100%)';
    }

    function done() {
      clearLeaf();
      flipping = false;
      var queued = flipQueued;
      flipQueued = 0;
      if (queued) turnPage(queued);
    }

    function swingIn() {
      var els = leaves();
      for (var i = 0; i < els.length; i++) {
        els[i].style.transition = 'none';
        els[i].style.transformOrigin = originIn;
        els[i].style.transform = 'rotateY(' + inAngle + 'deg)';
        els[i].style.opacity = '';
      }
      shadeToward(dir > 0 ? 'right' : 'left');
      if (shade) shade.style.opacity = String(FLIP_SHADE);
      reflow();
      styleLeaf(null, half, 'rotateY(0deg)');
      if (shade) shade.style.opacity = '0';
      setTimeout(done, half + 20);
    }

    // Phase one — the outgoing page swings away.
    shadeToward(dir > 0 ? 'left' : 'right');
    styleLeaf(originOut, 0, 'rotateY(0deg)');
    if (shade) shade.style.opacity = '0';
    reflow();
    styleLeaf(null, half, 'rotateY(' + outAngle + 'deg)');
    if (shade) shade.style.opacity = String(FLIP_SHADE);

    setTimeout(function () {
      // Edge-on: hide the leaf and drop the transform before touching content.
      var els = leaves();
      for (var i = 0; i < els.length; i++) {
        els[i].style.transition = 'none';
        els[i].style.transform = 'none';
        els[i].style.opacity = '0';
      }

      var swap;
      try {
        swap = Promise.resolve(change());
      } catch (e) {
        swap = Promise.resolve();
      }

      // Phase two waits for the new page, but only so long: a slow render must
      // not leave the reader stalled on a blank half-turn.
      var deadline = new Promise(function (resolve) {
        setTimeout(resolve, Math.max(320, settings.flipMs));
      });

      Promise.race([
        swap['catch'](function () {}),
        deadline,
      ]).then(swingIn, swingIn);
    }, half);
  }

  /** Turn one page in `dir`, animated when the reader asked for it. */
  function turnPage(dir) {
    if (!engine) return;
    // A turn off either end of the book moves nothing, so it should not animate.
    if (dir > 0 ? bounds.atEnd : bounds.atStart) return;
    // Scroll mode has no leaf to turn; the engines move the scroller instead
    // (keyboard arrows still page by a screenful, but never rotate the page).
    if (readerMode === 'scroll') {
      dir > 0 ? engine.next() : engine.prev();
      return;
    }
    flipTurn(dir, function () {
      return dir > 0 ? engine.next() : engine.prev();
    });
  }

  /* ------------------------------------------------------------- translation */

  /**
   * Elements that count as translation blocks — provided they contain no
   * other: a paragraph with inline emphasis is one block, a list item that
   * wraps a nested list is not (its inner items are). `div` is included so
   * books that mark paragraphs up as bare divs are covered as well.
   */
  var BLOCK_SELECTOR =
    'p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, figcaption, td, th, caption, div';

  /** Elements whose inside is never prose. They travel through as `<n/>`. */
  var OPAQUE_TAGS = {
    img: 1,
    br: 1,
    hr: 1,
    input: 1,
    wbr: 1,
    embed: 1,
    object: 1,
    iframe: 1,
    svg: 1,
    math: 1,
    audio: 1,
    video: 1,
    canvas: 1,
    picture: 1,
  };

  var TRANSLATION_STYLE_ID = 'ml-translation-style';

  function normalizeSpace(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  /**
   * Draws attention to one block for a moment. Used when a search hit lives in
   * a cached translation: the reader jumps to the block, then needs to see
   * which paragraph it landed on.
   */
  function flashBlock(el) {
    if (!el) return;

    var before = el.getAttribute('style') || '';
    var marked = before + ';outline:2px solid rgba(128,90,213,.9);outline-offset:4px;border-radius:2px';
    el.setAttribute('style', marked);

    try {
      el.scrollIntoView({ block: 'center' });
    } catch (e) {
      try {
        el.scrollIntoView();
      } catch (ignored) {
        /* a paginated view has nowhere to scroll */
      }
    }

    setTimeout(function () {
      if (el.getAttribute('style') === marked) el.setAttribute('style', before);
    }, 1800);
  }

  /** FNV-1a, 32-bit, hex — the very function the app side hashes blocks with. */
  function hashText(text) {
    var hash = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return ('0000000' + (hash >>> 0).toString(16)).slice(-8);
  }

  function escapeHtml(text) {
    return text
      .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Flattens a block's inline markup into numbered tags — `<1>…</1>` for a
   * paired element, `<3/>` for an opaque one — and keeps, per number, the
   * HTML that rebuilds that element. Text is HTML-escaped so a literal `<` in
   * prose never reads as a tag. Whitespace is collapsed to the form the model
   * is shown; the hash is taken over exactly that.
   */
  function encodeBlock(el) {
    var templates = {};
    var next = 1;
    var out = '';

    function walk(node) {
      for (var child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          out += escapeHtml(child.nodeValue);
          continue;
        }
        if (child.nodeType !== 1) continue;

        var tag = child.tagName.toLowerCase();
        var clone = child.cloneNode(false);
        var html = clone.outerHTML;
        var split = OPAQUE_TAGS[tag] ? -1 : html.lastIndexOf('</');
        var n = next++;

        if (split < 0) {
          out += '<' + n + '/>';
          templates[n] = { open: OPAQUE_TAGS[tag] ? child.outerHTML : html, close: '' };
          continue;
        }

        out += '<' + n + '>';
        templates[n] = { open: html.slice(0, split), close: html.slice(split) };
        walk(child);
        out += '</' + n + '>';
      }
    }

    walk(el);
    var text = normalizeSpace(out);

    return { text: text, hash: hashText(text), templates: templates };
  }

  /**
   * The translatable blocks of a document in reading order. Blocks without a
   * single word are left out, so the index of a block depends only on the
   * document — which is what lets a stored translation find it again.
   */
  function extractBlocksFromDocument(doc) {
    var candidates = doc.querySelectorAll(BLOCK_SELECTOR);
    var blocks = [];

    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.getAttribute('data-ml-tr') || el.querySelector(BLOCK_SELECTOR)) continue;

      var encoded = encodeBlock(el);
      if (!encoded.text.replace(/<\/?\d+\/?>/g, '').trim()) continue;

      blocks.push({
        el: el,
        index: blocks.length,
        text: encoded.text,
        hash: encoded.hash,
        templates: encoded.templates,
      });
    }

    return blocks;
  }

  /** One section's blocks, tagged with the href that owns them. */
  function mapBlocks(href, blocks) {
    var out = [];
    for (var i = 0; i < blocks.length; i++) {
      out.push({
        href: href,
        index: blocks[i].index,
        text: blocks[i].text,
        hash: blocks[i].hash,
      });
    }
    return out;
  }

  /** Turns a translated, tag-carrying string back into HTML for the block. */
  function decodeTranslation(text, templates) {
    var html = '';
    var re = /<(\/?)(\d+)(\/?)>|([^<]+)|</g;
    var match;

    while ((match = re.exec(text))) {
      if (match[4] != null) {
        html += escapeHtml(match[4]);
        continue;
      }

      if (match[2] == null) {
        // A '<' the model wrote on its own — the source carries &lt;. Show it
        // instead of dropping the character.
        html += '&lt;';
        continue;
      }

      var template = templates[match[2]];
      if (!template) continue;
      html += match[1] === '/' ? template.close : template.open;
    }

    return html;
  }

  function injectTranslationStyle(doc) {
    if (!doc || !doc.head || doc.getElementById(TRANSLATION_STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = TRANSLATION_STYLE_ID;
    // The bilingual copy of a block is set in the book's own type, a touch
    // lighter, and as its own element so the original keeps its CFI. It is
    // never allowed to grow past its column, whatever the book's CSS asks for.
    style.textContent =
      '.ml-tr{opacity:.72;font-style:italic;margin-top:.12em;list-style:none;' +
      'max-width:100%;box-sizing:border-box;overflow-wrap:break-word}' +
      '.ml-tr::marker{content:""}';
    doc.head.appendChild(style);
  }

  var ILLUSTRATION_STYLE_ID = 'ml-illustration-style';

  function injectIllustrationStyle(doc) {
    if (!doc || !doc.head || doc.getElementById(ILLUSTRATION_STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = ILLUSTRATION_STYLE_ID;
    // The picture takes the column, never the page: a book with a narrow
    // measure should not suddenly grow a full-bleed image.
    style.textContent =
      '.ml-figure{margin:.9em 0;text-align:center}' +
      '.ml-figure img{display:block;width:100%;max-width:100%;height:auto;' +
      'border-radius:8px;box-sizing:border-box}';
    doc.head.appendChild(style);
  }

  /** Removes every illustration this runtime inserted, leaving the book intact. */
  function restoreIllustrations(doc) {
    var figures = doc.querySelectorAll('[data-ml-fig]');
    for (var i = 0; i < figures.length; i++) {
      if (figures[i].parentNode) figures[i].parentNode.removeChild(figures[i]);
    }
  }

  /**
   * Puts the illustrations of one section after their blocks. `entry` is
   * `{enabled, rows}` with rows of `{blockIndex, sourceHash, dataUrl}`; a row
   * whose hash no longer matches its block is skipped, so an edited paragraph
   * never carries a picture of the text it used to hold.
   */
  function applyIllustrationsToDocument(doc, entry) {
    restoreIllustrations(doc);
    if (!doc || !entry || !entry.enabled || !entry.rows || !entry.rows.length) return;

    var blocks = extractBlocksFromDocument(doc);
    for (var i = 0; i < entry.rows.length; i++) {
      var row = entry.rows[i];
      var block = blocks[row.blockIndex];
      if (!block || block.hash !== row.sourceHash) continue;

      var figure = doc.createElement('figure');
      figure.className = 'ml-figure';
      figure.setAttribute('data-ml-fig', '1');

      var img = doc.createElement('img');
      img.setAttribute('src', row.dataUrl);
      img.setAttribute('alt', '');
      figure.appendChild(img);

      block.el.parentNode.insertBefore(figure, block.el.nextSibling);
    }
  }

  /** Puts every block of the document back to its original content. */
  function restoreDocument(doc) {
    var replaced = doc.querySelectorAll('[data-ml-src]');
    for (var i = 0; i < replaced.length; i++) {
      replaced[i].innerHTML = replaced[i].getAttribute('data-ml-src');
      replaced[i].removeAttribute('data-ml-src');
    }
    var copies = doc.querySelectorAll('[data-ml-tr]');
    for (var j = 0; j < copies.length; j++) {
      if (copies[j].parentNode) copies[j].parentNode.removeChild(copies[j]);
    }
  }

  /**
   * Marks whose copies must live *inside* the block: a second `<td>` is one
   * more column and a second `<li>` renumbers every entry after it, and either
   * one pushes the page past the reader's right margin.
   */
  var NESTED_COPY_TAGS = { LI: 1, TD: 1, TH: 1, DT: 1, DD: 1, FIGCAPTION: 1 };

  /**
   * Puts the translation of `el` under the original. A paragraph or heading
   * gets a copy of its own tag so the book's typography for it still applies;
   * a cell, list item or caption gets a plain block inside it instead, which
   * keeps the table and the list structurally unchanged.
   */
  function insertBilingualCopy(doc, el, html) {
    var nested = NESTED_COPY_TAGS[el.tagName] === 1;
    var copy = doc.createElement(nested ? 'div' : el.tagName);

    copy.setAttribute('data-ml-tr', '1');
    copy.className = 'ml-tr';
    copy.innerHTML = html;

    if (nested) {
      el.appendChild(copy);
    } else {
      el.parentNode.insertBefore(copy, el.nextSibling);
    }
  }

  /**
   * Swaps in whichever of `rows` fits this document's blocks. A row whose
   * hash no longer matches its block is skipped rather than misplaced.
   * Idempotent: originals are restored first, so a rerun with more rows
   * starts from the book's own text.
   */
  function applyTranslationToDocument(doc, rows, mode) {
    restoreDocument(doc);
    if (mode === 'original' || !rows || !rows.length) return;

    var byIndex = {};
    for (var r = 0; r < rows.length; r++) byIndex[rows[r].blockIndex] = rows[r];

    var blocks = extractBlocksFromDocument(doc);
    for (var i = 0; i < blocks.length; i++) {
      var row = byIndex[blocks[i].index];
      if (!row || row.sourceHash !== blocks[i].hash) continue;

      var html = decodeTranslation(row.translatedText, blocks[i].templates);
      if (mode === 'bilingual') {
        insertBilingualCopy(doc, blocks[i].el, html);
      } else {
        blocks[i].el.setAttribute('data-ml-src', blocks[i].el.innerHTML);
        blocks[i].el.innerHTML = html;
      }
    }
  }

  /* ============================================================ EPUB engine */

  function createEpubEngine() {
    var book = null;
    var rendition = null;
    var announced = false;
    /** CFI ranges currently marked, so the next search can clear them. */
    var marked = [];
    /** CFI ranges of saved notes, kept apart from the search marks. */
    var noteMarked = [];
    /** Stored translations per section href; the app sends them as it loads them. */
    var translations = {};
    var translationMode = 'original';
    // href → {enabled, rows} for the pictures the app has saved for it.
    var illustrations = {};

    /** The spine href of a rendered section, as `relocated` reports it. */
    function hrefFor(contents) {
      if (typeof contents.sectionIndex !== 'number') return '';
      var item = book.spine.get(contents.sectionIndex);
      return item ? item.href : '';
    }

    function applyTranslations() {
      if (!rendition) return;
      var contents = rendition.getContents();
      for (var i = 0; i < contents.length; i++) {
        var doc = contents[i].document;
        var href = hrefFor(contents[i]);
        injectTranslationStyle(doc);
        applyTranslationToDocument(doc, translations[href], translationMode);
        injectIllustrationStyle(doc);
        applyIllustrationsToDocument(doc, illustrations[href]);
      }
    }

    // Many EPUBs hard-code colours and fonts, so the overrides have to be
    // aggressive to keep dark mode and the font picker working everywhere.
    function buildTheme(s) {
      return {
        html: { background: 'transparent !important' },
        body: {
          color: s.fg + ' !important',
          background: 'transparent !important',
          'font-family': s.fontFamily ? s.fontFamily + ' !important' : 'inherit',
          'line-height': s.lineHeight + ' !important',
          'text-align': s.justify ? 'justify' : 'start',
          '-webkit-hyphens': s.justify ? 'auto' : 'manual',
          hyphens: s.justify ? 'auto' : 'manual',
          'word-wrap': 'break-word',
          padding: '0 !important',
          margin: '0 !important',
        },
        'p, div, span, li, td, th, blockquote, section, article': {
          color: s.fg + ' !important',
          'font-family': s.fontFamily ? s.fontFamily + ' !important' : 'inherit',
          'line-height': s.lineHeight + ' !important',
        },
        'h1, h2, h3, h4, h5, h6': {
          color: s.fg + ' !important',
          'font-family': s.fontFamily ? s.fontFamily + ' !important' : 'inherit',
          'line-height': '1.3 !important',
        },
        a: { color: s.accent + ' !important', 'text-decoration': 'none !important' },
        'img, svg, image': {
          'max-width': '100% !important',
          'max-height': '85vh !important',
          height: 'auto !important',
          'object-fit': 'contain',
        },
        // Publisher backgrounds are dropped so the reader themes hold; ours
        // comes from the host view underneath.
        '*': { 'background-color': 'transparent !important' },
        'pre, code': {
          'white-space': 'pre-wrap !important',
          'word-break': 'break-word !important',
          'font-size': '0.85em !important',
        },
        '::selection': { background: s.accent + '55' },
        // epub.js measures the column height; a stray margin causes blank pages.
        'body > *:first-child': { 'margin-top': '0 !important' },
      };
    }

    // epub.js hands back TOC hrefs and spine hrefs that agree only after
    // canonicalising (fragments, ./ prefixes, percent-encoding).
    function normalizeHref(href) {
      if (!href) return '';
      var clean = href.split('#')[0].replace(/^\.\//, '');
      try {
        clean = decodeURIComponent(clean);
      } catch (e) {
        /* already decoded */
      }
      return clean;
    }

    function chapterFor(href) {
      var target = normalizeHref(href);
      var best = null;
      for (var i = 0; i < flatToc.length; i++) {
        if (normalizeHref(flatToc[i].href) === target) {
          // Prefer the shallowest match so a sub-heading doesn't win over its chapter.
          if (!best || flatToc[i].depth < best.depth) best = flatToc[i];
        }
      }
      return best ? best.label : '';
    }

    /**
     * epub.js copies outline hrefs straight out of the navigation document,
     * where they are relative to *that* document, while spine hrefs are
     * relative to the package root. A nav document in a sub-folder therefore
     * yields hrefs no spine item answers to, and tapping its entry goes
     * nowhere. Resolve each one against the nav document's own folder; a href
     * that only matches a spine item as written is left alone.
     */
    function resolveTocHrefs() {
      var packaging = book.packaging || {};
      var navPath = packaging.navPath || packaging.ncxPath || '';

      for (var i = 0; i < flatToc.length; i++) {
        var href = String(flatToc[i].href || '');
        // CFIs, fragment-only links and absolute URLs are not package paths.
        if (!href || /^(epubcfi\(|[a-z][a-z0-9+.-]*:|#)/i.test(href)) continue;

        var hashAt = href.indexOf('#');
        var path = hashAt === -1 ? href : href.slice(0, hashAt);
        var hash = hashAt === -1 ? '' : href.slice(hashAt);
        var resolved = resolveArchivePath(navPath, path);

        if (
          resolved !== path &&
          book.spine &&
          !book.spine.get(resolved) &&
          book.spine.get(path)
        ) {
          resolved = path;
        }

        flatToc[i].href = resolved + hash;
      }
    }

    function coverDataUrl() {
      if (!book || !book.coverUrl) {
        return firstSpineImageDataUrl();
      }

      return book
        .coverUrl()
        .then(function (url) {
          if (!url) return null;
          // coverUrl() is a blob: URL into the unzipped archive; the RN side
          // needs something it can persist, so re-encode it as a data URL.
          return fetch(url)
            .then(function (r) {
              return r.blob();
            })
            .then(function (blob) {
              return new Promise(function (resolve) {
                var fr = new FileReader();
                fr.onloadend = function () {
                  resolve(typeof fr.result === 'string' ? fr.result : null);
                };
                fr.onerror = function () {
                  resolve(null);
                };
                fr.readAsDataURL(blob);
              });
            });
        })
        .then(function (cover) {
          return cover || firstSpineImageDataUrl();
        })
        .catch(function () {
          return firstSpineImageDataUrl();
        });
    }

    /**
     * Many EPUBs have no declared cover but their first page is an image
     * (a title page or a scan). The archive can hand back that image as a data
     * URL, which is exactly what the RN side persists.
     */
    function firstSpineImageDataUrl() {
      if (!book || !book.spine || !book.spine.get) return Promise.resolve(null);

      var item = book.spine.get(0);
      if (!item) return Promise.resolve(null);

      return item
        .load(book.load.bind(book))
        .then(function (contents) {
          var doc = contents && contents.document ? contents.document : contents;
          var img = doc && doc.querySelector ? doc.querySelector('img, image') : null;
          var src = img ? img.getAttribute('src') || img.getAttribute('xlink:href') : null;

          try {
            item.unload();
          } catch (e) {
            /* the section is already gone */
          }

          if (!src) return null;
          if (/^data:/i.test(src)) return src;

          var sectionPath = book.resolve ? book.resolve(item.href || item.url || '', false) : '';
          var resolved = resolveArchivePath(sectionPath || '', src);
          return resolved ? archiveDataUrl(resolved) : null;
        })
        .catch(function () {
          try {
            item.unload();
          } catch (e) {}
          return null;
        });
    }

    /** Join a relative image src onto the section's own path inside the archive. */
    function resolveArchivePath(baseHref, src) {
      var base = String(baseHref || '').split(/[?#]/)[0];
      var directory = base.indexOf('/') === -1 ? '' : base.slice(0, base.lastIndexOf('/') + 1);
      var parts = (directory + String(src).split(/[?#]/)[0]).split('/');
      var out = [];

      for (var i = 0; i < parts.length; i++) {
        var part = parts[i];
        if (part === '..') out.pop();
        else if (part !== '.' && part !== '') out.push(part);
      }

      return out.join('/');
    }

    /** epub.js keys archive entries with a leading slash. */
    function archiveDataUrl(path) {
      if (!book || !book.archive || !book.archive.getBase64) return Promise.resolve(null);

      var clean = String(path).replace(/^\/+/, '');
      return Promise.resolve(book.archive.getBase64('/' + clean)).catch(function () {
        return null;
      });
    }

    function reportLocation(loc) {
      if (!loc || !loc.start) return;
      var pct = null;
      if (book.locations && book.locations.length()) {
        pct = book.locations.percentageFromCfi(loc.start.cfi);
      }
      send({
        type: 'relocated',
        cfi: loc.start.cfi,
        href: loc.start.href,
        chapter: chapterFor(loc.start.href),
        percentage: pct,
        page: null,
        totalPages: null,
        atStart: !!loc.atStart,
        atEnd: !!loc.atEnd,
      });
    }

    return {
      format: 'epub',

      open: function (base64, opts) {
        book = window.ePub(base64, {
          openAs: 'base64',
          // epub.js defaults archived books to `blobUrl`, which makes every
          // image and stylesheet a blob: URL and therefore couples asset
          // loading to the document's origin. Inside a WebView that origin is
          // whatever the host handed us, so assets silently fail to load.
          // base64 bakes the assets into the section markup instead — no
          // origin, no cross-document reads, nothing to get blocked.
          replacements: 'base64',
        });

        return book.ready.then(function () {
          var meta = book.packaging && book.packaging.metadata ? book.packaging.metadata : {};
          flatToc =
            book.navigation && book.navigation.toc ? flattenToc(book.navigation.toc, 0, []) : [];
          resolveTocHrefs();

          if (opts.metadataOnly) {
            return coverDataUrl().then(function (cover) {
              send({
                type: 'metadata',
                format: 'epub',
                title: meta.title || '',
                author: meta.creator || '',
                publisher: meta.publisher || '',
                cover: cover,
                pageCount: book.spine && book.spine.length ? book.spine.length : 0,
              });
            });
          }

          send({
            type: 'opened',
            format: 'epub',
            title: meta.title || '',
            author: meta.creator || '',
            toc: flatToc,
            totalPages: null,
            // Reading order, so the app can prefetch the next section.
            spine: this.spineHrefs(),
          });

          var scrollMode = opts.mode === 'scroll';

          rendition = book.renderTo(viewerEl(), {
            width: '100%',
            height: '100%',
            flow: scrollMode ? 'scrolled-doc' : 'paginated',
            spread: 'none',
            manager: scrollMode ? 'continuous' : 'default',
            // Never run scripts embedded in a book. epub.js keeps
            // `allow-same-origin` on the iframe either way, so the reader can
            // still drive it.
            allowScriptedContent: false,
            // Pinned rather than left to epub.js's feature detection, which
            // can fall back to `write` — and under `write` the section's
            // Contents object ends up detached from the live document, so
            // epub.js never maps a visible page back to a CFI and stops
            // emitting `relocated` at all (no progress, no resume, no
            // bookmarks). srcdoc keeps the section same-origin with the host
            // document, which is what lets the reader drive it.
            method: 'srcdoc',
          });

          this.applySettings(settings);

          rendition.hooks.content.register(function (contents) {
            attachGestures(contents.document, {});
            var doc = contents.document;
            injectTranslationStyle(doc);
            applyTranslationToDocument(doc, translations[hrefFor(contents)], translationMode);
            doc.addEventListener('selectionchange', function () {
              var sel = doc.getSelection();
              if (!sel || sel.isCollapsed || !sel.toString().trim()) {
                send({ type: 'selection', text: '', cfi: null });
                return;
              }
              var cfi = null;
              try {
                cfi = contents.cfiFromRange(sel.getRangeAt(0));
              } catch (e) {
                /* some ranges (e.g. across sections) have no CFI */
              }
              send({ type: 'selection', text: sel.toString().trim(), cfi: cfi });
            });
          });

          rendition.on('relocated', reportLocation);
          rendition.on('rendered', function () {
            if (!announced) {
              announced = true;
              send({ type: 'rendered' });
            }
          });

          attachGestures(document, {});

          return rendition.display(opts.startCfi || undefined).then(function () {
            // Location generation is the expensive part of opening a book, so
            // it runs after the first page is on screen. Percentages are null
            // until it finishes. A book that fails location generation must
            // still be readable, so this is best-effort.
            return book.locations
              .generate(1024)
              .then(function () {
                send({ type: 'locationsReady', total: book.locations.length() });
                reportLocation(rendition.currentLocation());
              })
              .catch(function () {});
          });
        }.bind(this));
      },

      // next/prev return their promise so a page-turn animation can wait for the
      // new page to be laid out before swinging it in.
      next: function () {
        return rendition ? rendition.next() : null;
      },
      prev: function () {
        return rendition ? rendition.prev() : null;
      },
      display: function (target) {
        if (rendition) rendition.display(target || undefined);
      },
      // Typography is what scales an EPUB; there is no page image to zoom.
      setZoom: function () {},

      setHighlights: function (query, cfis) {
        if (!rendition) return;

        for (var i = 0; i < marked.length; i++) {
          try {
            rendition.annotations.remove(marked[i], 'highlight');
          } catch (e) {
            /* the section it belonged to is unloaded; the mark went with it */
          }
        }
        marked = [];
        if (!query) return;

        for (var j = 0; j < cfis.length; j++) {
          try {
            // Colour comes from the `.reader-hit` rule rather than per-mark
            // styles, so changing theme restyles marks already on the page.
            rendition.annotations.highlight(cfis[j], {}, null, 'reader-hit', {});
            marked.push(cfis[j]);
          } catch (e) {
            /* a CFI epub.js can't turn back into a range — skip that one match */
          }
        }
      },

      /**
       * Tint every saved note's quote on the page. Kept separate from the
       * search marks so clearing a search leaves the reader's own highlights
       * alone; epub.js re-injects them on whichever section they belong to.
       */
      setNoteMarks: function (cfis) {
        if (!rendition) return;

        for (var i = 0; i < noteMarked.length; i++) {
          try {
            rendition.annotations.remove(noteMarked[i], 'highlight');
          } catch (e) {
            /* the section it belonged to is unloaded; the mark went with it */
          }
        }
        noteMarked = [];

        for (var j = 0; j < cfis.length; j++) {
          try {
            rendition.annotations.highlight(cfis[j], {}, null, 'reader-note', {});
            noteMarked.push(cfis[j]);
          } catch (e) {
            /* a CFI epub.js can't turn back into a range — skip that one note */
          }
        }
      },

      /** Drops the text selection in every section on screen. */
      clearSelection: function () {
        if (!rendition) return;
        var contents = rendition.getContents();
        for (var i = 0; i < contents.length; i++) {
          var sel = contents[i].document.getSelection();
          if (sel) sel.removeAllRanges();
        }
        // Not every WebView fires `selectionchange` for a programmatic clear,
        // and the reader's selection bar must not outlive the selection.
        send({ type: 'selection', text: '', cfi: null });
      },

      /**
       * The translatable blocks of the section on screen, taken from the
       * book's own text (a translation showing is restored for the moment,
       * then put back). The app translates these and caches them per block.
       */
      extractBlocks: function () {
        if (!rendition || !book) return Promise.resolve(null);
        var contents = rendition.getContents();
        var target = null;
        var wanted = null;

        try {
          var here = rendition.currentLocation();
          wanted = here && here.start ? here.start.href : null;
        } catch (e) {
          /* no location yet — the first rendered section will do */
        }
        for (var i = 0; i < contents.length; i++) {
          if (!target || (wanted && hrefFor(contents[i]) === wanted)) target = contents[i];
        }
        if (!target) return Promise.resolve(null);

        var href = hrefFor(target);
        var doc = target.document;
        restoreDocument(doc);
        var blocks = extractBlocksFromDocument(doc);
        var out = blocks.map(function (block) {
          return { href: href, index: block.index, text: block.text, hash: block.hash };
        });
        applyTranslationToDocument(doc, translations[href], translationMode);

        return Promise.resolve({ href: href, blocks: out });
      },

      /** Ordered spine hrefs, so the app can prefetch the next section. */
      spineHrefs: function () {
        if (!book || !book.spine || !book.spine.spineItems) return [];
        var out = [];
        for (var i = 0; i < book.spine.spineItems.length; i++) {
          var item = book.spine.spineItems[i];
          if (item && item.href) out.push(item.href);
        }
        return out;
      },

      /**
       * Jumps to one block of a section — a search hit found in the cached
       * translation rather than the book's own text. The block's CFI is used
       * so a hit deep inside a paginated chapter still lands on its page, and
       * the paragraph is outlined briefly once it is on screen.
       */
      goToBlock: function (href, index) {
        if (!book || !rendition) return Promise.resolve(false);
        var wanted = normalizeHref(href);
        var item = null;

        for (var i = 0; i < book.spine.spineItems.length; i++) {
          var candidate = book.spine.spineItems[i];
          if (candidate && normalizeHref(candidate.href) === wanted) {
            item = candidate;
            break;
          }
        }

        if (!item) return Promise.resolve(false);

        return item
          .load(book.load.bind(book))
          .then(function () {
            var doc = item.document;
            var blocks = doc ? extractBlocksFromDocument(doc) : [];
            var block = blocks[index];
            var cfi = null;

            if (block) {
              try {
                cfi = item.cfiFromElement(block.el);
              } catch (e) {
                cfi = null;
              }
            }

            return rendition.display(cfi || item.href);
          })
          .then(function () {
            // Let the view settle, then find the block in what is on screen.
            return new Promise(function (resolve) {
              setTimeout(resolve, 120);
            });
          })
          .then(function () {
            var contents = rendition.getContents() || [];

            for (var c = 0; c < contents.length; c++) {
              if (contents[c] && hrefFor(contents[c]) !== wanted) continue;

              var liveDoc = contents[c] && contents[c].document;
              var live = liveDoc ? extractBlocksFromDocument(liveDoc) : [];
              if (live[index]) flashBlock(live[index].el);
            }

            return true;
          })
          .catch(function () {
            return false;
          });
      },

      /**
       * The blocks of one section, loaded from the archive rather than taken
       * from the live rendition — the app prefetches a section that is not on
       * screen. Nothing here touches the page the reader is showing.
       */
      blocksOfHref: function (href) {
        if (!book || !book.spine) return Promise.resolve([]);
        var wanted = normalizeHref(href);
        var item = null;

        for (var i = 0; i < book.spine.spineItems.length; i++) {
          var candidate = book.spine.spineItems[i];
          if (candidate && normalizeHref(candidate.href) === wanted) {
            item = candidate;
            break;
          }
        }

        if (!item) return Promise.resolve([]);

        return item
          .load(book.load.bind(book))
          .then(function () {
            var doc = item.document;
            var found = doc ? extractBlocksFromDocument(doc) : [];
            var out = mapBlocks(item.href, found);
            try {
              item.unload();
            } catch (e) {}
            return out;
          })
          .catch(function () {
            try {
              item.unload();
            } catch (e) {}
            return [];
          });
      },

      /**
       * Every block of the book, section by section, for a whole-book job.
       * Sections are loaded from the archive in reading order, so this works
       * without changing what is on screen. `options.shouldStop` is checked
       * between sections and `options.chunk` receives each section's blocks.
       */
      extractBookBlocks: function (options) {
        if (!book || !book.spine || !book.spine.spineItems) {
          return Promise.resolve({ blocks: 0, sections: 0 });
        }

        var items = book.spine.spineItems.slice();
        var counted = 0;
        var chunks = 0;

        function step(position) {
          if (position >= items.length || options.shouldStop()) return Promise.resolve();

          var item = items[position];
          if (!item || !item.href) return step(position + 1);

          return item
            .load(book.load.bind(book))
            .then(function () {
              var doc = item.document;
              var found = doc ? extractBlocksFromDocument(doc) : [];
              var out = mapBlocks(item.href, found);
              try {
                item.unload();
              } catch (e) {}

              if (!options.shouldStop() && out.length > 0) {
                counted += out.length;
                chunks += 1;
                options.chunk(item.href, out, chunks, items.length);
              }

              return step(position + 1);
            })
            .catch(function () {
              try {
                item.unload();
              } catch (e) {}
              return step(position + 1);
            });
        }

        return step(0).then(function () {
          return { blocks: counted, sections: chunks };
        });
      },

      /**
       * `mode` is how translations read — 'original', 'translated' (in place
       * of the book's text) or 'bilingual' (appended under it). `rows` are
       * the cached translations of `href`; the app sends them per section.
       * Every rendered section is redone, so a mode change shows at once.
       */
      setTranslation: function (payload) {
        var next = payload || {};
        translationMode = next.mode || 'original';
        if (next.href && Array.isArray(next.rows)) translations[next.href] = next.rows;
        applyTranslations();
      },

      /**
       * `href` — one section; `enabled` says whether to show its pictures;
       * `rows` are `{blockIndex, sourceHash, dataUrl}`. Sending `rows` for a
       * section replaces what the runtime keeps for it.
       */
      setIllustrations: function (payload) {
        var next = payload || {};
        if (!next.href) return;

        illustrations[next.href] = {
          enabled: next.enabled !== false,
          rows: Array.isArray(next.rows) ? next.rows : [],
        };
        applyTranslations();
      },
      goToPercentage: function (pct) {
        if (!rendition || !book.locations || !book.locations.length()) return;
        var cfi = book.locations.cfiFromPercentage(pct);
        if (cfi) rendition.display(cfi);
      },
      resize: function () {
        if (rendition) rendition.resize();
      },

      applySettings: function (s) {
        var viewer = viewerEl();
        if (viewer) {
          // The page gutter lives on the container rather than in the theme:
          // epub.js sizes its columns from the container's content box, so
          // padding here is accounted for instead of overflowing into a
          // phantom extra page.
          viewer.style.paddingLeft = s.margin + 'px';
          viewer.style.paddingRight = s.margin + 'px';
        }
        if (!rendition) return;
        rendition.themes.register('app', buildTheme(s));
        rendition.themes.select('app');
        rendition.themes.fontSize(s.fontSize + 'px');
      },

      search: function (query) {
        var items = book.spine.spineItems.slice();
        var results = [];
        var LIMIT = 200;

        return items
          .reduce(function (chain, item) {
            return chain.then(function () {
              if (results.length >= LIMIT) return null;
              return item
                .load(book.load.bind(book))
                .then(function () {
                  var found = item.find(query);
                  for (var i = 0; i < found.length && results.length < LIMIT; i++) {
                    results.push({
                      cfi: found[i].cfi,
                      excerpt: found[i].excerpt,
                      chapter: chapterFor(item.href),
                    });
                  }
                  item.unload();
                })
                .catch(function () {
                  // A malformed section shouldn't abort the whole search.
                  try {
                    item.unload();
                  } catch (e) {}
                });
            });
          }, Promise.resolve())
          .then(function () {
            return results;
          });
      },
    };
  }

  /* ============================================================= PDF engine */

  var MAX_ZOOM = 5;
  /** Pages per translation request; a range is context, not the whole book. */
  var PDF_RANGE_MAX = 5;
  /** How far a finger may travel on a zoomed page and still count as a tap. */
  var PAN_SLOP = 8;

  function createPdfEngine() {
    var doc = null;
    var pageNum = 1;
    var totalPages = 0;
    var zoom = 1;
    var panX = 0;
    var panY = 0;
    /** True while a pinch or an actual drag owns the touch, so it isn't a tap. */
    var handling = false;
    var renderTask = null;
    var renderToken = 0;
    var announced = false;
    var stage = null;
    var sheet = null;
    var canvas = null;
    var ctx = null;
    var marksEl = null;
    /** Outline entries resolved to page numbers, sorted by page. */
    var outline = [];
    /** The search term currently being marked on every page rendered. */
    var hitQuery = '';
    /** ---- continuous scroll mode ---- */
    var scrollMode = false;
    var scrollEl = null;
    var scrollSlots = [];
    var scrollCanvases = [];
    var scrollMarks = [];
    var scrollSizes = [];
    var scrollBase = [];
    var scrollRendered = [];
    var scrollObserver = null;
    var scrollTick = null;
    var scrollWidthCache = 0;

    function filterFor(s) {
      if (s.tone === 'invert') {
        // A PDF page is a picture of paper; inverting it is the only way to get
        // a dark page. Rotating the hue back keeps colour images approximately
        // right instead of turning them into negatives.
        return 'invert(1) hue-rotate(180deg) brightness(0.92) contrast(1.06)';
      }
      if (s.tone === 'warm') return 'sepia(0.32) saturate(1.05) brightness(0.98)';
      if (s.tone === 'cool') return 'grayscale(0.15) brightness(0.96) contrast(1.02)';
      return 'none';
    }

    function buildDom(scroll) {
      var viewer = viewerEl();
      viewer.innerHTML = '';
      scrollMode = !!scroll;

      if (scrollMode) {
        scrollEl = document.createElement('div');
        scrollEl.id = 'pdf-scroll';
        viewer.appendChild(scrollEl);
        return;
      }

      stage = document.createElement('div');
      stage.id = 'pdf-stage';
      // The sheet sizes itself to the canvas and carries the pan/zoom, so the
      // highlight boxes layered on top travel with the words underneath them.
      sheet = document.createElement('div');
      sheet.id = 'pdf-sheet';
      canvas = document.createElement('canvas');
      canvas.id = 'pdf-canvas';
      ctx = canvas.getContext('2d', { alpha: false });
      marksEl = document.createElement('div');
      marksEl.id = 'pdf-marks';
      sheet.appendChild(canvas);
      sheet.appendChild(marksEl);
      stage.appendChild(sheet);
      viewer.appendChild(stage);
    }

    function applyTransform() {
      sheet.style.transform =
        'translate3d(' + panX + 'px,' + panY + 'px,0) scale(' + zoom + ')';
    }

    /** Keep the zoomed page from being dragged entirely off screen. */
    function clampPan() {
      if (zoom <= 1) {
        panX = 0;
        panY = 0;
        return;
      }
      var rect = stage.getBoundingClientRect();
      var maxX = Math.max(0, (canvas.clientWidth * zoom - rect.width) / 2);
      var maxY = Math.max(0, (canvas.clientHeight * zoom - rect.height) / 2);
      panX = Math.max(-maxX, Math.min(maxX, panX));
      panY = Math.max(-maxY, Math.min(maxY, panY));
    }

    function reportLocation() {
      send({
        type: 'relocated',
        cfi: 'page:' + pageNum,
        href: 'page:' + pageNum,
        chapter: chapterForPage(pageNum),
        percentage: totalPages > 0 ? pageNum / totalPages : null,
        page: pageNum,
        totalPages: totalPages,
        atStart: pageNum <= 1,
        atEnd: pageNum >= totalPages,
      });
    }

    function chapterForPage(n) {
      var label = '';
      for (var i = 0; i < outline.length; i++) {
        if (outline[i].page <= n) label = outline[i].label;
        else break;
      }
      return label;
    }

    /**
     * Box every occurrence of the search term on the rendered page.
     *
     * A PDF has no notion of a highlight, so the boxes are worked out from the
     * text layer: pdf.js reports each run of text with a matrix, and combining
     * that with the viewport gives the run's place on the page. Within a run the
     * glyphs are assumed to advance evenly, which is close enough to sit a box
     * over a word.
     *
     * `fit` is the scale the page is displayed at, so the boxes come out in the
     * same CSS pixels as the sheet they are appended to and survive zooming.
     */
    /** The scale at which a page fills the stage without cropping. */
    function fitScale(page) {
      var base = page.getViewport({ scale: 1 });
      var rect = stage.getBoundingClientRect();
      return Math.min(
        Math.max(1, rect.width) / base.width,
        Math.max(1, rect.height) / base.height
      );
    }

    function drawMarks(page, fit, target) {
      if (!target) return;
      target.innerHTML = '';
      if (!hitQuery) return;

      var vp = page.getViewport({ scale: fit });
      var needle = hitQuery.toLowerCase();

      return page.getTextContent().then(function (content) {
        var frag = document.createDocumentFragment();

        for (var i = 0; i < content.items.length; i++) {
          var item = content.items[i];
          var str = item.str || '';
          if (!str) continue;

          var m = window.pdfjsLib.Util.transform(vp.transform, item.transform);
          // Sideways or skewed text would need a rotated box; leave those be
          // rather than paint one in the wrong place.
          if (Math.abs(m[1]) > 0.01 || Math.abs(m[2]) > 0.01) continue;

          var height = Math.abs(m[3]) || item.height * fit;
          var width = item.width * fit;
          if (!width || !height) continue;

          var per = width / str.length;
          var hay = str.toLowerCase();
          var from = 0;

          while (true) {
            var at = hay.indexOf(needle, from);
            if (at === -1) break;
            var box = document.createElement('span');
            box.style.left = (m[4] + per * at).toFixed(2) + 'px';
            // m[5] is the text baseline; the box is raised to cover the glyphs.
            box.style.top = (m[5] - height).toFixed(2) + 'px';
            box.style.width = (per * needle.length).toFixed(2) + 'px';
            box.style.height = (height * 1.18).toFixed(2) + 'px';
            frag.appendChild(box);
            from = at + needle.length;
          }
        }

        target.appendChild(frag);
      });
    }

    /* ---- continuous scroll mode ---- */

    function scrollContentWidth() {
      return Math.max(1, scrollEl.clientWidth - settings.margin * 2);
    }

    /**
     * Measure every page at scale 1 once, so scroll slots get exact heights.
     * Page metadata is cheap compared to rendering, but doing this before the
     * slots exist keeps the scroll offset stable while reading.
     */
    function measureScrollPages() {
      var sizes = [];
      var chain = Promise.resolve();

      for (var i = 1; i <= totalPages; i++) {
        (function (n) {
          chain = chain.then(function () {
            return doc
              .getPage(n)
              .then(function (page) {
                var vp = page.getViewport({ scale: 1 });
                sizes.push({ width: vp.width, height: vp.height });
              })
              .catch(function () {
                sizes.push(sizes[0] || { width: 600, height: 800 });
              });
          });
        })(i);
      }

      return chain.then(function () {
        return sizes;
      });
    }

    function buildScrollPages(baseSizes) {
      scrollBase = baseSizes;
      scrollSizes = [];
      scrollSlots = [];
      scrollCanvases = [];
      scrollMarks = [];
      scrollRendered = [];
      scrollWidthCache = scrollContentWidth();

      for (var i = 0; i < baseSizes.length; i++) {
        var base = baseSizes[i];
        var fit = scrollWidthCache / base.width;
        var width = Math.floor(base.width * fit);
        var height = Math.floor(base.height * fit);
        scrollSizes.push({ fit: fit, width: width, height: height });

        var slot = document.createElement('div');
        slot.className = 'pdf-page-slot';
        slot.setAttribute('data-page', String(i + 1));
        slot.style.width = width + 'px';
        slot.style.height = height + 'px';

        var pageCanvas = document.createElement('canvas');
        pageCanvas.style.width = width + 'px';
        pageCanvas.style.height = height + 'px';
        slot.appendChild(pageCanvas);

        // Outside the canvas on purpose: the canvas carries the theme's colour
        // filter, which would invert the highlight colour along with the page.
        var pageMarks = document.createElement('div');
        pageMarks.className = 'pdf-page-marks';
        slot.appendChild(pageMarks);

        scrollEl.appendChild(slot);
        scrollSlots.push(slot);
        scrollCanvases.push(pageCanvas);
        scrollMarks.push(pageMarks);
        scrollRendered.push(false);
      }

      if (typeof IntersectionObserver === 'function') {
        scrollObserver = new IntersectionObserver(
          function (entries) {
            for (var j = 0; j < entries.length; j++) {
              if (entries[j].isIntersecting) {
                renderScrollPage(
                  parseInt(entries[j].target.getAttribute('data-page'), 10) - 1
                );
              }
            }
          },
          { root: scrollEl, rootMargin: '800px 0px' }
        );

        for (var k = 0; k < scrollSlots.length; k++) {
          scrollObserver.observe(scrollSlots[k]);
        }
      } else {
        renderVisibleScrollPages();
      }

      scrollEl.addEventListener('scroll', onScrollScroll, { passive: true });
    }

    function renderScrollPage(index) {
      if (index < 0 || index >= totalPages || scrollRendered[index]) {
        return Promise.resolve();
      }

      var slot = scrollSlots[index];
      var pageCanvas = scrollCanvases[index];
      var size = scrollSizes[index];

      if (!slot || !pageCanvas || !size) {
        return Promise.resolve();
      }

      scrollRendered[index] = true;

      return doc
        .getPage(index + 1)
        .then(function (page) {
          // Scroll mode keeps several pages alive at once, so cap the raster
          // density lower than the single paged canvas: 2x is still sharp and
          // keeps a tablet's page stack well inside a WebView's memory budget.
          var dpr = Math.min(window.devicePixelRatio || 1, 2);
          var vp = page.getViewport({ scale: size.fit * dpr });

          pageCanvas.width = Math.floor(vp.width);
          pageCanvas.height = Math.floor(vp.height);
          pageCanvas.style.width = size.width + 'px';
          pageCanvas.style.height = size.height + 'px';
          pageCanvas.style.filter = filterFor(settings);

          var pageCtx = pageCanvas.getContext('2d', { alpha: false });
          pageCtx.fillStyle = '#ffffff';
          pageCtx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

          return page.render({ canvasContext: pageCtx, viewport: vp }).promise.then(function () {
            if (!announced) {
              announced = true;
              send({ type: 'rendered' });
            }

            if (index + 1 === pageNum) {
              reportLocation();
            }

            return Promise.resolve(drawMarks(page, size.fit, scrollMarks[index])).catch(function () {
              /* a page with no extractable text simply has nothing to mark */
            });
          });
        })
        .catch(function (error) {
          scrollRendered[index] = false;
          // A cancelled render is the expected outcome of a fast relayout.
          if (error && error.name === 'RenderingCancelledException') {
            return;
          }
          console.warn('PDF scroll page failed', error);
        });
    }

    function renderVisibleScrollPages() {
      if (!scrollEl || !scrollSlots.length) {
        return;
      }

      var top = scrollEl.scrollTop;
      var bottom = top + scrollEl.clientHeight;

      for (var i = 0; i < scrollSlots.length; i++) {
        var slotTop = scrollSlots[i].offsetTop;
        var slotBottom = slotTop + scrollSlots[i].offsetHeight;

        if (slotBottom >= top - 800 && slotTop <= bottom + 800) {
          renderScrollPage(i);
        }
      }
    }

    function scrollPageForPosition() {
      var top = scrollEl.scrollTop + 4;
      var current = 1;

      for (var i = 0; i < scrollSlots.length; i++) {
        if (scrollSlots[i].offsetTop <= top) {
          current = i + 1;
        } else {
          break;
        }
      }

      return Math.max(1, Math.min(totalPages, current));
    }

    function onScrollScroll() {
      if (scrollTick) {
        return;
      }

      scrollTick = setTimeout(function () {
        scrollTick = null;

        if (!scrollEl) {
          return;
        }

        var next = scrollPageForPosition();

        if (next !== pageNum) {
          pageNum = next;
          reportLocation();
        }
      }, 90);
    }

    function scrollToPage(n) {
      var target = Math.max(1, Math.min(totalPages, Math.round(n)));
      pageNum = target;

      var slot = scrollSlots[target - 1];

      if (slot && scrollEl) {
        scrollEl.scrollTop = Math.max(0, slot.offsetTop);
      }

      renderScrollPage(target - 1);
      reportLocation();
    }

    /** Re-fit every slot after a rotation or a margin change. */
    function relayoutScroll() {
      if (!scrollEl || !scrollBase.length) {
        return;
      }

      scrollWidthCache = scrollContentWidth();

      for (var i = 0; i < scrollBase.length; i++) {
        var base = scrollBase[i];
        var fit = scrollWidthCache / base.width;
        var width = Math.floor(base.width * fit);
        var height = Math.floor(base.height * fit);
        scrollSizes[i] = { fit: fit, width: width, height: height };

        if (scrollSlots[i]) {
          scrollSlots[i].style.width = width + 'px';
          scrollSlots[i].style.height = height + 'px';
        }

        if (scrollCanvases[i]) {
          scrollCanvases[i].style.width = width + 'px';
          scrollCanvases[i].style.height = height + 'px';
        }

        scrollRendered[i] = false;
      }

      var current = pageNum;
      scrollToPage(current);
      renderVisibleScrollPages();
    }

    function renderPage(n) {
      var token = ++renderToken;
      if (renderTask) {
        // Paging faster than pages render would otherwise queue up work and
        // paint stale pages over new ones.
        try {
          renderTask.cancel();
        } catch (e) {}
        renderTask = null;
      }

      return doc.getPage(n).then(function (page) {
        if (token !== renderToken) return null;

        var base = page.getViewport({ scale: 1 });
        var fit = fitScale(page);

        // Render at device resolution so text stays sharp, and at the current
        // zoom so zoomed-in text re-rasterises instead of blurring.
        var dpr = Math.min(window.devicePixelRatio || 1, 3);
        var raster = Math.min(fit * zoom * dpr, fit * dpr * 4);
        var vp = page.getViewport({ scale: raster });

        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        canvas.style.width = Math.floor(base.width * fit) + 'px';
        canvas.style.height = Math.floor(base.height * fit) + 'px';
        applyTransform();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({ canvasContext: ctx, viewport: vp });
        return renderTask.promise.then(
          function () {
            renderTask = null;
            if (token !== renderToken) return;
            if (!announced) {
              announced = true;
              send({ type: 'rendered' });
            }
            reportLocation();
            // Marks go on last: a render that gets superseded would otherwise
            // leave the previous page's boxes over the new page.
            return Promise.resolve(drawMarks(page, fit, marksEl)).catch(function () {
              /* a page with no extractable text simply has nothing to mark */
            });
          },
          function (err) {
            renderTask = null;
            // A cancelled render is the expected outcome of fast paging.
            if (err && err.name === 'RenderingCancelledException') return;
            throw err;
          }
        );
      });
    }

    function goToPage(n) {
      if (scrollMode) {
        scrollToPage(n);
        return Promise.resolve();
      }

      var target = Math.max(1, Math.min(totalPages, Math.round(n)));
      if (target === pageNum && announced) return Promise.resolve();
      pageNum = target;
      // The zoom level is kept across page turns — someone reading a scanned
      // book at 2x wants the next page at 2x too — but the pan is not, so every
      // page arrives at its middle rather than wherever the last one was pushed.
      panX = 0;
      panY = 0;
      return renderPage(pageNum).catch(function (e) {
        fail('render', e);
      });
    }

    /** Resolve the PDF outline into flat entries with real page numbers. */
    function loadOutline() {
      return doc
        .getOutline()
        .then(function (outline) {
          if (!outline || !outline.length) return [];
          var flat = [];

          function walk(items, depth) {
            for (var i = 0; i < items.length; i++) {
              flat.push({ raw: items[i], depth: depth });
              if (items[i].items && items[i].items.length) walk(items[i].items, depth + 1);
            }
          }
          walk(outline, 0);

          return flat.reduce(function (chain, entry) {
            return chain.then(function (acc) {
              return resolvePage(entry.raw.dest)
                .then(function (page) {
                  acc.push({
                    id: 'o' + acc.length,
                    label: (entry.raw.title || '').trim(),
                    href: 'page:' + (page || 1),
                    depth: entry.depth,
                    page: page || 1,
                  });
                  return acc;
                })
                .catch(function () {
                  return acc;
                });
            });
          }, Promise.resolve([]));
        })
        .catch(function () {
          return [];
        });
    }

    function resolvePage(dest) {
      if (!dest) return Promise.resolve(null);
      var resolved =
        typeof dest === 'string' ? doc.getDestination(dest) : Promise.resolve(dest);
      return resolved.then(function (d) {
        if (!d || !d.length) return null;
        return doc.getPageIndex(d[0]).then(function (index) {
          return index + 1;
        });
      });
    }

    function pageText(n) {
      return doc
        .getPage(n)
        .then(function (page) {
          return page.getTextContent();
        })
        .then(function (content) {
          var out = '';
          for (var i = 0; i < content.items.length; i++) {
            var item = content.items[i];
            out += item.str;
            if (item.hasEOL) out += '\n';
            else out += ' ';
          }
          return out;
        })
        .catch(function () {
          return '';
        });
    }

    /**
     * Rebuilds a page's paragraphs from pdf.js's text items. Items are runs of
     * text with a position; runs on one baseline make a line, and a line ends
     * when the next run sits lower, or jumps sideways by more than a word gap
     * (a column or a box). Lines are then gathered into columns — a line
     * continues the column whose left edge it shares, or steps in from, as
     * long as it sits below that column's last line — and within a column a
     * line starts a new paragraph when it sits lower than a line's height or
     * steps further in than the line before. A line ending in a hyphen is
     * joined without it, as prose hyphenation usually is. Columns are emitted
     * in the order their first line appears on the page.
     */
    function pageParagraphs(page) {
      return page.getTextContent().then(function (content) {
        var items = content.items || [];
        var lines = [];
        var line = null;

        function endLine() {
          if (line && line.text.trim()) lines.push(line);
          line = null;
        }

        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var size = Math.abs(item.transform[3]) || Math.abs(item.transform[0]) || item.height || 10;
          var x = item.transform[4];
          var y = item.transform[5];

          // pdf.js bridges a column gutter with a run of "space" as wide as the gap.
          if (/^\s*$/.test(item.str) && (item.width || 0) > size * 1.5) {
            endLine();
            continue;
          }

          if (!line) {
            line = { text: '', x0: x, x1: x, y: y, size: size, order: lines.length };
          } else if (
            Math.abs(line.y - y) > line.size * 0.5 ||
            x < line.x1 - line.size * 1.5 ||
            x > line.x1 + line.size * 1.5
          ) {
            endLine();
            line = { text: '', x0: x, x1: x, y: y, size: size, order: lines.length };
          }

          line.text += item.str;
          line.x1 = x + (item.width || 0);
          if (item.hasEOL) endLine();
        }
        endLine();

        var columns = [];
        for (var c = 0; c < lines.length; c++) {
          var ln = lines[c];
          var lnSize = ln.size || 10;
          var column = null;
          for (var k = 0; k < columns.length && !column; k++) {
            var col = columns[k];
            var below = col.lastY - ln.y;
            // A line level with the column's last line belongs beside it, not after it.
            if (below < lnSize * 0.5) continue;
            if (Math.abs(ln.x0 - col.x0) <= lnSize * 2.5) column = col;
          }
          if (!column) {
            column = { x0: ln.x0, lastY: ln.y, lines: [] };
            columns.push(column);
          }
          column.lines.push(ln);
          column.lastY = ln.y;
        }

        var paragraphs = [];
        for (var k2 = 0; k2 < columns.length; k2++) {
          var colLines = columns[k2].lines;
          var para = null;

          for (var l = 0; l < colLines.length; l++) {
            var next = colLines[l];
            if (!para) {
              para = { text: next.text, x0: next.x0, y: next.y, order: next.order };
              continue;
            }

            var gap = para.y - next.y;
            var size = next.size || 10;
            var startsParagraph = gap > size * 1.75 || gap < -size * 0.5 || next.x0 - para.x0 > size * 1.5;

            if (startsParagraph) {
              paragraphs.push(para);
              para = { text: next.text, x0: next.x0, y: next.y, order: next.order };
            } else {
              var body = para.text.replace(/\s+$/, '');
              var glued = /-$/.test(body);
              para.text =
                (glued ? body.slice(0, -1) : body) +
                (glued || /^\s/.test(next.text) ? '' : ' ') +
                next.text.replace(/^\s+/, '');
              para.x0 = next.x0;
              para.y = next.y;
            }
          }
          if (para) paragraphs.push(para);
        }

        paragraphs.sort(function (a, b) {
          return a.order - b.order;
        });

        return paragraphs.map(function (p) {
          return p.text;
        });
      });
    }

    function coverDataUrl() {
      return doc.getPage(1).then(function (page) {
        var base = page.getViewport({ scale: 1 });
        var scale = 600 / base.width;
        var vp = page.getViewport({ scale: scale });
        var off = document.createElement('canvas');
        off.width = Math.floor(vp.width);
        off.height = Math.floor(vp.height);
        var octx = off.getContext('2d');
        octx.fillStyle = '#ffffff';
        octx.fillRect(0, 0, off.width, off.height);
        return page.render({ canvasContext: octx, viewport: vp }).promise.then(function () {
          // JPEG keeps a rendered page far smaller than PNG would.
          return off.toDataURL('image/jpeg', 0.82);
        });
      });
    }

    function attachPdfGestures() {
      var mode = null; // 'pan' | 'pinch'
      var startDist = 0;
      var startZoom = 1;
      var lastX = 0;
      var lastY = 0;
      var lastTap = 0;
      var originX = 0;
      var originY = 0;

      function dist(t) {
        var dx = t[0].clientX - t[1].clientX;
        var dy = t[0].clientY - t[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
      }

      stage.addEventListener(
        'touchstart',
        function (e) {
          if (e.touches.length === 2) {
            mode = 'pinch';
            startDist = dist(e.touches);
            startZoom = zoom;
            // A pinch is never a page turn.
            handling = true;
          } else if (e.touches.length === 1 && zoom > 1) {
            mode = 'pan';
            lastX = originX = e.touches[0].clientX;
            lastY = originY = e.touches[0].clientY;
            // Not a pan until the finger actually travels: a still tap on a
            // zoomed page is how the reader summons its controls back.
            handling = false;
          } else {
            mode = null;
            handling = false;
          }
        },
        { passive: true }
      );

      stage.addEventListener(
        'touchmove',
        function (e) {
          if (mode === 'pinch' && e.touches.length === 2) {
            var ratio = dist(e.touches) / (startDist || 1);
            zoom = Math.max(1, Math.min(MAX_ZOOM, startZoom * ratio));
            clampPan();
            applyTransform();
          } else if (mode === 'pan' && e.touches.length === 1) {
            panX += e.touches[0].clientX - lastX;
            panY += e.touches[0].clientY - lastY;
            lastX = e.touches[0].clientX;
            lastY = e.touches[0].clientY;
            if (
              Math.abs(lastX - originX) > PAN_SLOP ||
              Math.abs(lastY - originY) > PAN_SLOP
            ) {
              handling = true;
            }
            clampPan();
            applyTransform();
          }
        },
        { passive: true }
      );

      stage.addEventListener(
        'touchend',
        function (e) {
          if (mode === 'pinch' && e.touches.length === 0) {
            mode = null;
            // Re-rasterise at the settled zoom so text is sharp, not scaled.
            renderPage(pageNum).catch(function () {});
            send({ type: 'zoom', level: zoom });
            return;
          }
          if (mode === 'pan') {
            if (e.touches.length === 0) mode = null;
            return;
          }

          // Double tap toggles between fit and 2x.
          if (e.changedTouches && e.changedTouches.length === 1 && e.touches.length === 0) {
            var now = new Date().getTime();
            if (now - lastTap < 300) {
              lastTap = 0;
              zoom = zoom > 1 ? 1 : 2;
              panX = 0;
              panY = 0;
              applyTransform();
              renderPage(pageNum).catch(function () {});
              send({ type: 'zoom', level: zoom });
            } else {
              lastTap = now;
            }
          }
        },
        { passive: true }
      );
    }

    return {
      format: 'pdf',

      open: function (base64, opts) {
        var bytes = base64ToBytes(base64);

        // No workerSrc is set on purpose: `window.pdfjsWorker` is already
        // defined by the bundled worker script, so pdf.js runs its message
        // handler on this thread instead of spawning a Worker it would not be
        // allowed to create here.
        return window.pdfjsLib
          .getDocument({
            data: bytes,
            // Defence in depth against CVE-2024-4367 style font exploits, on
            // top of running a patched pdf.js.
            isEvalSupported: false,
            disableAutoFetch: true,
            useWorkerFetch: false,
          })
          .promise.then(function (loaded) {
            doc = loaded;
            totalPages = doc.numPages;

            return doc
              .getMetadata()
              .catch(function () {
                return null;
              })
              .then(function (md) {
              var info = (md && md.info) || {};

              if (opts.metadataOnly) {
                return coverDataUrl()
                  .catch(function () {
                    return null;
                  })
                  .then(function (cover) {
                    send({
                      type: 'metadata',
                      format: 'pdf',
                      title: (info.Title || '').trim(),
                      author: (info.Author || '').trim(),
                      publisher: (info.Producer || '').trim(),
                      cover: cover,
                      pageCount: totalPages,
                    });
                  });
              }

              return loadOutline()
                .catch(function () {
                  return [];
                })
                .then(function (entries) {
                outline = entries;
                flatToc = entries.map(function (e) {
                  return { id: e.id, label: e.label, href: e.href, depth: e.depth };
                });

                send({
                  type: 'opened',
                  format: 'pdf',
                  title: (info.Title || '').trim(),
                  author: (info.Author || '').trim(),
                  toc: flatToc,
                  totalPages: totalPages,
                });

                var scroll = opts.mode === 'scroll';
                buildDom(scroll);
                this.applySettings(settings);

                attachGestures(document, {
                  shouldIgnore: function () {
                    return handling;
                  },
                });

                var start = 1;
                if (opts.startCfi) {
                  var m = /^page:(\d+)$/.exec(opts.startCfi);
                  if (m) start = parseInt(m[1], 10);
                }
                pageNum = Math.max(1, Math.min(totalPages, start));

                // Page count is exact from the start, so there is no separate
                // location-generation pass the way EPUB needs.
                send({ type: 'locationsReady', total: totalPages });

                if (scroll) {
                  return measureScrollPages()
                    .then(function (sizes) {
                      buildScrollPages(sizes);
                      this.applySettings(settings);
                      scrollToPage(pageNum);
                      renderVisibleScrollPages();
                      return null;
                    }.bind(this));
                }

                attachPdfGestures();
                return renderPage(pageNum);
              }.bind(this));
            }.bind(this));
          }.bind(this));
      },

      next: function () {
        return doc && pageNum < totalPages ? goToPage(pageNum + 1) : null;
      },
      prev: function () {
        return doc && pageNum > 1 ? goToPage(pageNum - 1) : null;
      },
      display: function (target) {
        var m = /^page:(\d+)$/.exec(String(target || ''));
        if (m) goToPage(parseInt(m[1], 10));
      },

      setZoom: function (level) {
        if (scrollMode || !doc) return;
        var next = Math.max(1, Math.min(MAX_ZOOM, level));
        if (Math.abs(next - zoom) < 0.005) return;
        zoom = next;
        panX = 0;
        panY = 0;
        applyTransform();
        // Re-rasterise at the new zoom so text stays sharp instead of scaling up.
        renderPage(pageNum).catch(function () {});
        send({ type: 'zoom', level: zoom });
      },

      // A PDF match carries only a page number, so the term itself is kept and
      // every page that gets rendered is marked as it arrives.
      setHighlights: function (query) {
        if (query === hitQuery) return;
        hitQuery = query;

        if (scrollMode) {
          for (var i = 0; i < scrollMarks.length; i++) {
            if (scrollMarks[i]) scrollMarks[i].innerHTML = '';
          }
          if (!doc || !announced) return;
          for (var j = 0; j < scrollSlots.length; j++) {
            if (!scrollRendered[j]) continue;
            (function (index) {
              doc
                .getPage(index + 1)
                .then(function (page) {
                  return drawMarks(page, scrollSizes[index].fit, scrollMarks[index]);
                })
                .catch(function () {});
            })(j);
          }
          return;
        }

        if (marksEl) marksEl.innerHTML = '';
        if (!doc || !announced) return;
        // The page image is unchanged, so only the boxes over it are redrawn.
        doc
          .getPage(pageNum)
          .then(function (page) {
            return drawMarks(page, fitScale(page), marksEl);
          })
          .catch(function () {});
      },

      /**
       * The paragraphs of `range.from`..`range.to` (the current page alone
       * when no range is given), rebuilt from pdf.js's text layer. A PDF page
       * is a picture, so its translation is shown beside the page by the app
       * rather than swapped into it; the app caches per paragraph all the same.
       */
      extractBlocks: function (range) {
        if (!doc) return Promise.resolve(null);
        var from = Math.max(1, Math.min(totalPages, Math.round((range && range.from) || pageNum)));
        var to = Math.max(
          from,
          Math.min(totalPages, Math.round((range && range.to) || from), from + PDF_RANGE_MAX - 1)
        );
        var blocks = [];

        var chain = Promise.resolve();
        for (var n = from; n <= to; n++) {
          (function (pageNumber) {
            chain = chain.then(function () {
              return doc
                .getPage(pageNumber)
                .then(pageParagraphs)
                .then(function (texts) {
                  var index = 0;
                  for (var i = 0; i < texts.length; i++) {
                    var text = normalizeSpace(texts[i]);
                    if (!text) continue;
                    blocks.push({
                      href: 'page:' + pageNumber,
                      index: index++,
                      text: text,
                      hash: hashText(text),
                    });
                  }
                })
                .catch(function () {
                  /* a page with no text layer has nothing to translate */
                });
            });
          })(n);
        }

        return chain.then(function () {
          return { href: 'page:' + from, blocks: blocks };
        });
      },

      /** Blocks of one page (`page:N`), for a prefetch of the page ahead. */
      blocksOfHref: function (href) {
        var match = /^page:(\d+)$/.exec(String(href || ''));
        if (!match) return Promise.resolve([]);

        var page = Number(match[1]);
        return this.extractBlocks({ from: page, to: page }).then(function (result) {
          return result ? result.blocks : [];
        });
      },

      /**
       * Every page of the document, in ranges the engine can extract, for a
       * whole-document job. `options.chunk` receives each range's blocks;
       * `options.shouldStop` is checked between ranges.
       */
      extractBookBlocks: function (options) {
        var engineApi = this;
        var from = 1;
        var counted = 0;
        var ranges = 0;
        var rangeCount = Math.max(1, Math.ceil(totalPages / PDF_RANGE_MAX));

        function step() {
          if (from > totalPages || options.shouldStop()) return Promise.resolve();

          var to = Math.min(totalPages, from + PDF_RANGE_MAX - 1);
          return engineApi.extractBlocks({ from: from, to: to }).then(function (result) {
            var blocks = result ? result.blocks : [];

            if (!options.shouldStop() && blocks.length > 0) {
              counted += blocks.length;
              ranges += 1;
              options.chunk('page:' + from, blocks, ranges, rangeCount);
            }

            from = to + 1;
            return step();
          });
        }

        return step().then(function () {
          return { blocks: counted, sections: ranges };
        });
      },

      // A PDF page is an image; the app shows its translations itself.
      setTranslation: function () {},
      // ... and it lists a page's illustrations in the panel instead of
      // inserting them into a page it does not own.
      setIllustrations: function () {},
      goToPercentage: function (pct) {
        if (doc) goToPage(Math.max(1, Math.ceil(pct * totalPages)));
      },
      resize: function () {
        if (scrollMode) {
          relayoutScroll();
          return;
        }
        if (doc) renderPage(pageNum).catch(function () {});
      },

      applySettings: function (s) {
        if (scrollMode) {
          if (!scrollEl) return;
          scrollEl.style.padding = s.margin + 'px';
          scrollEl.style.paddingBottom = s.margin + 24 + 'px';

          for (var i = 0; i < scrollCanvases.length; i++) {
            if (scrollRendered[i]) {
              scrollCanvases[i].style.filter = filterFor(s);
            }
          }

          if (
            doc &&
            scrollBase.length &&
            Math.abs(scrollContentWidth() - scrollWidthCache) > 0.5
          ) {
            relayoutScroll();
          }
          return;
        }

        if (!stage) return;
        stage.style.padding = s.margin + 'px';
        canvas.style.filter = filterFor(s);
        // Re-fit the page to the new content box.
        if (doc) renderPage(pageNum).catch(function () {});
      },

      search: function (query) {
        var needle = query.toLowerCase();
        var results = [];
        var LIMIT = 200;
        var chain = Promise.resolve();

        for (var n = 1; n <= totalPages; n++) {
          (function (page) {
            chain = chain.then(function () {
              if (results.length >= LIMIT) return;
              return pageText(page).then(function (text) {
                var hay = text.toLowerCase();
                var from = 0;
                while (results.length < LIMIT) {
                  var at = hay.indexOf(needle, from);
                  if (at === -1) break;
                  results.push({
                    cfi: 'page:' + page,
                    excerpt: text
                      .slice(Math.max(0, at - 60), at + needle.length + 60)
                      .replace(/\s+/g, ' ')
                      .trim(),
                    chapter: chapterForPage(page) || 'Page ' + page,
                  });
                  from = at + needle.length;
                }
              });
            });
          })(n);
        }

        return chain.then(function () {
          return results;
        });
      },

      /**
       * A PDF paragraph has no address of its own, so a hit in the cached
       * translation jumps to its page; the app lists the translation beside
       * the page anyway.
       */
      goToBlock: function (href) {
        var match = /^page:(\d+)$/.exec(href || '');
        if (!match) return Promise.resolve(false);

        return goToPage(parseInt(match[1], 10)).then(function () {
          return true;
        });
      },
    };
  }

  /* ----------------------------------------------------------- public API */

  /** Set while a whole-book extraction runs, so `cancelExtract` can stop it. */
  var cancelExtract = null;

  var Reader = {
    beginLoad: function () {
      chunks = [];
    },

    pushChunk: function (part) {
      chunks.push(part);
    },

    /**
     * Assemble the chunks and open the book.
     * @param options.format 'epub' | 'pdf'
     * @param options.metadataOnly skip rendering — used by the import flow to
     *   read title/author/cover without mounting a full reader.
     */
    open: function (options) {
      var opts = options || {};
      var base64 = chunks.join('');
      chunks = [];
      readerMode = opts.mode === 'scroll' ? 'scroll' : 'paged';

      try {
        engine = opts.format === 'pdf' ? createPdfEngine() : createEpubEngine();
      } catch (e) {
        fail('open', e);
        return;
      }

      try {
        Promise.resolve(engine.open(base64, opts)).catch(function (e) {
          fail('open', e);
        });
      } catch (e) {
        fail('open', e);
      }
    },

    display: function (target) {
      // Jumps land directly: a page-turn animation would imply the target is
      // the neighbouring page when it is somewhere else entirely.
      if (engine) engine.display(target);
    },
    next: function () {
      turnPage(1);
    },
    prev: function () {
      turnPage(-1);
    },
    goToPercentage: function (pct) {
      if (engine) engine.goToPercentage(Math.max(0, Math.min(1, pct)));
    },
    /** PDF only; 1 is fit-to-page. */
    setZoom: function (level) {
      if (engine) engine.setZoom(Number(level) || 1);
    },

    applySettings: function (s) {
      settings = s;
      document.body.style.background = s.bg;
      document.documentElement.style.background = s.bg;
      applyHitStyle(s);
      if (engine) engine.applySettings(s);
    },

    /**
     * Mark every match of the last search on the page, so the word is findable
     * by eye once the reader lands on it.
     *
     * The two formats need different things to do it: an EPUB match is a CFI
     * range epub.js can annotate directly, while a PDF match is only a page
     * number, so the page's text has to be measured to place a box. Both are
     * driven from here with whatever they can use.
     *
     * An empty query clears the marks.
     */
    setHighlights: function (query, cfis) {
      if (engine) engine.setHighlights(query || '', cfis || []);
    },

    /** Saved-note highlights (EPUB only; a PDF page is an image, nothing to tint). */
    setNoteMarks: function (cfis) {
      if (engine && engine.setNoteMarks) engine.setNoteMarks(cfis || []);
    },

    /**
     * Lists the translatable blocks of what is on screen — an EPUB section, or
     * a PDF page (a range of up to five pages with `{ from, to }`). The app
     * translates and caches these per block, then sends them back through
     * setTranslation; the reply is a `blocks` message.
     */
    extractBlocks: function (range) {
      if (!engine || !engine.extractBlocks) return;
      Promise.resolve(engine.extractBlocks(range))
        .then(function (result) {
          send({
            type: 'blocks',
            href: result ? result.href : null,
            blocks: result ? result.blocks : [],
          });
        })
        .catch(function (e) {
          fail('extractBlocks', e);
        });
    },

    /** Blocks of a section that is not on screen (used to prefetch ahead). */
    extractBlocksForHref: function (href) {
      if (!engine || !engine.blocksOfHref) return;
      Promise.resolve(engine.blocksOfHref(href))
        .then(function (blocks) {
          send({ type: 'blocks', href: href, blocks: blocks || [] });
        })
        .catch(function (e) {
          fail('extractBlocksForHref', e);
        });
    },

    /**
     * Jumps to one block of the book — how a hit found in the cached
     * translation is reached. EPUB lands on the block's CFI and outlines it;
     * a PDF lands on its page.
     */
    goToBlock: function (href, index) {
      if (!engine || !engine.goToBlock) return;
      Promise.resolve(engine.goToBlock(href, index)).catch(function () {
        /* a section that fails to load simply stays where the reader was */
      });
    },

    /**
     * Walks the whole book — every EPUB section, or every PDF page range —
     * and streams each part back as a `bookBlocks` message, ending with
     * `bookBlocksDone`. The whole-book job prepares all of its blocks this
     * way, so once prepared it no longer needs this WebView.
     */
    extractBookBlocks: function () {
      if (!engine || !engine.extractBookBlocks) return;

      if (cancelExtract) cancelExtract();
      var stopped = false;
      cancelExtract = function () {
        stopped = true;
      };

      Promise.resolve(
        engine.extractBookBlocks({
          shouldStop: function () {
            return stopped;
          },
          chunk: function (href, blocks, index, total) {
            send({ type: 'bookBlocks', href: href, blocks: blocks, index: index, total: total });
          },
        })
      )
        .then(function (result) {
          cancelExtract = null;
          send({
            type: 'bookBlocksDone',
            blocks: result ? result.blocks : 0,
            sections: result ? result.sections : 0,
            cancelled: stopped,
          });
        })
        .catch(function (e) {
          cancelExtract = null;
          fail('extractBookBlocks', e);
        });
    },

    /** Stops a running whole-book extraction; the app gets `bookBlocksDone`. */
    cancelExtract: function () {
      if (cancelExtract) cancelExtract();
    },

    /**
     * `mode` — 'original' | 'translated' | 'bilingual' — is how translations
     * read; `href` and `rows` are one section's cached translations.
     */
    setTranslation: function (payload) {
      if (engine) engine.setTranslation(payload || {});
    },

    /**
     * Shows (or hides) the pictures saved for one section. A PDF ignores it:
     * its page is a picture the app does not own, so illustrations are listed
     * in the panel instead.
     */
    setIllustrations: function (payload) {
      if (engine && engine.setIllustrations) engine.setIllustrations(payload || {});
    },

    clearSelection: function () {
      if (engine && engine.clearSelection) engine.clearSelection();
    },

    search: function (query) {
      if (!engine || !query || query.length < 2) {
        send({ type: 'searchResults', query: query || '', results: [], done: true });
        return;
      }
      Promise.resolve(engine.search(query))
        .then(function (results) {
          send({ type: 'searchResults', query: query, results: results || [], done: true });
        })
        .catch(function () {
          send({ type: 'searchResults', query: query, results: [], done: true });
        });
    },
  };

  window.Reader = Reader;

  var resizeTimer = null;

  function settleLayout() {
    resizeTimer = null;
    // Re-laying out mid-turn would measure a rotated viewer as almost no width,
    // so wait for the leaf to land first.
    if (flipping) {
      resizeTimer = setTimeout(settleLayout, 80);
      return;
    }
    if (engine) engine.resize();
  }

  window.addEventListener('resize', function () {
    // Rotation fires a burst of resizes; only re-lay-out once it settles.
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(settleLayout, 150);
  });

  document.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowRight') Reader.next();
    if (e.key === 'ArrowLeft') Reader.prev();
  });

  send({ type: 'ready' });
})();
