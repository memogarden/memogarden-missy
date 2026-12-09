# missy

Chat-log viewer PWA on MemoGarden — the canonical read-only link target for
`ConversationLog` entities and `Message` facts (like a PDF viewer, but for
chat records). Named for Latin *missus*, "sent".

Not a chat app: composing happens in the native chat clients (WhatsApp today,
Telegram next). missy renders whatever is linked to it.

## Layout

npm workspaces monorepo (readly/artilab family shape):

- `packages/server` — `node:http` static host for the built PWA + transparent
  reverse proxy to the MemoGarden API (`/api`, `/mg`, `/auth` →
  `127.0.0.1:8600`). Dumb pipe: zero credentials server-side; the operator
  JWT lives in the browser (localStorage) and rides every proxied request.
- `packages/web` — React 19 + Vite PWA. Console-style login, offline-first
  shell (service worker v3 family: precache manifest + `// build:` stamp,
  `isLoginPageOrRedirect` guard on every cache put).

## Routes

- `/` — conversation-log list
- `/log/<uuid>` — a whole conversation record
- `/message/<uuid>` — deep link; resolves to its thread anchored at the message

## Data access (operator JWT — humans and agents use the same APIs)

- List logs: `GET /api/v1/triage?entity_type=ConversationLog&limit=500`
- Thread: `POST /mg {"op":"query","target_type":"fact","type":"Message","filters":{"metadata.wa_chat_jid":"<chat key>"}}`
- Deep-link resolve: `POST /mg {"op":"get","target":"<uuid>"}` + `GET /api/v1/items/<uuid>`
- Search: `POST /mg {"op":"search","target_type":"fact","strategy":"lexical"}`

## Develop / build / deploy

```sh
npm install --no-audit --no-fund
npm run build          # server tsc + web tsc && vite build
npm test               # vitest in both workspaces
./scripts/install-systemd-user.sh   # missy.service on 127.0.0.1:7431
```

Wrapper: `~/.local/bin/missy` → `node …/packages/server/dist/bin/missy.js`.
Dev: `npm run web:dev` (Vite dev server, proxying `/api` `/mg` `/auth`
`/health` to a running `missy serve`).
