# Report: message structure & system-message differentiation slice

**Date:** 2026-12-17 · **Branch:** `feat/message-structure` (based on `main`
`6ce22fc`) · **Brief:** root repo `notes/missy-message-structure-brief.md`
(committed `b3d8f22`) · Built fresh-context in the awt worktree
`/home/kureshii/.wt/missy-message-structure`.

## What changed (files × rulings)

| File | Rulings | Change |
| --- | --- | --- |
| `packages/web/src/lib/missy.ts` | R1 | `isSystemMessage` beside `isTombstone` in the pure unit-tested display-helpers region: `data.message_type === 'system' || metadata.kind === 'system'`, doc noting the tombstone > system render precedence (the importer's KIND_MAP stamps tombstones `message_type: 'system'`). |
| `packages/web/src/components/Thread.tsx` | R1, R2, R3, R4, R5, R6 | `buildTimeline` computes `system = !isTombstone(m) && isSystemMessage(m)` per row (R1 precedence), sets `showSender = false` and **resets `lastSender`** on system rows (R2/R6); `TimelineRow` carries `system`. Row template branches: system rows render a plain centered `.msg-body` event line, footer kept (R2); user rows wrap quote + body in a `.msg-bubble` (R3 — quote stays inside the bubble); sender label gets `.unknown` when `senderOf` falls back (R4); `metadata.kind ∈ {audio, sticker, location, image, file}` renders a lowercase `.chip.kind-tag` near the body (R5); tombstones keep their treatment and get no tag. |
| `packages/web/src/styles.css` | R2, R3, R4, R5 | `.msg` region only (LogList/sidebar region untouched): `.msg-bubble` (inline-block, `var(--panel)` bg + `var(--line)` border — existing palette variables only, so both themes render by construction), `.msg-sender.unknown` (muted italic), `.kind-tag` margin (rides `.chip`), `.msg.system` centered + `.msg.system .msg-body` small muted italic. No hardcoded colors anywhere. |
| `packages/web/test/missy.test.ts` | R1 | `isSystemMessage` truth table: plain text false; `message_type: 'system'` true; `kind: 'system'` true; tombstone-typed-as-system true (precedence is a render concern); `text`/`audio` false. |
| `packages/web/test/thread.test.tsx` | R1, R2, R3, R4, R5, R6 | `buildTimeline`: system classification + sender-label suppression + anchor reset (`[false, true, false]` after an event line); tombstone-with-`message_type:'system'` never classifies as system (KIND_MAP-shaped fixture). `Thread` render: event line (`.msg.system`, no `.msg-sender`, no `.msg-bubble`, `.msg-foot` kept); bubble wraps `.quote` + `.msg-body`; `.msg-sender.unknown` label reads `unknown`; kind tag present (`audio`) / absent (`text`). |
| `scripts/e2e-offline.mjs` | R7 | `SERVE_ONLY_MESSAGES` extended only: system join line (`soil_m7`), unknown-sender row (`soil_m8`), consecutive same-sender pair (`soil_m9`/`soil_m10` — second row omits the label), audio-kind row (`soil_m11`, `message_type: 'file'` per KIND_MAP), sticker-kind row (`soil_m12`, `message_type: 'image'`) — all in the serve-only Luca chat. `E2E_MESSAGES` and every pinned recorded assertion untouched. |

Commits: `3de4296` feat(web) · `283b7c3` test(web) · `3b83e5b` chore(e2e) ·
this report. Pushed to `origin/feat/message-structure`.

## R8 call — SW version

**No bump; `sw.js` stays `v6`.** The file's own rule: the build appends
`// build: <hash12>` of precache-manifest.json — "byte-different worker on
every content change → guaranteed re-install and re-precache of the new
hashed chunks. Bump VERSION when the shell strategy or manifest shape
changes." This slice is content-only (CSS + component + lib + harness
seeds); the shell strategy and manifest shape are unchanged, so installed
profiles re-precache the new hashed chunks via the build stamp alone.

## Verification gates

1. **`npm test`** — PASS, exit 0. Server + web workspaces:
   ```
   Test Files  2 passed (2)      ← @missy/server
        Tests  16 passed (16)
   Test Files  11 passed (11)    ← @missy/web
        Tests  124 passed (124)
   ```
   (13 missy.test.ts + 14 thread.test.tsx included; all pre-existing tests
   still green.)
2. **`npm run build`** — PASS, exit 0.
   ```
   dist/precache-manifest.json       0.37 kB │ gzip:  0.16 kB
   dist/index.html                   1.47 kB │ gzip:  0.76 kB
   dist/assets/index-mACc8fqe.css    8.51 kB │ gzip:  2.35 kB
   dist/assets/index-nYVRiR1V.js   287.29 kB │ gzip: 88.67 kB
   ✓ built in 1.78s
   ```
3. **`node scripts/e2e-offline.mjs`** (recorded scenario, unmodified) —
   PASS, exit 0, all 14 steps ok:
   ```
   ok: worker served under the app prefix with Service-Worker-Allowed + build stamp
   ok: service worker activates with the path-scoped scope
   ok: session-dead banner hosts the login panel (no full-screen login gate)
   ok: banner panel signs in to POST /auth/session
   ok: conversation list renders from the /mg entity universe
   ok: thread renders with separators, tombstone, quote, chips
   ok: sidebar stays beside the thread; the ☰ toggle collapses and re-expands it
   ok: mobile drawer: collapsed default, overlay open, select closes it
   ok: desktop two-pane navigation via the sidebar column
   ok: message Details dialog shows inspector data from the served items lane
   ok: search finds the message and deep-links to its thread
   ok: cold /apps/missy/message/<uuid> deep link resolves and anchors
   ok: cold offline boot paints the cached shell
   ok: no page errors through the whole run
   E2E PASSED
   ```
4. **Visual repro** (`--serve-only`, Playwright MCP, login operator/secret,
   Luca chat opened — "8 messages recorded") — PASS. Desktop dark
   (1280×800, `prefers-color-scheme: dark` emulated) shows every required
   treatment: the `+65 … joined from the community` system line centered/
   muted italic with no bubble, the Mei bubble pair with the second row
   unlabeled (and Mei's label re-anchored after the system line — R6
   visible), the muted-italic `unknown` label, and the `audio` kind chip
   (`sticker` chip too). Light desktop and narrow 400px dark render the
   same treatments through the same variables.

Screenshots (UNTRACKED, worktree root, `msgstruct-` prefix):

- `/home/kureshii/.wt/missy-message-structure/msgstruct-dark-desktop.png`
- `/home/kureshii/.wt/missy-message-structure/msgstruct-light-desktop.png`
- `/home/kureshii/.wt/missy-message-structure/msgstruct-narrow-dark.png`

Screenshot note: the app scrolls in an internal `.thread-scroll` container,
so "full-page" capture is the app shell at viewport height — the bottom-most
sticker row clips at the desktop shots' lower edge; every gate-required
element is fully visible in the dark-desktop shot.

## Deviations from rulings

1. **R5 kind-tag placement (within the ruling's letter):** the brief says
   "one small muted tag chip near the body"; I render the chip *inside* the
   bubble, above quote/body, not as a sibling outside it. Reason: audio and
   sticker facts in the real importer vocabulary carry empty bodies (voice
   notes/stickers have no caption), and an outside chip above an empty
   bubble reads as a broken empty pill; inside, the tag carries the row.
   All ruling constraints hold: lowercase kind word, no emoji glyphs,
   text/system/tombstone untagged, existing attachment chips untouched.
2. No other deviations. R1–R4, R6–R8 implemented as written; no prompt/brief
   conflicts encountered. Scope guards held: no merge, no deploy, LogList/
   sidebar styles untouched (`git diff 6ce22fc..HEAD -- packages/web/src/styles.css`
   touches only the `.msg` region), no new dependencies, no API/query-shape
   changes.

## Environment notes

- `npm ci` run once in the worktree before testing (worktree had no
  node_modules). Awt heartbeat run at start and mid-work. Serve-only
  platform stopped after the visual repro (verified gone by ps). Worktree
  left in place with `msgstruct-*.png` untracked — parent handles teardown.
