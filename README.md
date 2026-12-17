# missy

Chat-log viewer PWA on MemoGarden — the canonical read-only link target for
`ConversationLog` entities and `Message` facts (like a PDF viewer, but for
chat records). Named for Latin *missus*, "sent".

Not a chat app: composing happens in the native chat clients (WhatsApp today,
Telegram next). missy renders whatever is linked to it.

## Layout

npm workspaces monorepo (readly/artilab family shape):

- `packages/web` — React 19 + Vite webapp (client-platform spec §13.1): served
  by the MemoGarden platform at `/apps/missy/`, authenticated by the platform
  BFF cookie session (`POST /auth/session` + `X-MG-CSRF` double-submit), and
  talking to the platform directly — `POST /mg` for data, the served
  `/api/v1/items` lane for the Details inspector. Offline-first shell
  (service worker v4 family: path-scoped at `/apps/missy/sw.js`, precache
  manifest + `// build:` stamp, guarded `cachePut` on every cache write).
- `packages/server` — BREAK-GLASS standalone mode (stdlib `node:http` static
  host + transparent reverse proxy to the MemoGarden API, operator-JWT
  localStorage lane in the web bundle only). Untouched by the webapp-mode
  migration; kept for emergencies only — the deployment is retired.

## Routes

Anchored under `/apps/missy/` on the platform origin:

- `/apps/missy/` — conversation-log list
- `/apps/missy/log/<uuid>` — a whole conversation record
- `/apps/missy/message/<uuid>` — deep link; resolves to its thread anchored at the message
- `/apps/missy/search?q=…` — lexical search over message bodies

The platform has NO SPA fallback under `/apps/<slug>/`: a cold deep link
404s until the app's service worker is installed (any prior visit to the app
root); from then on the worker's navigation fallback serves the cached shell.

## Data access (BFF cookie session — humans and agents use the same APIs)

- List logs: `POST /mg {"op":"query","target_type":"entity","type":"ConversationLog","paged"}`
- Thread: `POST /mg {"op":"query","target_type":"fact","type":"Message","filters":{"metadata.wa_chat_jid":"<chat key>"}}`
- Deep-link resolve: `POST /mg {"op":"get","target":"<uuid>"}` + `GET /api/v1/items/<uuid>`
- Search: `POST /mg {"op":"search","target_type":"fact","strategy":"lexical"}`

## Develop / build / package

```sh
npm install --no-audit --no-fund
npm run build          # server tsc + web tsc && vite build
npm test               # vitest in both workspaces
npm run package:app    # build + assemble the installable package → build/apps/missy/
```

Install = copy `build/apps/missy/` into the platform apps root
(`~/.local/share/memogarden/apps/`); the platform then serves it at
`/apps/missy/`. BUILD IN A WORKTREE, never the primary checkout — the
gitignored `dist/` there is what a live legacy deployment serves.

Dev: `npm run web:dev` with `MISSY_DEV_API=http://127.0.0.1:<scratch platform
port>` to proxy `/mg` `/auth` `/api` to a scratch platform instance; unset
means no proxy at all (a bare `vite` can never reach production).

E2E (scratch stack, real Chrome): `node scripts/e2e-offline.mjs`.
