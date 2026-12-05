# Project State — La Crème

**Updated:** 2026-12-05 (pastries heading + Recent gallery tag)
**HEAD:** `31402e3` · `main` == `origin/main`; `price-picker` and
`invoice-revision` at the same commit. Sonnet rebuilds the site from `main`.
**Production serves whatever Sonnet builds from `main`; the deploy is the merge.**

This is the only live memory file. Update it after each task.

---

## Where the work stands

Phases 0–6 (the customer's 14-item change list) and R1–R3.5 (PDF invoice,
pricing, bot) are **built, committed and deployed** — the live Worker is the
2026-12-01 build (`1e886e69`, which carries `411fa28`'s changes, the
`/price` picker and uncached `/api/prices`), and the site on `main` is the
same commit.

Work is now organised as a deployment plan, D0 → D6. **D0 was local; D1–D6
touch the remote and each needs explicit approval.**

### 2026-12-05 — pastries heading, uploads lead their category

`index.html`'s finger-foods heading now reads "Small chops & pastries".
`mergeManifestItems()` in `gallery.js` groups approved uploads by category
and inserts each group before the first existing item of that category. The
Worker already returns newest-first, so each category opens with its most
recent upload. A brief `Recent` badge was tried and removed — the owner wants
ordering, not a new label. The All feed now opens with a `00 / The Recents`
break (`renderBreak`, reusing `.gal-break`) followed by approved bot uploads
newest-first; category tabs keep the per-category order. Count in the break
comes from `categoryCounts.Recents`.

### 2026-12-03 — hero arc polish (shipped `048ecdc`, `31402e3`)

`.hero-arc-rim` now uses the owner's gold palette: a `#D9AE52` hairline with
`#FFC65C80` / `#FFC65C35` translated to alpha stops (0.50 / 0.21) at 12px and
28px, fading out at 40px. A masked empty circle in the photos was tried and
removed at the owner's request (`048ecdc` then this follow-up); the crescent
is a single solid mask again. The hero fill is lifted 7% toward white
(`#8E1420 / #AE1831 / #D61630`). Shipped with the earlier scrim lightening.

### 2026-12-01 — deploy + `/price` catalogue picker

- **Deployed**: `wrangler deploy` → `61680eeb` (`411fa28`'s Worker
  changes) then `beb7fa74` (the picker below); bindings unchanged
  (D1 `la-creme-orders`, R2 `la-creme-media`). The body-byte cap,
  `PATCH /api/orders/:no` 404 and the invoice payment-block fix are live.
- **Bot**: `/price` (and `/prices`) with no argument now asks which category
  and shows it as buttons with counts; tapping one lists that category's
  lines numbered, with each line as a button showing its price. Tapping a
  line (owner only) asks for the new price and applies it on a bare number.
  `matchCategory` ignores case, spacing and a trailing plural, so "soup",
  "soups" and "SOUPS" all work; an unknown category re-offers the list.
  Callbacks carry `<category index>` / `<category>.<line>` — never a key —
  so they fit Telegram's 64-byte data limit. Typed
  `/updateprice <key> <price>` still works unchanged.
- **Categories**: the four proteins are now `category = 'proteins'` in D1
  (was `'catering'`, which is where the seed had put them because they sit in
  the site's Catering section). `seed-prices.sql` and the `schema-bot.sql`
  comment were updated to match. Live: `finger-foods` 8, `proteins` 4,
  `rice` 12, `soups` 10 (no cake rows exist until one is published).
- **Price freshness**: `/api/prices` now sends `Cache-Control: no-store`
  (it shared the gallery's 60s `jsonCached`), and the site re-reads the
  catalogue when the tab becomes visible instead of only at boot — `index.js`
  has `refreshPrices()`/`repaintPrices()` with a 15s floor. A price change
  therefore reaches an open page; a refresh never touches the cart
  (`lcCartV1` in localStorage, 3-day TTL) and its lines re-price from the
  new catalogue on the next read.
- Verified: `test-bot` 75/75 (8 new), `test-catalogue-price` 59/59,
  `test-live-prices` 58/58, `test-invoice` 35/35, plus a stubbed-D1
  end-to-end drive of `/price` → category tap → line tap → typed price.
  Live Telegram exchange still the owner's.

### 2026-11-28 — `411fa28` (deployed 2026-12-01)

- Every dropdown on `index.html` (occasion, flavour, finish, date
  day/month/year, event type, tier inches) is the shared mounted listbox;
  the native selects stay in the markup, hidden in place. Tier inches mount
  inside `buildTierRow`, so each new step gets one.
- Cake Slices take a flavour and Add to Cart, one cart line per flavour.
- Desktop/iPad cart fixes: `openCartDropdown` patches in place instead of
  rebuilding under the click, detached-target clicks no longer close it, and
  menu-row `+` bumps suppress the same click.
- Checkout remembers name/phone/delivery/address for repeat orders
  (`lcCheckoutV1`), on the cart's 3-day clock, cleared by Clear Cart.
- Worker: body cap counts bytes; `PATCH /api/orders/:no` 404s when nothing
  matched; invoice payment block needs a real bank/account number.
- Verified: `test-invoice` 35/35, `test-bot` 67/67, `test-catalogue-price`
  59/59, `node --check index.js` clean. **Device pass on this batch is still
  the owner's.**

### 2026-11-28 — mobile bottom dock (shipped 2026-11-30, `243336a`)

Below 981px only: the header (logo included) is `display:none` and a fixed
bottom pill (`#mobileDock`, `.dock`) is the only navigation — safe-area
aware, revealed once the hero leaves the viewport off the existing
`.nav.past-hero` observer. Two mutually exclusive faces, switched by
`renderDock()` from `refreshCartUI()`: Home / Gallery / Menu (popover of
section jumps) / Cart while the cart is empty, and `N items` + total + `Go
to checkout` when it isn't — a cake-only cart reads `Price on WhatsApp`.
One cart entry point on mobile: `.cart-widget` moved out of `#siteNav` to a
fixed top-right position, its trigger icon hidden below 981px, the panel
opening from the dock with all existing behaviour. The dock hides while any
modal is open (`body.modal-open`, counted in `config.js`), and the one-time
first-add walkthrough spots the dock's cart button on mobile. Desktop
unchanged. Refinements (2026-11-30): the cart face carries a Back button
that pins the nav face until the next add/removal, the 20s attention pulse
now lands on the dock's Cart button on mobile, and the first-add walkthrough
spotlights the dock's cart summary (the nav face's Cart button is hidden at
that moment). Dock items were also normalised on 2026-11-30: every icon
(`<svg>` or the Home logo `<img>`) is a 20px block inside the item, so the
anchors and buttons of both pages' docks share one baseline and one row
height. Device pass at 375 / 768 / 1280 is still the owner's.

### 2026-11-30 — gallery page follows the dock (built, not committed)

`gallery.html` no longer has a top navbar at all: the bottom dock is its
navigation at every width (`.dock-persistent`), with the same buttons —
Home / Gallery / Menu (section jumps that point at `index.html#...`) /
Cart. Unlike the home page's dock it never switches faces: it stays on
the nav button row, its Cart item is a plain link back to `index.html`,
and its badge shows the item count (owner's call, 2026-11-30 — the cart
summary / *Go to checkout* face was dropped from this page). The cart
itself still lives only on `index.html`; `saveCartState()` writes an
`n`/`tot` summary into `lcCartV1`, and gallery reads `n` for the badge.
Carts saved before this build carry no count, so the badge stays hidden
until index saves them again.
Taking the header away also uncovered the filter bar: it sticks directly
under the news ticker, is one sideways-scrolling row at every width, and
the selected tab is kept in view, persisted in `sessionStorage`
(`lcGalleryFilter`) so a trip to `index.html` and back doesn't reset it.
`resetGrid()` now bumps a `gridToken` so a previous filter's deferred
batch cannot paint into the new one.

| Phase | Scope | Status |
|---|---|---|
| **D0** | Close the audit holes: auth fails closed, order rate limit, per-device gate | **done** (`fb3048d`, `02e1219`) |
| D1 | Apply the three schema files to remote D1 | **done** 2026-11-18, verified |
| D2 | `setWebhook` onto the existing secret | **done** 2026-11-19, secret verified |
| D3 | Deploy the Worker | **done** — `8681316e` 2026-11-19, `61680eeb` + `beb7fa74` 2026-12-01 |
| D4 | Ship the static site | **done** 2026-11-19 — `main` → Sonnet |
| D5 | One real end-to-end order | **done** 2026-11-19 (below) |
| D6 | Push the branch; merging to `main` is what ships D4 | **done** 2026-11-19 |

### D2, D3, D5 — done 2026-11-19

- **D2**: `setWebhook` reported "already set" to `.../api/tg/<secret>`; a
  POST probe returned 200 for the right secret and 404 for a wrong one, so
  the deployed secret matches.
- **D3**: `wrangler deploy` → version `8681316e`; `/api/prices` and
  `/api/gallery` return 200, `/api/orders` 401 unauthenticated.
- **D5**: order `20261119-120000101-TT` (Meat Pie x2, sent with a bogus
  `NGN 999,999` total) stored `price_status = priced`, and
  `invoice_versions` v1 holds `total = 2000` from the catalogue — the
  visitor's string was ignored. A second order (`...102-TT`) was replayed
  under `wrangler tail`: outcome `ok`, status 200, no logged errors.
  Delivery itself is the owner's to confirm; two PDFs should be in the
  owner chat.

### Daily report + instant order notifications — 2026-11-19

Both go to `TELEGRAM_CHAT_ID` (the owner's chat). The invoice recipients are
untouched: the PDF still goes to the staff roster plus
`TELEGRAM_INVOICE_CHAT_IDS` / `TELEGRAM_OWNER_CHAT_IDS`.

- **Instant notification**: every stored order posts one short message
  (number, name + phone, order type + the same total text the PDF caption
  uses) from `handleCreateOrder`, fire-and-forget beside the PDF send.
- **Daily report**: cron `0 23 * * *` = 00:00 Africa/Lagos (WAT is UTC+1, no
  DST) covers the **complete previous Lagos day**. Totals come from each
  order's latest `invoice_versions` row, so the report agrees with the PDF
  and the admin list, not with the visitor's typed string. Capped at 30
  lines with a `+N more` tail.
- `lagosDayWindow()` reads the boundary with a 2-minute forward bias, so a
  cron that fires slightly early still reports the day it was aimed at.
- **The 03:23 UTC retention sweep is unchanged** and still runs.
- `runScheduled(event, env, ctx)` dispatches on `event.cron`; an unknown
  cron falls through to the sweep, never to the report.
- `tools/test-cron.mjs` runs each schedule on its own and asserts the other
  one's work did not happen (report sends one message and never touches
  `upload_items`; sweep touches `upload_items` and sends nothing).

**Command renames**: `/edit-invoice` → `/editinvoice`, `/updateprice` for
the price command. The hyphen was never the fault — the reply went to the
wrong bot because the Worker's `TELEGRAM_BOT_TOKEN` held another bot's
token (see below) — but the owner wants one-word commands throughout.

**Token fix**: `TELEGRAM_BOT_TOKEN` was replaced with the `@Lacremeuyobot`
token (id `9049885698`) from `worker/.dev.vars`. The repo's own README had
told the operator to install "Mekabot"'s token, which is why replies landed
in an unrelated bot's chat. Not yet re-verified with a live reply.

### D0 — what it covers

- `fb3048d`: the per-device rate limit and the challenge gate below.
- `02e1219`: invoice totals sum from the lines actually stored, plus
  dead-code removal — the other half of the D0 audit fixes.
- `2fa8d31`: `admin.html` prints that same figure instead of the visitor's
 typed `total`, and reads "NGN 8,000 + 2 unpriced" when some lines still have
 no price — the gap stays visible instead of being rounded into a number.
- `0cd5955`: `isAuthed()` returns false when `SESSION_SECRET` is unset;
  `handleLogin()` returns 503 when `ADMIN_PASSWORD`/`SESSION_SECRET` are
  unset, before touching D1. Both used to fail **open**.
- Order endpoint rate-limited per device: **5 requests / 20 minutes**,
  counted in the existing `upload_rate` D1 table (Cloudflare’s Rate
  Limiting binding is pay-as-you-go only, so `[[ratelimits]]` is not
  available).
- Over the limit → `429 { requiresChallenge: true }` → full-screen
  scroll-locked gate on `index.html` with a WhatsApp fallback link, plus a
  Telegram alert on every refusal.
- Turnstile is fully configured: widget `la-creme-order-protection`, site
  key `0x4AAAAAAGG8LsW-btDaKwPe` at `index.js:1987`, and
  `TURNSTILE_SECRET` set on the Worker. The key pair is real and, since D3
  (2026-11-19), the deployed Worker verifies it — a challenged visitor can
  solve the challenge instead of being stuck on the gate.

### D1 — applied and verified 2026-11-18

`schema-pricing.sql` → `schema-invoice.sql` → `schema-bot.sql`, in that
order. The first two are `ALTER ... ADD COLUMN` and are **not re-runnable**:
a second run errors `duplicate column name`, which is expected and safe. A
*first*-run duplicate means partial application — stop and inspect.

Verified against the remote: `orders` has `price_status`, `spec_key`,
`lines_json`, `revised`; `settings` and `invoice_versions` exist with the
expected columns; `product_prices` = 34 rows. `settings` holds the owner's
real business details, so the DO NOT SEND band is gone.

### D4 — the site is Sonnet

`https://www.lacremeconfectionery.com` 301s to the apex, which is served by
**Sonnet** (confirmed from the live response headers), behind Cloudflare DNS.
Sonnet is git-connected to this repo, so D4 is not an upload: **production is
whatever Sonnet builds from `main`**, and `main` has none of this work. Pushing
`invoice-revision` gives a Sonnet preview URL to test against; merging to `main`
is what ships it, and that is a live deploy — same approval bar as D3.

### D6 landmine

**Busted 2026-11-28.** `index.js` no longer has the CRLF landmine: a plain
`git add index.js` in `411fa28` produced the real 779-line diff, not a
~5,000-line rewrite. `git` warned only the usual "LF will be replaced by
CRLF" (blob is LF, autocrlf converts on checkout), which is harmless. Stage
these files normally; do not use the `hash-object --no-filters` dance.

---

## Remote state — measured 2026-11-19

**Last code deploy: 2026-11-19** (`8681316e`). The live Worker now has the
PDF, the bot and Turnstile: `/api/prices` and `/api/gallery` return 200,
`/api/orders` 401 unauthenticated, and `/api/tg/<secret>` answers 200 for
the right secret and 404 for a wrong one.

**Remote D1 carries the invoice schema** (applied 2026-11-18): `orders`
(with `price_status`, `spec_key`, `lines_json`, `revised`), `login_attempts`,
`upload_batches`, `upload_items`, `upload_rate`, `bot_state`, `audit_log`,
`product_prices` (34 rows), `settings` (real business details) and
`invoice_versions`.

**Secrets set:** `ADMIN_PASSWORD`, `SESSION_SECRET`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_ID`, `TELEGRAM_OWNER_CHAT_IDS` (`5541964557`),
`TELEGRAM_WEBHOOK_SECRET`, `TURNSTILE_SECRET`.
**Unset:** `TELEGRAM_INVOICE_CHAT_IDS` — the only secret still missing.
The webhook verifies against the secret now, so D2 is only `setWebhook`.
What is missing is deployment, not configuration — see D3.

**Never use `9049885698` as an invoice recipient** — that is
`@Lacremeuyobot` itself, and a bot cannot send a document to itself.

---

## Open questions for the user

1. **`TELEGRAM_INVOICE_CHAT_IDS`** — still unset. Invoices reach the owner
   through `TELEGRAM_OWNER_CHAT_IDS`; setting it adds the company/rep chat.

---

## Known defects, accepted for now

Audited 2026-11-11. The two that mattered are fixed in D0: auth no longer
fails open, and the invoice total is now summed from the lines actually
stored rather than from an array `serializeLines` may have trimmed. The rest
are live but low-consequence; none block D1–D3.

- Each order fans its PDF out to every invoice chat id (up to 20). The rate
  limiter throttles how often that can happen, but nothing caps the fan-out
  itself.
- `/api/upload` is open to the internet by design — 30 files/hour/IP, 2 MB
  each.
- `ensureBatch` can race on `client_batch_id` (UNIQUE), and
  `uploadRateLimited` is check-then-write, so a burst can slip past its cap.
- ~~`hasPayment` turns true from `account_name` alone~~ — fixed in `411fa28`
  (needs a real `bank_name` or `account_number`; assert added to
  `test-invoice`).
- ~~`handleUpdateOrder` reports success for an order that does not exist; the
  body cap counts characters, not bytes~~ — fixed in `411fa28` (404 on
  zero changes; `TextEncoder` byte count).
- `money()` is duplicated in `bot.js` and `invoice.js`; `handleListOrders`
  does `SELECT *` across 300 orders.

---

## BUG-1 (deferred): mobile selector tap misfires

Reported 2026-11-06, **not diagnosed**. Tapping the size-plate/tray or
quantity selectors on mobile paints a faint blue rectangle slightly *below*
the tapped spot and selects nothing. Suspects: tap-highlight offset from the
real hit area, or a listener on a wrapper that the visual sits outside of.

**Likely fixed by `411fa28`, unverified:** every selector on those paths is
now a mounted listbox (`<div>` + hidden select), so no native picker or
size-plate offset remains. Close this only after a re-test on the owner's
device.

---

## Invariants

See `CLAUDE.md` — it is the authority on the money/ASCII/escaping rules,
the worker parity check, and the no-build constraint. The short version:
never trust a client-submitted price, never hardcode the WhatsApp number /
R2 base URL / naira formatting, escape everything into `innerHTML`, and
worker money is `NGN` never `₦`.
