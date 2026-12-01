/* ============================================================
   LA CRÈME — ORDER API (Cloudflare Worker + D1)

   Public:   POST /api/orders          the website logs an order here
             GET  /api/prices          live catalogue prices (R3.1)
   Private:  POST /api/login           password -> 12h session token
             GET  /api/orders          list/search orders
             PATCH /api/orders/:no     update an order's status

   Secrets (wrangler secret put): ADMIN_PASSWORD, SESSION_SECRET
============================================================ */

import { parseInvoiceChatIds, serializeLines, parseStoredLines, summariseLines, renderInvoice, loadSettings, assigneeLabel } from './invoice.js';
import {
  money, parseCommand, parseOrderNumber, parsePriceEntry, formatLines,
  formatPriceCard, formatApproveCard, newQuoteId, callbackData, parseCallbackData,
  categoryCallbackData, itemCallbackData, parseCatalogueCallback, matchCategory,
  catalogueKeyFor, catalogueLabel, isOwnerChat, parseUpdatePrice,
  lagosDayWindow, dailyReportText,
} from './bot.js';

// 00:00 Lagos time. WAT is UTC+1 with no DST, so the cron is fixed at
// 23:00 UTC and covers the Lagos day that just ended.
const DAILY_REPORT_CRON = '0 23 * * *';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 30 * 1024;
const MAX_FAILED_LOGINS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
// Orders land here before WhatsApp opens, so the endpoint is public. Each
// accepted order writes two D1 rows and fans a PDF to every invoice chat, so
// an unthrottled loop rings the owner's phone. Counted per device (a
// deviceId field in the order body, because the sendBeacon path cannot set
// headers), not per IP: a family on one home network, or a whole
// carrier behind one NAT, must not share a limit.
const ORDER_LIMIT = 5;
const ORDER_WINDOW_MS = 20 * 60 * 1000;
// Every order-alert names the offender, so a real person's flood is
// distinguishable from a script's at a glance.
const MAX_DEVICE_ID = 64;
const STATUSES = ['New', 'Confirmed', 'In Progress', 'Ready', 'Delivered', 'Cancelled'];
const ORDER_NO_RE = /^\d{8}-\d{9}-[A-Z]{1,3}$/;

/* ---------- media upload pipeline ----------
   Spec: docs/superpowers/specs/2026-10-05-media-upload-pipeline-design.md
------------------------------------------------ */

// Mirror of MEDIA_CATEGORIES in config.js. The Worker cannot import
// config.js — that file calls document.getElementById at load, which
// throws outside a browser. Keep the two lists identical; Task 1's
// config.js carries the matching cross-reference comment, and Step 4
// below verifies the server rejects a category the client doesn't offer.
const MEDIA_CATEGORIES = [
  'Traditional Wedding Cakes',
  'Anniversary',
  'Cakes for Boys',
  'Cakes for Girls',
  'Cakes for Men',
  'Cakes for Women',
  'Wedding Cakes',
  'Catering & Events',
  'Small Chops',
];

const R2_BASE_URL = 'https://pub-a9f72716b1e94d4bb55753e389d9903d.r2.dev';
const UPLOAD_MAX_BYTES = 2 * 1024 * 1024;            // spec 6.4 body cap
const UPLOAD_MAX_BATCH = 200;                        // spec 6.4 batch cap
const RATE_WINDOW_MS = 60 * 60 * 1000;               // 1 hour
const RATE_MAX_PER_WINDOW = 30;                      // spec 6.4: 30 files/hour
const RATE_DAY_MS = 24 * 60 * 60 * 1000;
const RATE_MAX_HOURS_PER_DAY = 20;                   // spec 6.4: 20 distinct hours/day

// 'Catering & Events' -> 'catering-and-events'. Keys are our own, so
// anything non-slug-safe just gets dropped rather than escaped.
function slugifyCategory(cat) {
  return String(cat).toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Returns true if this IP has exhausted its allowance. Inserts a
// timestamped row when allowed, so the *next* call sees it.
//
// `key` is the whole counter name, not an IP: the column is `ip` only
// because it predates the order limiter. `countOnly` reports how many calls
// the key has made in the window without spending one, which is what the
// order path needs to decide "allowed" vs "challenge" vs "refused".
async function rateLimited(key, env, maxPerWindow, windowMs, countOnly) {
  const now = Date.now();
  await env.DB.prepare('DELETE FROM upload_rate WHERE ts < ?').bind(now - RATE_DAY_MS).run();

  const hour = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM upload_rate WHERE ip = ? AND ts > ?'
  ).bind(key, now - windowMs).all();
  const used = Number((hour.results && hour.results[0] && hour.results[0].n) || 0);
  if (countOnly) return used;
  if (used >= maxPerWindow) return true;

  await env.DB.prepare('INSERT INTO upload_rate (ip, ts) VALUES (?, ?)').bind(key, now).run();
  return false;
}

async function uploadRateLimited(ip, env) {
  const now = Date.now();
  // The distinct-hours-per-day rule stays an upload rule (spec 6.4) and is
  // checked exactly where it was, so uploads behave identically.
  const day = await env.DB.prepare(
    'SELECT COUNT(DISTINCT (ts / 3600000)) AS n FROM upload_rate WHERE ip = ? AND ts > ?'
  ).bind(ip, now - RATE_DAY_MS).all();
  if (day.results[0].n >= RATE_MAX_HOURS_PER_DAY) return true;
  return rateLimited(ip, env, RATE_MAX_PER_WINDOW, RATE_WINDOW_MS, false);
}

// Cloudflare Turnstile, server-side. Returns true only on an explicit
// success: a network failure or a missing secret is a refusal, because the
// alternative is letting an unsolved challenge through.
async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return false;
  if (!token) return false;
  try {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', token);
    if (ip && ip !== 'unknown') form.append('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: form,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data && data.success === true;
  } catch (err) {
    console.error('turnstile:', err && err.name ? err.name : 'error');
    return false;
  }
}

// Creates the batch row on the file's first arrival, otherwise returns
// the existing one. Separate from the insert so handleUpload stays flat.
async function ensureBatch(env, clientBatchId, category, declaredTotal, nowIso) {
  const existing = await env.DB.prepare(
    'SELECT * FROM upload_batches WHERE client_batch_id = ?'
  ).bind(clientBatchId).first();
  if (existing) return existing;

  await env.DB.prepare(
    `INSERT INTO upload_batches
       (client_batch_id, received_at, category, file_count, status)
     VALUES (?, ?, ?, ?, 'Pending')`
  ).bind(clientBatchId, nowIso, category, declaredTotal).run();
  return await env.DB.prepare(
    'SELECT * FROM upload_batches WHERE client_batch_id = ?'
  ).bind(clientBatchId).first();
}

// Folds one file's outcome into its batch. Every expression in the SET
// clause reads the row's pre-update values, which is what makes the
// status CASE work: failed_count inside the CASE is the count *before*
// this file, so `failed_count + <failedDelta> > 0` correctly catches the
// case where this very file is the first failure.
async function bumpBatch(env, batch, storedDelta, failedDelta, bytes) {
  await env.DB.prepare(
    `UPDATE upload_batches
        SET stored_count = stored_count + ?,
            failed_count = failed_count + ?,
            total_bytes  = total_bytes + ?,
            status = CASE
              WHEN stored_count + failed_count + ? + ? >= file_count THEN
                CASE WHEN failed_count + ? > 0 THEN 'Partial' ELSE 'Complete' END
              ELSE 'Pending'
            END
      WHERE id = ?`
  ).bind(storedDelta, failedDelta, bytes, storedDelta, failedDelta, failedDelta, batch.id).run();
}

// Fire-and-forget. Never throws: a Telegram outage must not fail an
// upload (spec 8). Callers hand the returned promise to ctx.waitUntil()
// rather than awaiting it, so the upload responds without waiting on
// Telegram but Cloudflare still keeps the Worker alive until it lands.
async function sendTelegram(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await sendChatMessage(env, env.TELEGRAM_CHAT_ID, text);
}

// Same fire-and-forget contract as sendTelegram, but addressed to one chat:
// the invoice list, the owner list and a bot reply all name their target.
// `buttons` is a reply_markup.inline_keyboard array — rows of
// { text, callback_data } — and is what makes a price change need a press
// rather than a typed number.
async function sendChatMessage(env, chatId, text, buttons) {
  if (!chatId) return;
  if (!env.TELEGRAM_BOT_TOKEN) {
    // With no token nothing can ever be delivered — which is exactly the
    // local dev case. Print the first line so a conversation driven by
    // curl reads like a conversation, and stay silent about the rest: the
    // full text is in D1 and in the audit trail.
    console.log(`telegram(skip) ${chatId}: ${String(text).split('\n')[0]}`);
    return;
  }
  try {
    // No parse_mode on purpose: descriptions come from the site and any
    // stray * or _ would make Telegram reject the whole message.
    const body = { chat_id: chatId, text: String(text).slice(0, 4000) };
    if (buttons && buttons.length) body.reply_markup = { inline_keyboard: buttons };
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.error('telegram:', res.status, await res.text());
  } catch (err) {
    console.error('telegram:', err && err.name ? err.name : 'error');
  }
}

// Tells Telegram the button press was received, so the client stops its
// spinner. Purely cosmetic, so a failure is ignored.
async function answerCallback(env, callbackId) {
  if (!env.TELEGRAM_BOT_TOKEN || !callbackId) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackId }),
    });
  } catch (err) { /* the spinner timing out is harmless */ }
}

// Fire-and-forget, like sendTelegram: an invoice that fails to send must
// never fail the order. The caption carries the order summary, so the rep
// sees what it is without opening the file — one Telegram call per
// recipient instead of two.
//
// Returns what actually happened instead of swallowing it. A blocked bot, a
// wrong chat id or a rate limit used to look exactly like success: the order
// went through, no PDF existed, and nothing said so (P-2). `skipped` means
// nothing could have been sent (no token / no chat id) and is deliberately
// distinct from `failed`, because local dev must not raise alarms.
async function sendDocument(env, chatId, bytes, filename, caption) {
  if (!chatId) return { ok: false, skipped: true, reason: 'no chat id' };
  if (!env.TELEGRAM_BOT_TOKEN) {
    // Same reasoning as sendChatMessage: local runs have no token, and a
    // silently dropped document makes a demo read as though nothing was
    // sent. Say what would have gone out, and how big it was.
    console.log(`telegram(skip) ${chatId}: [document] ${filename} (${bytes.length} bytes)`);
    return { ok: false, skipped: true, reason: 'no bot token' };
  }
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    if (caption) form.append('caption', caption);
    form.append('document', new Blob([bytes], { type: 'application/pdf' }), filename);
    // No Content-Type header: the runtime sets the multipart boundary.
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: 'POST', body: form,
    });
    if (!res.ok) {
      console.error('telegram document:', res.status, await res.text());
      return { ok: false, status: res.status, reason: `Telegram refused it (HTTP ${res.status})` };
    }
    return { ok: true };
  } catch (err) {
    const reason = err && err.name ? err.name : 'error';
    console.error('telegram document:', reason);
    return { ok: false, reason };
  }
}

// @Lacremeuyobot's own id. It sits inside the bot token, so a mistyped env
// var can land it in a recipient list, and every send to it fails. Filtered
// out of the fan-out below rather than trusted not to be configured.
const TELEGRAM_BOT_SELF_ID = '9049885698';

// Spec §7.1a: invoices go to TELEGRAM_INVOICE_CHAT_IDS — never to the
// upload-alert chat. The owner's own chats are added too, since the owner
// reviews pending prices; the two lists are usually overlapping (the owner
// IS the operator), hence the dedupe: one PDF per chat, not one per list.
async function invoiceRecipients(env) {
  const staff = await loadStaff(env);
  return [...new Set([
    ...staff.map(s => s.chat_id),
    ...parseInvoiceChatIds(env.TELEGRAM_INVOICE_CHAT_IDS),
    ...parseInvoiceChatIds(env.TELEGRAM_OWNER_CHAT_IDS),
  // A row without a usable id, or the bot itself, would be a send that always
  // fails; drop both before the cap rather than spending a slot on them.
  ])].filter(id => id && String(id) !== TELEGRAM_BOT_SELF_ID).slice(0, 20);
}

// ---------- staff roster ----------
//
// A rep sends /join, the bot hands back their chat id, the owner runs
// /approve <id> <name>, and from then on every order is sent to them. Which
// rep actually works an order is a round robin over the roster, so two reps
// do not both start the same order while a third sits idle.

const STAFF_ROTATION_KEY = 'staff_rotation';
const MAX_STAFF = 20;          // matches the invoice fan-out cap
const MAX_STAFF_NAME = 40;
const STAFF_ID_RE = /^-?\d{5,20}$/;

// Never throws: a broken roster must not stop an order being taken. Losing it
// costs the assignee label and the extra recipients, not the sale.
async function loadStaff(env) {
  try {
    const { results } = await env.DB.prepare(
      'SELECT chat_id, name FROM staff WHERE active = 1 ORDER BY added_at, chat_id'
    ).all();
    return results || [];
  } catch (err) {
    console.error(`staff: load failed (${err && err.name ? err.name : 'error'})`);
    return [];
  }
}

// The counter lives in D1 `settings` rather than memory because isolates do
// not share state and are recycled freely - D1 is the only thing here that is
// both shared and durable. The read-then-write is not atomic, which costs at
// worst two simultaneous orders landing on the same rep; not worth a
// transaction to avoid.
async function nextAssignee(env) {
  const staff = await loadStaff(env);
  if (!staff.length) return null;
  let idx = 0;
  try {
    const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?')
      .bind(STAFF_ROTATION_KEY).first();
    idx = Math.abs(parseInt(row && row.value, 10) || 0);
    const next = String((idx + 1) % staff.length);
    await env.DB.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = ?'
    ).bind(STAFF_ROTATION_KEY, next, next).run();
  } catch (err) {
    // Rotation is a nicety: assignment still happens, just always to the
    // first rep, which is a fair outcome when the counter is unavailable.
    console.error(`staff: rotation failed (${err && err.name ? err.name : 'error'})`);
  }
  return staff[idx % staff.length];
}


// The invoice reached nobody. Post the summary to the upload-alert chat so
// the order is not invisible — that chat has a human on the end of it and is
// configured separately from the invoice list on purpose, so it is exactly
// the right place to report that the invoice list is broken. Best effort:
// if this fails too, the log is the only trace left.
async function alertInvoiceUndelivered(env, order, caption, reason) {
  const chatId = env.TELEGRAM_CHAT_ID;
  const orderNo = (order && order.order_number) || 'unknown order';
  if (!chatId) {
    console.error(`invoice: ${orderNo} undelivered (${reason}) and TELEGRAM_CHAT_ID is unset`);
    return;
  }
  const text = [
    `INVOICE NOT DELIVERED - ${orderNo}`,
    `Reason: ${reason}.`,
    caption ? `\n${caption}` : null,
    '\nThe order itself is logged and safe. Forward it by hand, or fix the recipient list.',
  ].filter(Boolean).join('\n');
  await sendChatMessage(env, chatId, text);
}

// Local layout work only: when the environment sets this, the development
// placeholder business details are printed instead of blanked, so the
// invoice can be eyeballed before the owner supplies real values.
//
// Gated on BOTH the flag and a development environment. The deployed Worker
// has ENVIRONMENT=production (wrangler.toml [vars]), so setting the flag by
// mistake still cannot produce a placeholder invoice in production. An
// unset ENVIRONMENT is treated as production, not development.
export const allowPlaceholderSettings = (env) =>
  !!(env && env.ENVIRONMENT === 'development' && env.ALLOW_PLACEHOLDER_SETTINGS === 'true');

async function sendInvoiceToCompany(env, order, caption) {
  const ids = await invoiceRecipients(env);
  if (!ids.length) {
    // Was a silent return: the order succeeded and no invoice existed
    // anywhere. Now the operator is told (P-2 / B-2).
    return alertInvoiceUndelivered(
      env, order, caption,
      'neither TELEGRAM_INVOICE_CHAT_IDS nor TELEGRAM_OWNER_CHAT_IDS is set'
    );
  }

  let bytes;
  try {
    // Business details come from D1 `settings`, not the constants (P-3).
    // loadSettings never throws; a failed read falls back to the defaults,
    // which resolveSettings then blanks where they are placeholders.
    const settings = await loadSettings(env);
    bytes = renderInvoice({ ...order, settings, allowPlaceholders: allowPlaceholderSettings(env) });
  } catch (err) {
    // Same class of failure: the order is fine, the document is not.
    return alertInvoiceUndelivered(env, order, caption, `PDF render failed (${err && err.name ? err.name : 'error'})`);
  }

  const filename = `LaCreme-Invoice-${order.order_number}.pdf`;
  return Promise.all(ids.map(id => sendDocument(env, id, bytes, filename, caption)))
    .then(results => {
      const delivered = results.filter(r => r.ok).length;
      if (delivered === ids.length) return;
      if (delivered) {
        // Partial delivery is a quieter version of the same problem: some
        // reps got the invoice and some did not. Log it, do not alarm.
        console.error(`invoice: ${order.order_number} delivered to ${delivered}/${ids.length}`);
        return;
      }
      // Nothing got through. If every attempt was skipped there is no token
      // in this environment at all and the skip log already said what would
      // have gone out — alarming here would cry wolf on every local order.
      if (results.every(r => r.skipped)) return;
      const first = results.find(r => !r.ok && !r.skipped);
      return alertInvoiceUndelivered(env, order, caption, first ? first.reason : 'all sends failed');
    });
}

/* ---------- Telegram webhook (R2.3, spec §8) ---------- */

// Telegram re-delivers an update until it receives a 2xx, so the reply has
// to be immediate and the work has to happen after it: ctx.waitUntil keeps
// the invocation alive without holding the response open. The update_id is
// what makes a re-delivery harmless — it is claimed before any work starts,
// so a duplicate can never produce a second revision.
const TG_DEDUPE_PREFIX = 'tg_update:';
const TG_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;

// Dedupe lives in `settings` rather than its own table: it is one row per
// update and D1 has no row expiry, so the arrival time doubles as the TTL
// record. Telegram's retry window is minutes, so a day is generous. A sweep
// failure is logged and ignored — it must never cost us an update.
async function claimUpdate(env, updateId) {
  const key = TG_DEDUPE_PREFIX + String(updateId);
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  ).bind(key, new Date().toISOString()).run();
  const fresh = !!(res.meta && res.meta.changes);
  if (fresh) {
    try {
      await env.DB.prepare(
        "DELETE FROM settings WHERE key LIKE 'tg_update:%' AND value < ?"
      ).bind(new Date(Date.now() - TG_DEDUPE_TTL_MS).toISOString()).run();
    } catch (err) {
      console.error('bot: dedupe sweep:', err && err.name ? err.name : 'error');
    }
  }
  return fresh;
}

// A 404 with no detail, for a wrong path and a wrong secret alike: the two
// must be indistinguishable, or the path becomes an oracle for guessing the
// secret (spec §8).
const webhookMiss = () => new Response('Not found', { status: 404 });

async function handleTelegramWebhook(request, env, ctx, provided) {
  // No secret configured means no webhook. Accepting the path anyway would
  // leave an unauthenticated write endpoint on the Worker.
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    console.error('bot: TELEGRAM_WEBHOOK_SECRET is not set');
    return webhookMiss();
  }
  if (!(await safeEqual(env.TELEGRAM_WEBHOOK_SECRET, provided, env.TELEGRAM_WEBHOOK_SECRET))) {
    return webhookMiss();
  }

  // Read the body here, while the request is still live, then let the work
  // run detached: a slow D1 round-trip must not delay the ack.
  let raw;
  try { raw = await request.text(); } catch (err) { raw = ''; }
  ctx.waitUntil(processTelegramUpdate(env, raw));
  return new Response('OK', { status: 200 });
}

async function processTelegramUpdate(env, raw) {
  let update;
  try { update = JSON.parse(raw); } catch (err) { return; }  // not ours to interpret
  if (!update || update.update_id == null) return;

  try {
    if (!(await claimUpdate(env, update.update_id))) {
      console.log(`bot: duplicate update ${update.update_id} ignored`);
      return;
    }
    // A button press and a typed line are the same conversation, just
    // delivered in different fields.
    const cb = update.callback_query;
    const msg = update.message || update.edited_message;
    const from = cb ? cb.from : msg && msg.from;
    const chat = cb ? cb.message && cb.message.chat : msg && msg.chat;
    if (!chat || chat.id == null) return;   // service messages, channel posts

    const chatId = String(chat.id);
    const userId = String(from && from.id != null ? from.id : chatId);

    // Authorise by chat id, not by who sent it: only the roster, the invoice
    // list and the owner list may see order data. /join is the one command
    // that has to work before authorisation, or nobody could ever be added.
    const early = parseCommand(msg && msg.text);
    if (early && early.command === 'join') {
      await handleJoinRequest(env, chatId, early.args);
      return;
    }

    if (!(await invoiceRecipients(env)).includes(chatId)) {
      console.error(`bot: unauthorised chat ${chatId}`);
      // Hand them their own id here: the owner needs it to run /approve, and
      // a rep has no way to look it up from inside Telegram.
      await sendChatMessage(env, chatId, [
        'This bot is not authorised to discuss orders here.',
        '',
        `Your chat id: ${chatId}`,
        'Send /join to request access.',
      ].join('\n'));
      return;
    }

    if (cb) {
      await answerCallback(env, cb.id);
      await handleBotCallback(env, chatId, userId, String(cb.data || ''));
      return;
    }
    if (!msg) return;
    await handleBotMessage(env, chatId, userId, String(msg.text || ''));
  } catch (err) {
    console.error('bot:', err && err.name ? err.name : 'error');
  }
}

/* ---------- bot conversation (R2.4, spec §8) ---------- */

// A conversation nobody finished should not sit there forever. Fifteen
// minutes is long enough to find an order number and short enough that a
// stale step never surprises the next person.
const BOT_STATE_TTL_MS = 15 * 60 * 1000;

// State is per (chat, user): two admins working in the same group chat each
// get their own step, so one cannot move the other's conversation along.
async function getBotState(env, chatId, userId) {
  const row = await env.DB.prepare(
    'SELECT * FROM bot_state WHERE chat_id = ? AND user_id = ?'
  ).bind(chatId, userId).first();
  if (!row) return null;
  if (Date.now() - Date.parse(row.updated_at) > BOT_STATE_TTL_MS) {
    await clearBotState(env, chatId, userId);
    return { expired: true };
  }
  return row;
}

async function setBotState(env, chatId, userId, step, orderNo, payload) {
  await env.DB.prepare(
    `INSERT INTO bot_state (chat_id, user_id, step, order_no, payload, updated_at)
     VALUES (?,?,?,?,?,?)
     ON CONFLICT(chat_id, user_id) DO UPDATE SET
       step = excluded.step,
       order_no = excluded.order_no,
       payload = excluded.payload,
       updated_at = excluded.updated_at`
  ).bind(
    chatId, userId, step, orderNo || null,
    payload ? JSON.stringify(payload) : null, new Date().toISOString()
  ).run();
}

async function clearBotState(env, chatId, userId) {
  await env.DB.prepare('DELETE FROM bot_state WHERE chat_id = ? AND user_id = ?')
    .bind(chatId, userId).run();
}

// Every price change, revision and approval is recorded with the human who
// made it. Written inside the same D1 batch as the change itself, so a
// change without its audit row cannot commit.
function auditStatement(env, entry) {
  return env.DB.prepare(
    `INSERT INTO audit_log
       (at, actor_chat, actor_user, action, order_number, item_key, old_value, new_value, detail)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).bind(
    new Date().toISOString(), entry.chatId || null, entry.userId || null, entry.action,
    entry.orderNumber || null, entry.itemKey || null,
    entry.oldValue == null ? null : String(entry.oldValue),
    entry.newValue == null ? null : String(entry.newValue),
    entry.detail ? JSON.stringify(entry.detail) : null
  );
}

const HELP_TEXT = [
  'Commands:',
  '/editinvoice - set a price on an order',
  '/approve - mark a priced invoice final',
  '/price - catalogue prices, pick a category',
  '/updateprice - change a catalogue price (owner; or tap a line in /price)',
  '/staff - who gets orders',
  '/cancel - abandon what you were doing',
].join('\n');

async function loadOrder(env, orderNumber) {
  return env.DB.prepare('SELECT * FROM orders WHERE order_number = ?').bind(orderNumber).first();
}

// Shows the order's lines and parks the conversation in the 'edit' step.
async function showOrderForEdit(env, chatId, userId, orderNumber) {
  const order = await loadOrder(env, orderNumber);
  if (!order) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `No order ${orderNumber}. Send /editinvoice to try another.`);
  }
  const lines = parseStoredLines(order);
  const { unpriced } = summariseLines(lines);
  const note = order.price_status === 'approved'
    ? '\n\nThis invoice is approved. Changing a price bumps the version and it must be approved again.'
    : '';
  await setBotState(env, chatId, userId, 'edit', order.order_number, null);
  return sendChatMessage(env, chatId, [
    `Order ${order.order_number} - ${order.name || 'no name'}`,
    `${order.price_status}${unpriced ? `, ${unpriced} unpriced` : ''}`,
    '',
    formatLines(lines),
    '',
    'Reply with the line and its price, e.g. 2 = 4500, or 2 = - to mark it unpriced.',
  ].join('\n') + note);
}

// ---------- staff commands ----------

// /join works before authorisation - it is how someone gets authorised. The
// chat id is echoed back because it is the one thing the owner needs and the
// rep has no way to look it up from inside Telegram.
async function handleJoinRequest(env, chatId, args) {
  const name = String(args || '').trim().slice(0, MAX_STAFF_NAME);
  if (!STAFF_ID_RE.test(String(chatId))) {
    return sendChatMessage(env, chatId, 'This chat cannot be added to the roster.');
  }
  const already = (await loadStaff(env)).find(s => String(s.chat_id) === String(chatId));
  if (already) {
    return sendChatMessage(env, chatId,
      'You are already on the roster as ' + already.name + '. Orders are sent to you here.');
  }
  // The owner approves requests — asking to join their own roster is a
  // misunderstanding, not a request. Answer it where it was asked instead
  // of forwarding it to themselves.
  if (isOwnerChat(env, chatId)) {
    return sendChatMessage(env, chatId,
      'You are the owner — no approval needed.\n\nYour chat id: ' + chatId +
      '\nNew orders already reach you here.');
  }

  const owners = parseInvoiceChatIds(env.TELEGRAM_OWNER_CHAT_IDS)
    .filter(id => String(id) !== TELEGRAM_BOT_SELF_ID);
  if (!owners.length) {
    // No owner configured means nobody can approve, so say so plainly rather
    // than promising a notification that will never arrive.
    return sendChatMessage(env, chatId,
      'Your chat id: ' + chatId + '\nAn owner must be set in TELEGRAM_OWNER_CHAT_IDS before a rep can be approved.');
  }

  const ask = [
    'New staff request.',
    '',
    'Chat id: ' + chatId,
    'Name given: ' + (name || '(none)'),
    '',
    'Approve with: /approve ' + chatId + ' ' + (name || '<name>'),
  ].join('\n');
  for (const owner of owners) await sendChatMessage(env, owner, ask);

  return sendChatMessage(env, chatId, [
    'Request sent to the owner.',
    '',
    'Your chat id: ' + chatId,
    name ? 'Your name: ' + name : 'Send /join <your name> if you want it recorded.',
  ].join('\n'));
}

// /approve is overloaded on purpose: an order number approves an invoice, a
// chat id plus a name adds a rep. An order number always carries a '-' after
// the date (20261109-131600456-TB) and a chat id never does, so
// parseOrderNumber decides which one the operator meant.
async function approveStaff(env, chatId, staffChatId, rawName) {
  if (!isOwnerChat(env, chatId)) {
    return sendChatMessage(env, chatId, 'Only the owner can add staff.');
  }
  const name = String(rawName || '').trim().slice(0, MAX_STAFF_NAME);
  if (!name) return sendChatMessage(env, chatId, 'Give them a name: /approve <chat_id> <name>');

  // Approving yourself adds a duplicate identity, not a rep: you are
  // already the owner, and every order already reaches you here.
  if (String(staffChatId) === String(chatId)) {
    return sendChatMessage(env, chatId,
      'That is your own chat id — you are already the owner. Give the rep\'s chat id instead: /approve <chat_id> <name>');
  }
  // An owner chat on the roster would receive every order twice (once as
  // staff, once as owner) and could approve its own join request.
  if (isOwnerChat(env, staffChatId)) {
    return sendChatMessage(env, chatId,
      staffChatId + ' is an owner chat — owners already get every order, no approval needed.');
  }
  const roster = await loadStaff(env);
  const known = roster.find(s => String(s.chat_id) === String(staffChatId));
  if (known) {
    return sendChatMessage(env, chatId,
      known.name + ' (' + staffChatId + ') is already on the roster. To rename them, run /approve ' + staffChatId + ' <new name>.');
  }
  if (roster.length >= MAX_STAFF) {
    return sendChatMessage(env, chatId,
      'The roster is full (' + MAX_STAFF + '). Remove someone with /remove <chat_id> first.');
  }

  try {
    await env.DB.prepare(
      'INSERT INTO staff (chat_id, name, active, added_at, added_by) VALUES (?, ?, 1, ?, ?) ' +
      'ON CONFLICT(chat_id) DO UPDATE SET name = ?, active = 1'
    ).bind(String(staffChatId), name, new Date().toISOString(), String(chatId), name).run();
  } catch (err) {
    console.error('staff: approve failed (' + (err && err.name ? err.name : 'error') + ')');
    // The most likely cause by far is that schema-staff.sql has not been
    // applied yet, so name that rather than a generic failure.
    return sendChatMessage(env, chatId, 'Could not save that. Has worker/schema-staff.sql been applied?');
  }

  await sendChatMessage(env, staffChatId,
    'You have been added to the roster as ' + name + '. Orders will be sent to you here.');
  return sendChatMessage(env, chatId,
    name + ' (' + staffChatId + ') is on the roster. Every new order is sent to them, and the rotation now names them.');
}

async function removeStaff(env, chatId, rawId) {
  if (!isOwnerChat(env, chatId)) {
    return sendChatMessage(env, chatId, 'Only the owner can remove staff.');
  }
  const id = String(rawId || '').trim();
  if (!STAFF_ID_RE.test(id)) return sendChatMessage(env, chatId, 'Give a chat id: /remove <chat_id>');
  try {
    const res = await env.DB.prepare('UPDATE staff SET active = 0 WHERE chat_id = ?').bind(id).run();
    const changed = res && res.meta ? res.meta.changes : 0;
    return sendChatMessage(env, chatId, changed
      ? id + ' is off the roster. Their past orders keep their name on them.'
      : id + ' was not on the roster.');
  } catch (err) {
    console.error('staff: remove failed (' + (err && err.name ? err.name : 'error') + ')');
    return sendChatMessage(env, chatId, 'Could not remove that.');
  }
}

async function showStaff(env, chatId) {
  const roster = await loadStaff(env);
  if (!roster.length) {
    return sendChatMessage(env, chatId,
      'No staff on the roster yet. A rep sends /join, then you run /approve <chat_id> <name>.');
  }
  return sendChatMessage(env, chatId, [
    'On the roster:',
    '',
    ...roster.map((s, i) => (i + 1) + '. ' + s.name + ' - ' + s.chat_id),
    '',
    'New orders are shared out in that order, one each.',
  ].join('\n'));
}

async function handleBotMessage(env, chatId, userId, text) {
  const cmd = parseCommand(text);

  if (cmd) {
    if (cmd.command === 'cancel') {
      await clearBotState(env, chatId, userId);
      return sendChatMessage(env, chatId, 'Cancelled. Nothing was changed.');
    }
    // 'edit-invoice' is the retired spelling, kept so old muscle memory
    // still works; the help text only advertises /editinvoice.
    if (cmd.command === 'editinvoice' || cmd.command === 'edit-invoice') {
      const no = cmd.args ? parseOrderNumber(cmd.args) : null;
      if (cmd.args && !no) return sendChatMessage(env, chatId, 'That does not look like an order number.');
      if (no) return showOrderForEdit(env, chatId, userId, no);
      await setBotState(env, chatId, userId, 'order', null, null);
      return sendChatMessage(env, chatId, 'Which order? Send the order number, e.g. 20261109-131600456-TB.');
    }
    if (cmd.command === 'approve') {
      // /approve <chat_id> <name> adds a rep; /approve <order number> runs the
      // invoice flow below. The staff branch is tested first and decided by
      // shape alone: digits plus a name can only be a chat id (a bare order
      // number never has a space after it). parseOrderNumber must NOT be the
      // test here — its shape accepts bare digits, which would send every
      // numeric chat id down the invoice path instead.
      const staffArg = /^(-?\d{5,20})\s+(.+)$/.exec(String(cmd.args || '').trim());
      if (staffArg) {
        return approveStaff(env, chatId, staffArg[1], staffArg[2]);
      }
      const no = cmd.args ? parseOrderNumber(cmd.args) : null;
      if (cmd.args && !no) return sendChatMessage(env, chatId, 'That does not look like an order number.');
      if (no) return startApprove(env, chatId, userId, no);
      await setBotState(env, chatId, userId, 'approve', null, null);
      return sendChatMessage(env, chatId, 'Which order? Send the order number to approve it.');
    }
    // /price is the same command spelled the way people type it.
    if (cmd.command === 'prices' || cmd.command === 'price') {
      return showCatalogue(env, chatId, cmd.args);
    }
    // Same retired-spelling deal as edit-invoice above.
    if (cmd.command === 'updateprice' || cmd.command === 'update-price') {
      // Owner-only (spec §8). The invoice tier may price one order; only the
      // owner may change what every future order costs.
      if (!isOwnerChat(env, chatId)) {
        return sendChatMessage(env, chatId, 'Only the owner can change catalogue prices.');
      }
      return startUpdatePrice(env, chatId, userId, cmd.args);
    }
    if (cmd.command === 'staff') {
      return showStaff(env, chatId);
    }
    if (cmd.command === 'remove') {
      return removeStaff(env, chatId, cmd.args);
    }
    return sendChatMessage(env, chatId, HELP_TEXT);
  }

  const state = await getBotState(env, chatId, userId);
  if (state && state.expired) {
    return sendChatMessage(env, chatId, 'That request timed out after 15 minutes. Send /editinvoice to start again.');
  }
  if (!state) return sendChatMessage(env, chatId, HELP_TEXT);

  if (state.step === 'order' || state.step === 'approve') {
    const no = parseOrderNumber(text);
    if (!no) return sendChatMessage(env, chatId, 'Send the order number, e.g. 20261109-131600456-TB.');
    return state.step === 'order'
      ? showOrderForEdit(env, chatId, userId, no)
      : startApprove(env, chatId, userId, no);
  }

  if (state.step === 'edit') {
    return proposePrice(env, chatId, userId, state, text);
  }

  if (state.step === 'price') {
    return applyCataloguePrice(env, chatId, userId, state, text);
  }

  if (state.step === 'confirm') {
    return sendChatMessage(env, chatId, 'Press one of the buttons on the confirmation above, or send /cancel.');
  }
  return sendChatMessage(env, chatId, HELP_TEXT);
}

// Turns "2 = 4500" into a confirmation card. Nothing is written here — that
// is the whole point of the extra step.
// R3.4. Prices the cake lines of a cake order from the catalogue row for
// this exact spec. Returns null when there is nothing to price: no
// catalogue row, a non-cake order, or a malformed spec key. Throws only on
// a D1 failure, which the caller treats as "still unpriced".
//
// Only lines the site marked as cake lines are touched, and the caller has
// already blanked every line's price — so a failed read leaves the cake
// pending rather than charging whatever the request claimed.
async function priceCakeFromCatalogue(env, lines, specKey) {
  if (!Array.isArray(lines) || !lines.some(l => l && l.cake)) return null;

  // The same key /editinvoice's "Save price" writes, built by the one
  // helper that owns that format — not re-derived here.
  const key = catalogueKeyFor({ order_type: 'Cake', spec_key: specKey }, null);
  // Long keys cannot exist: the site clips specKey to 200 chars.
  if (!key || key.length > 210) return null;

  const row = await env.DB.prepare(
    'SELECT price FROM product_prices WHERE item_key = ?'
  ).bind(key).first();
  const price = row && Number(row.price);
  if (!Number.isFinite(price) || price <= 0) return null;

  return lines.map(l => (l && l.cake ? { ...l, p: price } : l));
}

// Prints the catalogue as "key  NGN x" so the owner can copy a key straight
// into /updateprice. One category at a time: cake keys accumulate (one per
// distinct spec), so a single flat list would eventually outgrow a Telegram
// message. MAX_CATALOGUE_LINES caps even that, since a category can grow too.
const MAX_CATALOGUE_LINES = 40;

// R3.4c/R3.4d. A menu line is priced from the catalogue row its own
// description names — the same text the invoice prints — never from the
// key or the price the request carried. A tampered body can therefore
// only choose which catalogue item it is ordering, not what that item
// costs: the description and the price always describe the same row.
//
// Matching is by label words, and the label must be a PREFIX of the
// description: "Afang Soup - 10L" matches "Afang Soup, 10L, Goat meat",
// but "Beef" does not — the protein at the end of a soup line must never
// price it as a portion of beef. The most specific row wins (the one with
// the most label words), so "Afang Soup - 10L" beats a hypothetical
// "Afang Soup". No match, or a tie between equally specific rows, leaves
// the line pending — an ambiguous description is never guessed at.
//
// Cake rows are excluded: cake lines are priced by spec key above, and a
// cake row's label is a whole invoice description, which would otherwise
// be a very broad match.
function labelWords(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function priceForDescription(description, rows) {
  const words = labelWords(description);
  if (!words.length) return null;
  let best = null;
  let bestWords = 0;
  let tied = false;
  for (const row of rows) {
    const label = labelWords(row.label);
    if (!label.length || label.length > words.length) continue;
    let fits = true;
    for (let i = 0; i < label.length; i++) {
      if (label[i] !== words[i]) { fits = false; break; }
    }
    if (!fits) continue;
    const price = Number(row.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (label.length > bestWords) {
      best = price;
      bestWords = label.length;
      tied = false;
    } else if (label.length === bestWords) {
      tied = true;
    }
  }
  return tied ? null : best;
}

// Returns the lines with every non-cake line priced from the catalogue or
// left at p: null. Throws only on a D1 failure; the caller has already
// blanked the prices, so a failure leaves the order pending.
async function priceMenuLinesFromCatalogue(env, lines) {
  if (!Array.isArray(lines) || !lines.length) return null;
  const { results } = await env.DB.prepare(
    "SELECT item_key, label, price FROM product_prices WHERE category IS NULL OR category <> 'cakes'"
  ).all();
  const rows = Array.isArray(results) ? results : [];
  return lines.map(l => (l && !l.cake ? { ...l, p: priceForDescription(l.d, rows) } : l));
}

// The catalogue as the operator walks it: a category list, then that
// category's lines. The category is asked for rather than typed from memory —
// "soup" and "soups" both reach "soups", and a miss shows the list again
// instead of an error.
//
// Grouping runs in the order the query returns, which is also the order a
// button's index is resolved in on the next request, so a press lands on the
// line its number showed.
function groupCatalogue(rows) {
  const groups = [];
  const seen = new Map();
  for (const row of rows || []) {
    const name = row.category == null || row.category === ''
      ? '(uncategorised)' : String(row.category);
    let group = seen.get(name);
    if (!group) {
      group = { name, rows: [] };
      seen.set(name, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

function sendCategoryList(env, chatId, groups, heading) {
  return sendChatMessage(env, chatId, [
    heading,
    ...groups.map(g => `${g.name} - ${g.rows.length}`),
    '',
    'Pick one below to see its prices.',
  ].join('\n'), groups.map((g, i) => [{
    text: `${g.name} (${g.rows.length})`,
    callback_data: categoryCallbackData(i),
  }]));
}

async function showCatalogue(env, chatId, category) {
  const { results } = await env.DB.prepare(
    'SELECT item_key, category, price FROM product_prices ORDER BY category, item_key'
  ).all();
  const groups = groupCatalogue(results);
  if (!groups.length) {
    return sendChatMessage(env, chatId, 'The catalogue is empty. /updateprice adds the first price.');
  }

  const want = String(category || '').trim();
  if (!want) return sendCategoryList(env, chatId, groups, 'Which category?');

  const name = matchCategory(want, groups.map(g => g.name));
  const index = groups.findIndex(g => g.name === name);
  if (index < 0) {
    return sendCategoryList(env, chatId, groups, `No category "${want}" - which one?`);
  }
  return showCatalogueGroup(env, chatId, groups[index], index, isOwnerChat(env, chatId));
}

// One category's lines, numbered. The numbering is what the buttons below
// press: each only carries its number and its price, so the body stays the
// one place a long key has to fit.
function showCatalogueGroup(env, chatId, group, index, owner) {
  const shown = group.rows.slice(0, MAX_CATALOGUE_LINES);
  const lines = [
    `Catalogue - ${group.name}:`,
    '',
    ...shown.map((r, i) => `${i + 1}. ${r.item_key} - ${money(r.price)}`),
  ];
  if (group.rows.length > shown.length) {
    lines.push(`... and ${group.rows.length - shown.length} more`);
  }

  const buttons = [];
  if (owner) {
    lines.push('', 'Tap a line to set its price, or send /updateprice <key> <price>.');
    for (let i = 0; i < shown.length; i += 2) {
      buttons.push(shown.slice(i, i + 2).map((r, j) => ({
        text: `${i + j + 1}. ${money(r.price)}`,
        callback_data: itemCallbackData(index, i + j),
      })));
    }
  } else {
    lines.push('', 'Only the owner can change catalogue prices.');
  }
  return sendChatMessage(env, chatId, lines.join('\n'), buttons);
}

// A press on the catalogue: another category, or (owner only) a line whose
// new price is about to be typed. The index is resolved against the catalogue
// as it is now, so a stale press says so instead of changing another line.
async function handleCatalogueCallback(env, chatId, userId, pick) {
  const { results } = await env.DB.prepare(
    'SELECT item_key, category, price FROM product_prices ORDER BY category, item_key'
  ).all();
  const groups = groupCatalogue(results);
  const group = groups[pick.index];
  if (!group) {
    return sendChatMessage(env, chatId, 'The catalogue changed since that list was sent - send /price again.');
  }
  const owner = isOwnerChat(env, chatId);
  if (pick.pick === 'category') {
    return showCatalogueGroup(env, chatId, group, pick.index, owner);
  }
  if (!owner) {
    return sendChatMessage(env, chatId, 'Only the owner can change catalogue prices.');
  }
  const row = group.rows[pick.row];
  if (!row) {
    return sendChatMessage(env, chatId, 'That line is no longer in the catalogue - send /price again.');
  }

  await setBotState(env, chatId, userId, 'price', null, { itemKey: row.item_key });
  return sendChatMessage(env, chatId, [
    `${row.item_key} - ${group.name}`,
    `Current price: ${money(row.price)}`,
    '',
    'Send the new price, e.g. 62000.',
    'Send /cancel to leave it unchanged.',
  ].join('\n'));
}

// The key a tap parked in the conversation, if any: after a press the step is
// only waiting for a number, where a typed /updateprice carries both parts.
function cataloguePickFrom(state) {
  if (!state || !state.payload) return null;
  try {
    const payload = JSON.parse(state.payload);
    return payload && payload.itemKey ? payload : null;
  } catch (err) {
    return null;
  }
}

// R3.3. With a complete command this is one message; without it, the bot
// shows the catalogue and waits, so the owner can read the keys first.
async function startUpdatePrice(env, chatId, userId, args) {
  const parsed = parseUpdatePrice(args);
  if (parsed.error) {
    // The typed form is optional. Park the step, then show the catalogue so
    // the owner can tap the line instead of having to know its key.
    await setBotState(env, chatId, userId, 'price', null, null);
    return showCatalogue(env, chatId);
  }
  return applyCataloguePrice(env, chatId, userId, null, parsed);
}

// `state` is the parked conversation, `preset` a command we already parsed.
// The key must already exist: a typo that silently creates 'afng:10L' would
// leave the real price unchanged and look like it worked.
async function applyCataloguePrice(env, chatId, userId, state, input) {
  // Re-check on the parked step too: a chat removed from the owner list
  // mid-conversation loses the right with it.
  if (!isOwnerChat(env, chatId)) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, 'Only the owner can change catalogue prices.');
  }

  // Two input shapes: the whole "key price" command when it was typed, or a
  // bare price after a tap on a catalogue line, where the key came from the
  // button that was pressed.
  const picked = cataloguePickFrom(state);
  // A typed "key price" is honoured even while a tapped line is parked: the
  // operator said which key they meant. Only a bare number is read as the
  // price for the tapped line.
  const typed = picked ? String(input || '').trim().split(/\s+/) : [];
  let parsed;
  if (picked && typed.length === 1) {
    const priceOnly = parsePriceEntry(`1 = ${String(input || '').trim()}`);
    if (priceOnly.error) {
      return sendChatMessage(env, chatId,
        `Send just the new price, e.g. 62000. /cancel leaves it unchanged.`);
    }
    if (priceOnly.price === null) {
      return sendChatMessage(env, chatId, 'A catalogue price cannot be cleared - send a number instead.');
    }
    parsed = { itemKey: picked.itemKey, price: priceOnly.price };
  } else {
    parsed = typeof input === 'string' ? parseUpdatePrice(input) : input;
    if (parsed.error) return sendChatMessage(env, chatId, parsed.error);
  }

  const row = await env.DB.prepare(
    'SELECT item_key, label, price FROM product_prices WHERE item_key = ?'
  ).bind(parsed.itemKey).first();
  if (!row) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId,
      `No catalogue item "${parsed.itemKey}". /prices lists the exact keys - nothing was changed.`);
  }
  if (row.price === parsed.price) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `${row.label} is already ${money(row.price)}. Nothing to change.`);
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('UPDATE product_prices SET price = ?, updated_at = ? WHERE item_key = ?')
      .bind(parsed.price, now, row.item_key),
    auditStatement(env, {
      chatId, userId, orderNumber: null, itemKey: row.item_key,
      action: 'catalogue-price', oldValue: String(row.price), newValue: String(parsed.price),
      detail: { label: row.label },
    }),
  ]);
  await clearBotState(env, chatId, userId);
  return sendChatMessage(env, chatId, [
    `${row.label}: ${money(row.price)} -> ${money(parsed.price)}`,
    'Live on the site now - open tabs pick it up when they next check.',
  ].join('\n'));
}

async function proposePrice(env, chatId, userId, state, text) {
  const parsed = parsePriceEntry(text);
  if (parsed.error) return sendChatMessage(env, chatId, parsed.error);

  const order = await loadOrder(env, state.order_no);
  if (!order) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `No order ${state.order_no}.`);
  }
  const lines = parseStoredLines(order);
  const index = parsed.index - 1;
  if (index < 0 || index >= lines.length) {
    return sendChatMessage(env, chatId, `There is no line ${parsed.index}. This order has ${lines.length}.`);
  }

  const line = lines[index];
  if (line.p === parsed.price) {
    return sendChatMessage(env, chatId, `Line ${parsed.index} is already ${parsed.price === null ? 'unpriced' : money(parsed.price)}. Nothing to change.`);
  }

  // Preview the total the same way the write will compute it: swap the
  // line, then let the one shared helper decide what the order is worth.
  const preview = lines.map((l, i) => (i === index ? { ...l, p: parsed.price } : l));
  const summary = summariseLines(preview);

  const key = catalogueKeyFor(order, line);
  const quote = newQuoteId();
  await setBotState(env, chatId, userId, 'confirm', order.order_number, {
    kind: 'price', quote, index, oldP: line.p, newP: parsed.price, catalogueKey: key,
    wasApproved: order.price_status === 'approved',
  });

  const buttons = [];
  // Only a line with a catalogue key gets the "remember it everywhere"
  // option: a custom or wedding cake has none, so its quote can never
  // become the standing price for that spec.
  if (key && parsed.price !== null) {
    buttons.push({ text: 'Save price (also for future orders)', callback_data: callbackData('save', quote) });
  }
  buttons.push({ text: 'This order only', callback_data: callbackData('once', quote) });
  buttons.push({ text: 'Cancel', callback_data: callbackData('cancel', quote) });

  return sendChatMessage(env, chatId, formatPriceCard({
    orderNo: order.order_number, index, line,
    oldP: line.p, newP: parsed.price,
    newTotal: summary.unpriced === lines.length ? 'price on request' : money(summary.total),
    unpriced: summary.unpriced,
    catalogue: !!key,
  }), [buttons]);
}

async function startApprove(env, chatId, userId, orderNumber) {
  const order = await loadOrder(env, orderNumber);
  if (!order) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `No order ${orderNumber}.`);
  }
  if (order.price_status === 'approved') {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `Order ${order.order_number} is already approved.`);
  }

  const lines = parseStoredLines(order);
  const summary = summariseLines(lines);
  // Recounted from the lines themselves, not trusted from price_status:
  // an invoice must never go out final while a line is still unpriced.
  const unpriced = lines.map((l, i) => (l.p === null ? i + 1 : null)).filter(Boolean);

  if (unpriced.length) {
    await clearBotState(env, chatId, userId);
    await auditStatement(env, {
      chatId, userId, action: 'approve-refused', orderNumber: order.order_number,
      detail: { reason: 'unpriced-lines', lines: unpriced },
    }).run().catch(err => console.error('audit:', err && err.name ? err.name : 'error'));
    return sendChatMessage(env, chatId, formatApproveCard({
      orderNo: order.order_number, total: 'price on request', version: (Number(order.revised) || 0) + 1, unpriced,
    }));
  }

  const quote = newQuoteId();
  await setBotState(env, chatId, userId, 'confirm', order.order_number, {
    kind: 'approve', quote, version: (Number(order.revised) || 0) + 1, revised: Number(order.revised) || 0,
  });
  return sendChatMessage(env, chatId, formatApproveCard({
    orderNo: order.order_number, total: money(summary.total),
    version: (Number(order.revised) || 0) + 1, unpriced: [],
  }), [[
    { text: 'Approve and send', callback_data: callbackData('approve', quote) },
    { text: 'Cancel', callback_data: callbackData('cancel', quote) },
  ]]);
}

async function handleBotCallback(env, chatId, userId, data) {
  // The catalogue picker keeps no conversation state of its own, so it is
  // answered before the confirmation card's state check below.
  const pick = parseCatalogueCallback(data);
  if (pick) return handleCatalogueCallback(env, chatId, userId, pick);

  const pressed = parseCallbackData(data);
  if (!pressed) return;

  const state = await getBotState(env, chatId, userId);
  const nothing = 'That button has expired or does not belong to this conversation. Send /editinvoice to start again.';
  if (!state || state.expired || state.step !== 'confirm' || !state.payload) {
    return sendChatMessage(env, chatId, nothing);
  }
  let payload;
  try { payload = JSON.parse(state.payload); } catch (err) { return sendChatMessage(env, chatId, nothing); }
  // The quote id ties the press to the card it came from, so an old
  // "Save price" cannot apply a newer, different amount.
  if (payload.quote !== pressed.quote) return sendChatMessage(env, chatId, nothing);

  if (pressed.scope === 'cancel') {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, 'Cancelled. Nothing was changed.');
  }
  if (payload.kind === 'approve') return applyApprove(env, chatId, userId, state.order_no, payload);
  return applyPrice(env, chatId, userId, state.order_no, payload, pressed.scope);
}

async function applyPrice(env, chatId, userId, orderNumber, payload, scope) {
  const order = await loadOrder(env, orderNumber);
  if (!order) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `No order ${orderNumber}.`);
  }
  const lines = parseStoredLines(order);
  const index = payload.index;
  if (index < 0 || index >= lines.length || lines[index].p !== payload.oldP) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, 'That order changed while you were confirming. Nothing was saved - send /editinvoice to start again.');
  }

  let written = payload.newP;
  const line = lines[index];
  let writeScope = scope;
  let scopeNote = '';
  // A cleared price cannot go into the catalogue (price is NOT NULL) and
  // has no business changing what future orders cost anyway.
  if (writeScope === 'save' && written === null) {
    writeScope = 'once';
    scopeNote = '\nCatalogue left unchanged - a cleared price is not a standing price.';
  }
  const catalogueKey = writeScope === 'save' ? payload.catalogueKey : null;
  if (writeScope === 'save' && !catalogueKey) {
    writeScope = 'once';
    scopeNote = '\nCatalogue left unchanged - this line has no catalogue key.';
  }

  const next = lines.map((l, i) => (i === index ? { ...l, p: written } : l));
  const linesJson = JSON.stringify(next);
  const summary = summariseLines(next);
  const oldRevised = Number(order.revised) || 0;
  const newRevised = oldRevised + 1;
  const version = newRevised + 1;
  const newStatus = summary.allPriced ? 'priced' : 'pending';
  const now = new Date().toISOString();

  const statements = [
    // Optimistic guard: if the revision moved under us, this matches nothing
    // and the version insert below collides on UNIQUE(order_number, version),
    // so the whole batch rolls back rather than half-applying.
    env.DB.prepare(
      'UPDATE orders SET lines_json = ?, revised = ?, price_status = ? WHERE order_number = ? AND revised = ?'
    ).bind(linesJson, newRevised, newStatus, order.order_number, oldRevised),
    env.DB.prepare(
      `INSERT INTO invoice_versions (order_number, version, created_at, lines_json, total, reason, actor)
       VALUES (?,?,?,?,?,'order-price',?)`
    ).bind(order.order_number, version, now, linesJson, summary.total, `tg:${userId}`),
    auditStatement(env, {
      chatId, userId, orderNumber: order.order_number, itemKey: catalogueKey,
      action: written === null ? 'price-clear' : 'price-set',
      oldValue: payload.oldP, newValue: written,
      detail: { scope: writeScope, version, line: index + 1, description: line.d, wasApproved: !!payload.wasApproved },
    }),
  ];
  if (catalogueKey) {
    statements.push(env.DB.prepare(
      `INSERT INTO product_prices (item_key, category, label, price, updated_at)
       VALUES (?, 'cakes', ?, ?, ?)
       ON CONFLICT(item_key) DO UPDATE SET
         price = excluded.price, label = excluded.label, updated_at = excluded.updated_at`
    ).bind(catalogueKey, catalogueLabel(order, line), written, now));
  }

  try {
    const results = await env.DB.batch(statements);
    if (!results || !results[0] || !results[0].meta || !results[0].meta.changes) {
      await clearBotState(env, chatId, userId);
      return sendChatMessage(env, chatId, 'That order changed while you were confirming. Nothing was saved.');
    }
  } catch (err) {
    await clearBotState(env, chatId, userId);
    console.error('bot price write:', err && err.name ? err.name : 'error');
    return sendChatMessage(env, chatId, 'Could not save the price - the invoice changed or the database refused it. Nothing was saved.');
  }

  await clearBotState(env, chatId, userId);

  // The revised document goes out to the same chats a new order does.
  const fresh = { ...order, lines_json: linesJson, revised: newRevised, price_status: newStatus };
  await sendInvoiceToCompany(env, fresh, [
    `Invoice ${order.order_number} - revised (v${version})`,
    `Line ${index + 1}: ${line.d}`,
    `${payload.oldP === null ? 'unpriced' : money(payload.oldP)} -> ${written === null ? 'unpriced' : money(written)}`,
    `Total ${summary.allPriced ? money(summary.total) : money(summary.total) + ' + unpriced lines'}`,
    `By ${userId}`,
  ].join('\n'));

  const remaining = summary.unpriced;
  return sendChatMessage(env, chatId, [
    `Saved. Order ${order.order_number} is now v${version}, ${newStatus}.`,
    catalogueKey ? `Catalogue also updated for ${catalogueKey}.` : '',
    remaining ? `${remaining} line${remaining > 1 ? 's' : ''} still unpriced - /approve will refuse until they are set.` : 'Every line is priced - /approve will finalise it.',
    payload.wasApproved ? 'It was approved before this edit, so it needs approving again.' : '',
    'The revised PDF has been sent.',
    scopeNote.trim(),
  ].filter(Boolean).join('\n'));
}

async function applyApprove(env, chatId, userId, orderNumber, payload) {
  const order = await loadOrder(env, orderNumber);
  if (!order) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, `No order ${orderNumber}.`);
  }
  const lines = parseStoredLines(order);
  const summary = summariseLines(lines);
  const unpriced = lines.map((l, i) => (l.p === null ? i + 1 : null)).filter(Boolean);

  // Re-checked at the moment of approval: the card may be a few minutes
  // old, and the order may have gained an unpriced line since.
  if (unpriced.length) {
    await clearBotState(env, chatId, userId);
    await auditStatement(env, {
      chatId, userId, action: 'approve-refused', orderNumber: order.order_number,
      detail: { reason: 'unpriced-lines', lines: unpriced },
    }).run().catch(err => console.error('audit:', err && err.name ? err.name : 'error'));
    return sendChatMessage(env, chatId, `Cannot approve: ${unpriced.length} line(s) still unpriced (${unpriced.join(', ')}).`);
  }
  if (Number(order.revised) !== payload.revised) {
    await clearBotState(env, chatId, userId);
    return sendChatMessage(env, chatId, 'That invoice was revised while you were confirming. Nothing was approved - start again.');
  }

  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE orders SET price_status = 'approved' WHERE order_number = ? AND revised = ? AND price_status <> 'approved'"
      ).bind(order.order_number, payload.revised),
      auditStatement(env, {
        chatId, userId, orderNumber: order.order_number, action: 'approve',
        oldValue: order.price_status, newValue: 'approved',
        detail: { version: payload.version, total: summary.total },
      }),
    ]);
    if (!results || !results[0] || !results[0].meta.changes) {
      await clearBotState(env, chatId, userId);
      return sendChatMessage(env, chatId, 'Nothing was approved - the order had already changed.');
    }
  } catch (err) {
    await clearBotState(env, chatId, userId);
    console.error('bot approve:', err && err.name ? err.name : 'error');
    return sendChatMessage(env, chatId, 'Could not approve - nothing was changed.');
  }

  await clearBotState(env, chatId, userId);
  await sendInvoiceToCompany(env, { ...order, price_status: 'approved' }, [
    `Invoice ${order.order_number} - APPROVED (v${payload.version})`,
    `Total ${money(summary.total)}`,
    `Approved by ${userId}`,
  ].join('\n'));
  return sendChatMessage(env, chatId, `Approved. Order ${order.order_number} v${payload.version} is final; the PDF has been sent.`);
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors } });

// Same as json(), but cacheable. Only GET /api/gallery uses it — the
// manifest changes only when you approve or reject something, so a
// minute of edge caching is safe and spares a D1 read per gallery view.
const jsonCached = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', ...cors },
  });

const clip = (v, max) => String(v == null ? '' : v).slice(0, max);

/* ---------- session tokens: "<expiry>.<hmac>" ---------- */
const enc = new TextEncoder();

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Compares via HMAC so the comparison time doesn't depend on where the
// strings first differ.
async function safeEqual(secret, a, b) {
  return (await hmac(secret, a)) === (await hmac(secret, b));
}

async function makeToken(env) {
  const exp = String(Date.now() + SESSION_TTL_MS);
  return `${exp}.${await hmac(env.SESSION_SECRET, exp)}`;
}

async function isAuthed(request, env) {
  // No secret means no way to verify anything. Encoding an unset value would
  // HMAC the literal string "undefined", so every token would verify.
  if (!env.SESSION_SECRET) return false;
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [exp, sig] = token.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(env.SESSION_SECRET, sig, await hmac(env.SESSION_SECRET, exp));
}

/* ---------- handlers ---------- */
async function handleLogin(request, env) {
  // Same fail-closed reason as isAuthed: unset secrets used to make the
  // password "undefined" a valid login.
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
    return json({ error: 'Login is not configured.' }, 503);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  await env.DB.prepare('DELETE FROM login_attempts WHERE ts < ?').bind(now - LOGIN_WINDOW_MS).run();
  const { results } = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?').bind(ip).all();
  if (results[0].n >= MAX_FAILED_LOGINS) return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  const ok = await safeEqual(env.SESSION_SECRET, String(body.password || ''), env.ADMIN_PASSWORD);
  if (!ok) {
    await env.DB.prepare('INSERT INTO login_attempts (ip, ts) VALUES (?, ?)').bind(ip, now).run();
    return json({ error: 'Incorrect password' }, 401);
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
  return json({ token: await makeToken(env), expiresInMs: SESSION_TTL_MS });
}

// The owner's cue that someone is hammering the order endpoint. Sent to the
// upload-alert chat (TELEGRAM_CHAT_ID), which is where operational noise
// already goes, not the invoice list. Plain ASCII and no emoji, per the
// parity rule in CLAUDE.md. Values come from request headers and the order
// body, so every field is clipped before it lands in a message.
function alertOrderRate(env, { ip, device, used, order }) {
  const preview = [
    `Name: ${clip(order && order.name, 60) || '(none)'}`,
    `Type: ${clip(order && order.orderType, 40) || '(none)'}`,
    `Order no: ${clip(order && order.orderNumber, 24)}`,
  ].join('\n');
  return sendTelegram(env, [
    'RATE LIMIT - order endpoint',
    `IP: ${clip(ip, 45)}`,
    `Device: ${device ? clip(device, MAX_DEVICE_ID) : '(none sent)'}`,
    `Requests this window: ${used} of ${ORDER_LIMIT} (${ORDER_WINDOW_MS / 60000} min)`,
    '',
    preview,
    '',
    env.TURNSTILE_SECRET
      ? 'The visitor was offered a challenge. Their order is still in their browser.'
      : 'WARNING: TURNSTILE_SECRET is unset, so no challenge can pass. This visitor cannot self-serve - they must use the WhatsApp link.',
  ].join('\n'));
}

async function handleCreateOrder(request, env, ctx) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const raw = await request.text();
  // Bytes, not UTF-16 code units: a name full of non-ASCII would otherwise
  // pass a 30 KB length check while sending nearer 90 KB.
  if (enc.encode(raw).length > MAX_BODY_BYTES) return json({ error: 'Too large' }, 413);
  let o;
  try { o = JSON.parse(raw); } catch (e) { return json({ error: 'Bad request' }, 400); }
  // The client sends its id in the body (config.js logOrder), because a
  // sendBeacon cannot set headers. Missing or junk ids fall back to the IP.
  const device = String((o && o.deviceId) || '').trim().slice(0, MAX_DEVICE_ID);
  if (!o || !ORDER_NO_RE.test(String(o.orderNumber || ''))) return json({ error: 'Bad order number' }, 400);

  // Per-device limit, checked before any pricing or D1 write. A resend may
  // carry a Turnstile token; a missing or unusable device id falls back to
  // the IP so a script that simply omits the field is still counted.
  //
  // Fails closed: if the counter cannot be read the order is refused rather
  // than let through unthrottled.
  const key = `order:${device || ip}`;
  let used;
  try {
    used = await rateLimited(key, env, ORDER_LIMIT, ORDER_WINDOW_MS, true);
  } catch (err) {
    console.error('order rate:', err && err.name ? err.name : 'error');
    return json({ error: 'Could not accept the order right now. Please send it on WhatsApp.' }, 503);
  }

  if (used >= ORDER_LIMIT) {
    // Over the limit, a solved challenge buys this one order. The alert fires
    // on every refusal, challenged or not, so the owner sees a flood even if
    // the spammer is never blocked.
    const passed = await verifyTurnstile(env, o.turnstileToken, ip);
    if (!passed) {
      ctx.waitUntil(alertOrderRate(env, { ip, device, used, order: o }));
      return json({
        error: 'rate_limited',
        requiresChallenge: true,
        message: "We've received many order requests from you. Please complete the check to continue.",
      }, 429);
    }
    // A passed challenge is spent like a normal order, so the counter keeps
    // moving and a solver cannot loop it for free.
    try {
      await rateLimited(key, env, ORDER_LIMIT, ORDER_WINDOW_MS, false);
    } catch (err) {
      console.error('order rate spend:', err && err.name ? err.name : 'error');
    }
  } else {
    try {
      await rateLimited(key, env, ORDER_LIMIT, ORDER_WINDOW_MS, false);
    } catch (err) {
      // Spending failed after the read succeeded: the order is within its
      // allowance, so proceed rather than drop a genuine customer's order.
      console.error('order rate spend:', err && err.name ? err.name : 'error');
    }
  }

  // Structured lines for the invoice. The items text blob above is still
  // written and still what the admin list and printReceipt render from;
  // this is the machine-readable copy the PDF needs (spec §4.1).
  const linesJson = serializeLines(o.lines);

  // Read the lines back out of the serialised copy rather than re-validating
  // the request: whatever serializeLines dropped to fit the byte ceiling is
  // then missing from the total too, so the stored figure always describes
  // the stored lines (spec §4.1).
  // It is parsed twice on purpose: `lines` is what gets PRICED below, and
  // `linesJson` must be re-serialised from it so the stored lines and the
  // stored figure describe the same order (P-4).
  let lines = JSON.parse(linesJson);

  // R3.4d. Fail closed: no line keeps a price the request carried. Every
  // line is priced below from the catalogue, or stays pending. A D1
  // failure therefore leaves the order pending instead of invoicing
  // whatever the body claimed — the client is never a price source.
  lines = lines.map(l => (l ? { ...l, p: null } : l));

  // Cake match key (spec §5.1): an opaque lookup key the site computes from
  // the cake's tiers/flavour/finish (R3.2), not something to derive twice
  // here. No key (custom, Wedding, or a multi-cake order) means unmatched.
  const specKey = o.specKey ? clip(o.specKey, 200) || null : null;

  // Order type as it will be stored, so the catalogue match can insist on a
  // cake order rather than trusting a spec key on a catering one.
  const orderType = clip(o.orderType, 40);
  const isCakeOrder = /cake/i.test(orderType);

  // R3.4: a cake whose exact spec is in the catalogue is priced here, from
  // the server's own row — never from the request. This is what makes a
  // repeat order flow straight through instead of waiting for a human. A
  // failed read leaves the line unpriced (pending), which is the safe
  // direction: never invent a price.
  let linesJsonStored = serializeLines(lines);
  if (specKey && isCakeOrder) {
    let priced = null;
    try {
      priced = await priceCakeFromCatalogue(env, lines, specKey);
    } catch (err) {
      console.error('catalogue price:', err && err.name ? err.name : 'error');
    }
    if (priced) {
      lines = priced;
      linesJsonStored = serializeLines(lines);
    }
  }

  // R3.4c: menu lines are priced from the catalogue row their description
  // names. Runs after the cake pass; the two never touch the same line.
  let menuPriced = null;
  try {
    menuPriced = await priceMenuLinesFromCatalogue(env, lines);
  } catch (err) {
    console.error('menu price:', err && err.name ? err.name : 'error');
  }
  if (menuPriced) {
    lines = menuPriced;
    linesJsonStored = serializeLines(lines);
  }

  // The total must be summed from what was actually stored. serializeLines
// drops lines to fit the byte ceiling, so the in-memory array can be longer
// than linesJsonStored — summing it would quote a total for lines the
// invoice does not contain.
// shortcut: re-parsing costs one JSON round-trip; cheaper than threading a
// dropped-count back out of serializeLines.
lines = parseStoredLines({ lines_json: linesJsonStored });
const { total, unpriced, allPriced } = summariseLines(lines);
  // Spec §7: one unpriced line and the whole invoice waits for a human.
  // An order with no lines at all counts as priced — there is nothing to
  // quote, and holding every empty order for review would be noise.
  const priceStatus = allPriced ? 'priced' : 'pending';

  const nowIso = new Date().toISOString();

  // Who owns this one. Null when no rep is active - the order still lands, it
  // just arrives unowned rather than being held back for a roster that is not
  // staffed. The name is stored rather than the chat id, because removing a
  // rep promises their past orders keep their name on them.
  let rep = null;
  try {
    rep = await nextAssignee(env);
  } catch (err) {
    console.error('staff: assign failed');
  }

  // Clip once, then use the same values for the row and for the document.
  // The invoice used to be rendered from the raw request body while D1 kept
  // clipped values, so the PDF and the admin panel could disagree about the
  // same order (P-1). It also never received date_needed at all: the body
  // says `dateNeeded`, the renderer reads `date_needed`, so the "date
  // needed" line has been blank on every invoice.
  const stored = {
    order_number: o.orderNumber,
    received_at: nowIso,
    order_type: orderType,
    name: clip(o.name, 120),
    phone: clip(o.phone, 40),
    delivery: clip(o.delivery, 20),
    address: clip(o.address, 300),
    date_needed: clip(o.dateNeeded, 200),
    event_type: clip(o.eventType, 60),
    guests: clip(o.guests, 20),
    service_type: clip(o.serviceType, 20),
    items: clip(o.items, 12000),
    total: clip(o.total, 30),      // the client's own string; display only
    notes: clip(o.notes, 1500),
    lines_json: linesJsonStored,
    revised: 0,                    // the cart's own document is v1
    price_status: priceStatus,
    spec_key: specKey,
    assigned_to: rep ? rep.name : null,
  };

  const info = await env.DB.prepare(
    `INSERT OR IGNORE INTO orders
      (order_number, received_at, order_type, name, phone, delivery, address, date_needed,
       event_type, guests, service_type, items, total, notes, lines_json, price_status, spec_key,
       assigned_to)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    stored.order_number, stored.received_at, stored.order_type, stored.name,
    stored.phone, stored.delivery, stored.address, stored.date_needed,
    stored.event_type, stored.guests, stored.service_type, stored.items,
    stored.total, stored.notes, stored.lines_json, stored.price_status, stored.spec_key,
    stored.assigned_to
  ).run();

  // changes === 0 means the order number already existed: logOrder's
  // sendBeacon/fetch fallback re-sent it. Do not invoice twice.
  if (info.meta && info.meta.changes) {
    // Version 1 is the cart's own document, pending prices and all — the
    // baseline every later revision is compared against (spec §5.4).
    // A failed snapshot must not fail an order that is already logged:
    // lines_json on the row is the live truth, this is the history.
    try {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO invoice_versions
           (order_number, version, created_at, lines_json, total, reason, actor)
         VALUES (?, 1, ?, ?, ?, 'original', 'site')`
      ).bind(stored.order_number, nowIso, linesJsonStored, total).run();
    } catch (err) {
      console.error('invoice version:', err && err.name ? err.name : 'error');
    }

    // Quote the figure the invoice will actually print, computed from the
    // stored lines — not the client's own total string, which could disagree
    // with them (P-4).
    const totalText = !lines.length
      ? 'no items'
      : unpriced === lines.length
        ? 'price on request'
        : allPriced ? money(total) : `${money(total)} + unpriced lines`;

    const caption = [
      `Invoice ${stored.order_number}`,
      `${stored.name || 'Customer'} - ${totalText}`,
      // The operator's cue that this one is not ready to forward.
      priceStatus === 'pending' ? 'PENDING PRICE REVIEW - set a price before sending.' : null,
      // Same wording as the line on the PDF. Everyone in the group sees it;
      // the rep whose name is on it knows the order is theirs to move.
      assigneeLabel(stored.assigned_to, stored.received_at),
    ].filter(Boolean).join('\n');

    // Rendered from `stored`, the same values the row was written with, so
    // the delivered PDF and the admin panel describe one order rather than
    // two versions of it (P-1).
    // The worker chat hears about every order as it lands; the PDF goes to
    // the invoice recipients separately. Fire-and-forget like the PDF, so
    // a Telegram outage never costs the order.
    ctx.waitUntil(sendChatMessage(env, env.TELEGRAM_CHAT_ID, [
      `New order ${stored.order_number}`,
      `${stored.name || 'Customer'}${stored.phone ? ' - ' + stored.phone : ''}`,
      `${stored.order_type || 'order'}: ${totalText}`,
    ].join('\n')));

    ctx.waitUntil(sendInvoiceToCompany(env, stored, caption));
  }
  return json({ ok: true });
}

// Admin-only. Renders from lines_json, falling back to the items blob for
// rows that predate the column, so every order in the list can produce a
// document (spec §4.1). Re-validated on read, so a hand-edited row cannot
// inject into the PDF (spec §9).
async function handleGetInvoice(env, orderNumber) {
  const order = await env.DB.prepare('SELECT * FROM orders WHERE order_number = ?')
    .bind(orderNumber).first();
  if (!order) return json({ error: 'Not found' }, 404);

  // Same settings path as the delivered invoice, so the admin download and
  // the Telegram copy are the same document (P-3).
  const settings = await loadSettings(env);
  const bytes = renderInvoice({
    ...order,
    lines_json: JSON.stringify(parseStoredLines(order)),
    settings,
    allowPlaceholders: allowPlaceholderSettings(env),
  });
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="LaCreme-Invoice-${order.order_number}.pdf"`,
      'Cache-Control': 'no-store',
      ...cors,
    },
  });
}

async function handleListOrders(url, env) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const status = url.searchParams.get('status') || '';
  const type = url.searchParams.get('type') || '';
  const limit = Math.min(Number(url.searchParams.get('limit')) || 100, 300);
  const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);

  const where = [], args = [];
  if (q) {
    where.push('(order_number LIKE ? OR name LIKE ? OR phone LIKE ? OR items LIKE ?)');
    const like = `%${q.replace(/[%_]/g, '')}%`;
    args.push(like, like, like, like);
  }
  if (STATUSES.includes(status)) { where.push('status = ?'); args.push(status); }
  if (type) { where.push('order_type LIKE ?'); args.push(`%${type.replace(/[%_]/g, '')}%`); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = await env.DB.prepare(`SELECT * FROM orders ${clause} ORDER BY received_at DESC LIMIT ? OFFSET ?`)
    .bind(...args, limit, offset).all();
  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM orders ${clause}`).bind(...args).all();

  // orders.total is the client's typed string ("0", blank, a guess) and says
  // nothing about what the invoice is worth. The admin list shows the same
  // figure the PDF prints, computed here from the stored lines, and only when
  // at least one line is priced — otherwise the client's own string stands as
  // a quote pending prices.
  const orders = rows.results.map((row) => {
    const stored = parseStoredLines(row);
    const s = summariseLines(stored);
    // total === 0 with unpriced lines means nothing has a price yet, so there
    // is no invoice figure to show and the admin falls back to the client's
    // string rather than printing a confident NGN 0. An order with no lines
    // at all has no figure either, so it keeps that string too.
    const priced = stored.length > 0 && (s.total > 0 || s.unpriced === 0);
    return { ...row, priced_total: priced ? s.total : null, priced_unpriced: s.unpriced };
  });
  return json({ orders, total: count.results[0].n });
}

async function handleUpdateOrder(request, env, orderNumber) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  if (!STATUSES.includes(body.status)) return json({ error: 'Bad status' }, 400);
  const res = await env.DB.prepare('UPDATE orders SET status = ? WHERE order_number = ?').bind(body.status, orderNumber).run();
  // changes === 0 means the order number matched nothing; reporting ok here
  // made the bot say a status was set when it never was.
  if (!res || !res.meta || !res.meta.changes) return json({ error: 'No such order' }, 404);
  return json({ ok: true });
}

async function handleUpload(request, env, ctx) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  // Cheapest rejection first — never parse a body we're going to refuse.
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > UPLOAD_MAX_BYTES) return json({ error: 'That photo is too large.' }, 413);
  if (await uploadRateLimited(ip, env)) {
    return json({ error: 'Too many uploads right now — try again later.' }, 429);
  }

  let form;
  try { form = await request.formData(); } catch (e) { return json({ error: 'Bad request' }, 400); }

  const file = form.get('file');
  const category = String(form.get('category') || '');
  const clientBatchId = String(form.get('clientBatchId') || '').trim();
  const declaredTotal = Number(form.get('batchTotal')) || 1;
  const filename = clip(form.get('filename') || (file && file.name) || 'photo', 200);

  if (!file || typeof file === 'string') return json({ error: 'No photo received.' }, 400);
  if (!MEDIA_CATEGORIES.includes(category)) return json({ error: 'Unknown category.' }, 400);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientBatchId)) return json({ error: 'Bad batch id.' }, 400);
  if (declaredTotal < 1 || declaredTotal > UPLOAD_MAX_BATCH) {
    return json({ error: 'Too many photos in one upload.' }, 429);
  }

  const bytes = await file.arrayBuffer();
  if (bytes.byteLength === 0) return json({ error: 'That file is empty.' }, 400);
  if (bytes.byteLength > UPLOAD_MAX_BYTES) return json({ error: 'That photo is too large.' }, 413);

  const nowIso = new Date().toISOString();
  const batch = await ensureBatch(env, clientBatchId, category, declaredTotal, nowIso);
  if (batch.category !== category) return json({ error: 'One upload must stay in one category.' }, 400);
  if (batch.stored_count + batch.failed_count >= UPLOAD_MAX_BATCH) {
    return json({ error: 'Too many photos in one upload.' }, 429);
  }

  const width = Math.max(0, Math.min(20000, Number(form.get('clientWidth')) || 0));
  const height = Math.max(0, Math.min(20000, Number(form.get('clientHeight')) || 0));
  const key = `img/${slugifyCategory(category)}/${crypto.randomUUID()}.jpg`;

  let imageUrl = '', failure = null;
  try {
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
    const head = await env.MEDIA.head(key);
    if (!head || head.size !== bytes.byteLength) throw new Error('read-back size mismatch');
    imageUrl = `${R2_BASE_URL}/${key}`;
  } catch (err) {
    failure = err && err.message ? err.message : String(err);
  }

  if (failure) {
    // Record the failure rather than 500-ing: the client will retry the
    // whole file, and if it also fails we still have a row to show.
    await env.DB.prepare(
      `INSERT INTO upload_items
         (batch_id, filename, r2_key, image_url, bytes, width, height, status, error, received_at)
       VALUES (?, ?, ?, '', ?, ?, ?, 'Failed', ?, ?)`
    ).bind(batch.id, filename, key, bytes.byteLength, width, height, clip(failure, 300), nowIso).run();
    await bumpBatch(env, batch, 0, 1, 0);
    // Once per batch — a 23-file batch that fails 5 times must not buzz
    // the phone 5 times (spec 8).
    if (!batch.failure_notified) {
      await env.DB.prepare('UPDATE upload_batches SET failure_notified = 1 WHERE id = ?').bind(batch.id).run();
      ctx.waitUntil(sendTelegram(env,
        `⚠️ Upload Issue\n` +
        `${batch.failed_count + 1} of ${batch.file_count} photo${batch.file_count === 1 ? '' : 's'} failed to store (${batch.category}).\n` +
        `The file is still on her phone — ask her to retry.`
      ));
    }
    return json({ error: 'We could not store that photo. Please try again.' }, 502);
  }

  await env.DB.prepare(
    `INSERT INTO upload_items
       (batch_id, filename, r2_key, image_url, bytes, width, height, status, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`
  ).bind(batch.id, filename, key, imageUrl, bytes.byteLength, width, height, nowIso).run();
  // First successful file in this batch -> one notification for the whole
  // upload, not one per photo (spec 8: "sent once per batch"). Gate on
  // stored_count alone: an earlier failure in this batch must not silence
  // the "needs review" message.
  if (batch.stored_count === 0) {
    ctx.waitUntil(sendTelegram(env,
      `🔔 New Gallery Upload\n` +
      `${batch.file_count} photo${batch.file_count === 1 ? '' : 's'} uploaded by the business owner.\n` +
      `Category: ${batch.category}\n` +
      `Awaiting your review`
    ));
  }
  await bumpBatch(env, batch, 1, 0, bytes.byteLength);

  return json({ id: key, r2Key: key, imageUrl }, 201);
}

async function handleGallery(env) {
  // Manifest is date-added, newest first: order by received_at (upload
  // time), not approved_at — approving an older batch after a newer one
  // must not bury the newer photos.
  const { results } = await env.DB.prepare(
    `SELECT i.id, i.image_url, i.width, i.height, b.category
       FROM upload_items i
       JOIN upload_batches b ON b.id = i.batch_id
      WHERE i.status = 'Approved'
      ORDER BY i.received_at DESC, i.id DESC
      LIMIT 500`
  ).all();

  // Shape matches GALLERY_ITEMS so gallery.js can append these straight
  // onto the hardcoded array. id is namespaced 'u<rowid>' so it can never
  // collide with the numeric ids in gallery-data.js (spec 9).
  return jsonCached(results.map(r => ({
    id: 'u' + r.id,
    category: r.category,
    image: r.image_url,
    aspect: (r.width > 0 && r.height > 0) ? Number((r.width / r.height).toFixed(4)) : 0.75,
    iconKey: 'cake',
    caption: '',
    sub: '',
  })));
}

// Public read of the price catalogue (R3.1). The site fetches this once at
// boot and overlays its baked-in menu; a failed fetch leaves those values,
// so D1 being unreachable never blanks a price.
// Deliberately NOT cached: a price the owner just changed has to be on the
// site the moment the page asks for it. The payload is one small D1 read and
// the browser re-checks when the tab comes back, so a stale price is worth
// more than the round-trip it saves.
async function handlePrices(env) {
  const { results } = await env.DB.prepare(
    'SELECT item_key, price, updated_at FROM product_prices'
  ).all();
  const prices = {};
  let updatedAt = null;
  for (const r of results || []) {
    prices[r.item_key] = r.price;
    if (!updatedAt || r.updated_at > updatedAt) updatedAt = r.updated_at;
  }
  return new Response(JSON.stringify({ prices, updated_at: updatedAt }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
  });
}

async function handleListUploads(env) {
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.received_at, b.category, b.file_count, b.stored_count,
            b.failed_count, b.total_bytes, b.status,
            COALESCE(SUM(CASE WHEN i.status = 'Approved' THEN 1 ELSE 0 END), 0) AS approved,
            COALESCE(SUM(CASE WHEN i.status = 'Pending'  THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN i.status = 'Rejected' THEN 1 ELSE 0 END), 0) AS rejected,
            COALESCE(SUM(CASE WHEN i.status = 'Failed'   THEN 1 ELSE 0 END), 0) AS failed
       FROM upload_batches b
       LEFT JOIN upload_items i ON i.batch_id = b.id
      GROUP BY b.id
      ORDER BY b.received_at DESC
      LIMIT 100`
  ).all();
  return json({ batches: results });
}

async function handleGetUpload(env, id) {
  const batch = await env.DB.prepare(
    'SELECT * FROM upload_batches WHERE id = ?'
  ).bind(id).first();
  if (!batch) return json({ error: 'Not found' }, 404);
  const { results } = await env.DB.prepare(
    'SELECT * FROM upload_items WHERE batch_id = ? ORDER BY id'
  ).bind(id).all();
  return json({ batch, items: results });
}

async function handleUpdateUpload(request, env, id) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  const status = String(body.status || '');
  // 'Pending' is accepted as well as the two spec 6.3 statuses so a
  // mis-click is genuinely reversible: spec 6.3 says a rejected item's
  // R2 object is "retained … so a mis-click is recoverable", and without
  // a way back to Pending that claim would be false — Approve would be
  // the only escape and it would publish without review.
  if (status !== 'Approved' && status !== 'Rejected' && status !== 'Pending') {
    return json({ error: 'Bad status' }, 400);
  }

  const item = await env.DB.prepare(
    'SELECT * FROM upload_items WHERE id = ?'
  ).bind(id).first();
  if (!item) return json({ error: 'Not found' }, 404);
  if (item.status === 'Failed') {
    return json({ error: 'This photo never reached storage — re-send it from the upload page.' }, 409);
  }

  await env.DB.prepare(
    'UPDATE upload_items SET status = ? WHERE id = ?'
  ).bind(status, id).run();
  return json({ ok: true, status });
}

async function handleRetryUpload(env, id) {
  const item = await env.DB.prepare(
    'SELECT * FROM upload_items WHERE id = ?'
  ).bind(id).first();
  if (!item) return json({ error: 'Not found' }, 404);
  if (item.status !== 'Failed') return json({ error: 'Only failed photos can be retried.' }, 400);

  // The bytes are never retained server-side, so retry can only recover a
  // case where the R2 write landed but we failed to confirm it. If the
  // object genuinely is not there, say so plainly — the owner re-sends
  // from her phone, which is what spec 8's failure message tells her.
  const head = await env.MEDIA.head(item.r2_key);
  if (head && head.size === item.bytes) {
    // handleUpload's failure path bumped this batch (failed +1); reverse
    // it now that the photo recovered, or GET /api/uploads would keep
    // reporting the batch as failed/Partial forever. bumpBatch recomputes
    // status, so a fully-recovered batch returns to Complete.
    const batch = await env.DB.prepare('SELECT * FROM upload_batches WHERE id = ?').bind(item.batch_id).first();
    if (batch) await bumpBatch(env, batch, 1, -1, item.bytes);
    await env.DB.prepare(
      `UPDATE upload_items
          SET status = 'Pending', error = NULL, image_url = ?
        WHERE id = ?`
    ).bind(`${R2_BASE_URL}/${item.r2_key}`, id).run();
    return json({ ok: true, recovered: true });
  }
  return json({ error: 'The photo never reached storage — re-send it from the upload page.' }, 409);
}

/* ---------- scheduled: 30-day retention sweep ---------- */
// Runs daily via [triggers] in wrangler.toml. Purges Rejected/Failed
// upload_items once they are older than the owner-approved 30-day window.
// Approved and Pending are never candidates: a mis-click has to stay
// recoverable for the full 30 days (see the comment on handleUpdateUpload),
// and a Pending item is still waiting on review.
// The day's orders for TELEGRAM_CHAT_ID. Totals come from each order's
// latest invoice version, so the report agrees with the PDF and the admin
// list rather than with the visitor's typed string.
async function dailyReport(env) {
  const span = lagosDayWindow();
  // received_at is always an ISO string, so string comparison is correct.
  const { results } = await env.DB.prepare(
    `SELECT o.order_number, o.name, o.price_status,
            (SELECT v.total FROM invoice_versions v
              WHERE v.order_number = o.order_number
              ORDER BY v.version DESC LIMIT 1) AS total
       FROM orders o
      WHERE o.received_at >= ? AND o.received_at < ?
      ORDER BY o.received_at`
  ).bind(span.start, span.end).all();
  await sendChatMessage(env, env.TELEGRAM_CHAT_ID, dailyReportText(results || [], span));
}

// One entry point for both crons, so each schedule can be exercised on its
// own without the other's side effects.
export async function runScheduled(event, env, ctx) {
  if (event && event.cron === DAILY_REPORT_CRON) {
    try {
      await dailyReport(env);
    } catch (err) {
      console.error('daily report failed:', err);
    }
    return;
  }
  try {
    await retentionSweep(env);
  } catch (err) {
    console.error('retention sweep failed:', err);
  }
}

async function retentionSweep(env) {
  // received_at is always written as new Date().toISOString(), so a plain
  // string comparison against another ISO-8601 cutoff is correct.
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { results: items } = await env.DB.prepare(
    `SELECT id, batch_id, r2_key, bytes, status
       FROM upload_items
      WHERE status IN ('Rejected','Failed') AND received_at < ?
      ORDER BY received_at
      LIMIT 200`
  ).bind(cutoff).all();

  // Per-batch arithmetic, accumulated as rows disappear, so handleListUploads'
  // stored_count/failed_count/total_bytes keep agreeing with its live item
  // aggregates (otherwise the dashboard shows ghost counts after a sweep).
  const deltas = new Map(); // batch_id -> { stored, failed, bytes }
  const counts = { Rejected: 0, Failed: 0 };
  let errors = 0;

  for (const item of items) {
    try {
      // R2 first: if this throws, the row survives untouched and the next
      // run retries. The reverse order could strand an orphan object forever.
      await env.MEDIA.delete(item.r2_key);
      await env.DB.prepare('DELETE FROM upload_items WHERE id = ?').bind(item.id).run();
    } catch (err) {
      errors++;
      console.error(`retention sweep: could not delete item ${item.id} (${item.r2_key}):`, err);
      continue;
    }
    counts[item.status]++;
    const d = deltas.get(item.batch_id) || { stored: 0, failed: 0, bytes: 0 };
    if (item.status === 'Rejected') {
      d.stored -= 1;
      d.bytes -= item.bytes;  // stored items added their bytes (handleUpload)
    } else {
      d.failed -= 1;          // the failure path added 0 bytes, so subtract 0
    }
    deltas.set(item.batch_id, d);
  }

  let batchesRemoved = 0;
  for (const [batchId, d] of deltas) {
    try {
      const { results } = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM upload_items WHERE batch_id = ?'
      ).bind(batchId).all();
      if (results[0].n === 0) {
        await env.DB.prepare('DELETE FROM upload_batches WHERE id = ?').bind(batchId).run();
        batchesRemoved++;
        continue;
      }
      // Batch still has live items: reconcile the counters in place.
      const batch = await env.DB.prepare('SELECT * FROM upload_batches WHERE id = ?').bind(batchId).first();
      if (batch) await bumpBatch(env, batch, d.stored, d.failed, d.bytes);
    } catch (err) {
      errors++;
      console.error(`retention sweep: could not reconcile batch ${batchId}:`, err);
    }
  }

  const deleted = counts.Rejected + counts.Failed;
  console.log(
    `retention sweep: ${deleted} deleted (${counts.Failed} failed, ${counts.Rejected} rejected), ` +
    `${batchesRemoved} batches removed, ${errors} errors`
  );
}

export default {
  // ctx is Cloudflare's execution context: ctx.waitUntil() is what lets
  // a notification keep running after this handler returns its Response.
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/orders' && request.method === 'POST') return await handleCreateOrder(request, env, ctx);
      if (url.pathname === '/api/login' && request.method === 'POST') return await handleLogin(request, env);
      if (url.pathname === '/api/upload' && request.method === 'POST') return await handleUpload(request, env, ctx);
      if (url.pathname === '/api/gallery' && request.method === 'GET') return await handleGallery(env);
      if (url.pathname === '/api/prices' && request.method === 'GET') return await handlePrices(env);

      // Telegram's webhook authenticates with the secret in its path, not a
      // session token, so it is matched before the /api/ auth gate below.
      // Every other shape under /api/tg/ is a 404, including a GET.
      if (url.pathname === '/api/tg' || url.pathname.startsWith('/api/tg/')) {
        const mt = url.pathname.match(/^\/api\/tg\/([^/]+)$/);
        if (!mt || request.method !== 'POST') return webhookMiss();
        return await handleTelegramWebhook(request, env, ctx, mt[1]);
      }

      if (url.pathname.startsWith('/api/')) {
        if (!(await isAuthed(request, env))) return json({ error: 'Unauthorized' }, 401);
        if (url.pathname === '/api/orders' && request.method === 'GET') return await handleListOrders(url, env);
        // Match /invoice before the bare /:no matcher, same reason as /retry below.
        const mi = url.pathname.match(/^\/api\/orders\/([\w-]+)\/invoice$/);
        if (mi && request.method === 'GET') return await handleGetInvoice(env, mi[1]);
        const m = url.pathname.match(/^\/api\/orders\/([\w-]+)$/);
        if (m && request.method === 'PATCH') return await handleUpdateOrder(request, env, m[1]);
        if (url.pathname === '/api/uploads' && request.method === 'GET') return await handleListUploads(env);
        // Match /retry before /:id — a bare prefix match would swallow it.
        const mr = url.pathname.match(/^\/api\/uploads\/(\d+)\/retry$/);
        if (mr && request.method === 'POST') return await handleRetryUpload(env, Number(mr[1]));
        const mu = url.pathname.match(/^\/api\/uploads\/(\d+)$/);
        if (mu && request.method === 'GET') return await handleGetUpload(env, Number(mu[1]));
        if (mu && request.method === 'PATCH') return await handleUpdateUpload(request, env, Number(mu[1]));
      }
      return json({ error: 'Not found' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'Server error' }, 500);
    }
  },

  // Cron entry point (see [triggers] in wrangler.toml). Awaited rather
  // than deferred with ctx.waitUntil() so the summary and any failure are
  // always flushed to this invocation's logs before it returns; the catch
  // keeps an unexpected throw from becoming an unhandled rejection.
  async scheduled(event, env, ctx) {
    await runScheduled(event, env, ctx);
  },
};
