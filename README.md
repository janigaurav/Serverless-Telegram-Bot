# Serverless Telegram Bot

A TypeScript Telegram bot running on Cloudflare Workers. It serves Bhagavad Gita sloks with Hindi and English translations and proxies Telegram media downloads without exposing the bot token.

## Features

- **Bhagavad Gita browsing**
  - `/getslok` lists all 18 chapters with Sanskrit names.
  - `/getslok <chapter>` opens a paginated verse picker (24 verses per page for longer chapters).
  - `/getslok <chapter> <verse>` returns a specific slok with inline navigation (cross-chapter previous/next, transliteration toggle, chapter and all-chapters buttons).
  - `/randomslok` samples uniformly across all 701 verses.
  - Natural shortcuts work without commands: `2:47`, `2 47`, `2.47`, `2-47`, `bg 2:47`, `ch 2 v 47`, or `chapter 2`.
  - Group command syntax (`/getslok@BotName`, `/help@BotName`) is supported.
  - Active chapter and transliteration preference stay in isolate memory for 30 minutes. Sending `47`, `verse 47`, or `#47` (or replying to a slok with a verse number) jumps within that chapter. Note: in-memory state resets on cold starts or when requests land on a different isolate.
- **Inline mode**: type `@<bot_username> 2:47` (or `random`) in any chat to share a slok.
- **Signed file proxy**: send a document, photo, audio, video, voice note, or sticker (up to Telegram's 20 MB Bot API limit). Download links point to `/file/<category>/<file_id>/<original_name>` (or `/file?path=...&name=...`), signed with HMAC-SHA256 and a 24-hour expiry so the bot token is never exposed.
- **Webhook security**: webhook requests fail closed when `SECRET` is missing and verify `X-Telegram-Bot-Api-Secret-Token` in constant time. `/registerWebhook` and `/unRegisterWebhook` require `POST` with admin authentication.

## Prerequisites

- Node.js 22+ (or 18+ with Wrangler)
- A Cloudflare account with Workers enabled
- A Telegram bot token from [@BotFather](https://core.telegram.org/bots#botfather)

## Setup

```bash
git clone https://github.com/janigaurav/Serverless-Telegram-Bot.git
cd Serverless-Telegram-Bot
npm ci
```

### Environment variables

For local development, copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

For production, store secrets with Wrangler:

```bash
npx wrangler secret put TOKEN
npx wrangler secret put SECRET
# Optional: use a separate secret for /registerWebhook and /unRegisterWebhook (defaults to SECRET)
npx wrangler secret put ADMIN_SECRET
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `TOKEN` | Yes | Telegram bot token from @BotFather |
| `SECRET` | Yes | Verifies `X-Telegram-Bot-Api-Secret-Token` on `POST /` and signs `/file` links |
| `ADMIN_SECRET` | No | Authenticates `POST /registerWebhook` and `POST /unRegisterWebhook` (falls back to `SECRET`) |
| `WORKER_URL` | No | Overrides the public base URL used in download links and webhook registration |

## Scripts

```bash
npm run typecheck
npm test
npm run dev
npm run deploy
```

## Webhook registration

Both endpoints require `POST` and either `Authorization: Bearer <ADMIN_SECRET_OR_SECRET>` or `X-Admin-Secret: <ADMIN_SECRET_OR_SECRET>`.

Register the webhook and bot command menu:

```bash
curl -X POST "https://<your-worker>.workers.dev/registerWebhook" \
  -H "Authorization: Bearer $ADMIN_SECRET"
```

Remove the webhook:

```bash
curl -X POST "https://<your-worker>.workers.dev/unRegisterWebhook" \
  -H "Authorization: Bearer $ADMIN_SECRET"
```

`GET /` returns `{ "ok": true, "status": "running" }` for health checks.

## Project structure

```text
src/
├── index.ts      # Worker router, webhook verification, admin endpoints
├── handlers.ts   # Update, message, callback query, and inline query handlers
├── keyboards.ts  # Inline keyboard builders (chapters, pagination, slok nav)
├── proxy.ts      # Signed file proxy, path validation, media extraction
├── session.ts    # Isolate-local 30-minute session store with TTL pruning
├── slok.ts       # Chapter metadata, parsers, uniform randomizer, HTML formatter
├── telegram.ts   # Telegram Bot API client (POST JSON, splitting, HTML escape)
└── types.ts      # TypeScript interfaces
test/
└── index.spec.ts # Vitest + Cloudflare Workers pool test suite
```

## License

MIT. See [LICENSE](LICENSE).
