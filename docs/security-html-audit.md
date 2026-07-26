# HTML and URL security audit

## Rendering rules

- User-controlled values (names, comments, notes, measurements, supplement
  doses, product fields, client data) must be inserted with `textContent`,
  `innerText`, or the shared `createElement(..., text)` helper.
- `innerHTML` is allowed only for reviewed static application markup such as
  SVG icons, fixed button layouts, calendar counters, and container clearing.
- HTML/PDF generators must call `escapeHtml` from `utils/security.js` for every
  value that can originate from Firestore, a form, an import, or a linked
  trainer/client account.
- Media elements and navigations must use `sanitizeMediaUrl` or
  `sanitizeNavigationUrl` before assigning `src`, `href`, CSS `url(...)`, or
  `window.location`.

## Reviewed static sinks

- `nav/bottom-nav.js`: bundled navigation markup and trusted icon markup.
- `media-picker.js`, `plus-check-animation.js`: application-owned SVG icons.
- `pages/account-security.js`, `pages/support.js`,
  `pages/sync-history.js`: application-owned SVG icons and container clearing.
- Remaining `innerHTML` in `script.js`, `pages/meal.js`,
  `pages/reports.js`, and `pages/supplement.js`: static SVG/layout markup,
  numeric calendar/macro output, or output whose variable text is passed
  through the centralized `escapeHtml`.

## Defense in depth

- `index.html` contains no inline executable scripts.
- The Content Security Policy blocks inline event handlers, unknown scripts,
  arbitrary frames, plugins, and network connections outside the explicit
  Firebase, Storage, and Cloudinary allowlist.
- Cached media accepts only trusted URLs and image/video response types; HTML
  and SVG responses are not stored as application media.
- Unit and browser tests use an event-handler payload to verify that malicious
  input is rendered as text and cannot execute.

When a new dynamic `innerHTML` assignment is introduced, it must be treated as
a security review item rather than an ordinary rendering shortcut.
