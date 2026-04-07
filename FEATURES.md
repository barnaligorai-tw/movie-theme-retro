# Movie Theme Retro — What We Implemented

This document summarizes the **product features** and **technical implementation** of the app in this folder. Database setup, SQL, and deployment steps remain in [README.md](./README.md).

---

## Product overview

A **shareable, real-time sprint retrospective** framed as a **movie**: name the sprint like a film, collect ideas in four themed columns, react with hearts, timebox phases, and track follow-ups. Anyone with the **board link** can participate **without signing in** (anonymous key + Row Level Security in Supabase).

---

## Features implemented

### Board structure

| Area | Description |
|------|-------------|
| **Title** | One “movie title” per retro session (e.g. “Fast & Furious Sprint”), editable on the board. |
| **Hit scenes** | What went well |
| **Flop scenes** | What went wrong |
| **Plot twist** | Unexpected issues |
| **Next sequel** | Action items |

### Sticky notes

- Add notes per column (text up to 300 characters).
- **Sticky-note** styling (warm gradient cards) in a **responsive grid** inside each column so many notes are visible without only vertical stacking.
- **Scrollable** column area with **sticky column headers** while scrolling.
- Long preview text is **line-clamped** on the card; **Edit note** opens the full text in a textarea.

### Identity (optional)

- **Post anonymously** (default): shows as “Anonymous” on the card.
- Uncheck to set **screen name** + **avatar emoji**; stored on each new card; name/avatar preferences saved in `localStorage` per session.

### Reactions (hearts)

- **Heart** and **broken heart** per note (not a single “like” only).
- **Tap again** on the same reaction to **remove** it.
- Switching heart ↔ broken heart **updates** the same vote row (one reaction per browser per card).
- Counts shown next to **❤️** and **💔**.
- During the **Vote** timer phase, notes sort by **net score** (hearts minus broken hearts).

### Drag and drop

- **Drag** a note from one column and **drop** it on another column’s note area to **move** it (`column_key` updated in the database).
- Visual **drop highlight** on the target column.
- Interactive controls (buttons) are `draggable="false"` so clicks don’t start drags.
- Other participants see moves via **Realtime** on `retro_cards`.

### Shared timer

- Phases: **5m Ideas**, **5m Vote**, **10m Discuss**, **Stop**.
- Stored on `retro_sessions` (`timer_phase`, `timer_ends_at`); **countdown** synced for everyone via Realtime.
- Respects **`prefers-reduced-motion`** on the landing “curtains” intro.

### Action tracker

- From **Next sequel** only: **Track** copies the note into **Action tracker** (checklist below the board).
- Each source note can be tracked **only once**: unique index on `(session_id, source_card_id)` plus UI (**✓ Tracked** / duplicate handling).
- Tasks can be marked **done**; updates sync in real time.
- README includes **dedupe SQL** if duplicates existed before the unique index (error 23505).

### Sharing & routing

- **Start new retro** creates a session; URL uses a hash: `#/s/<session-uuid>` so static hosting works without SPA rewrites.
- **Copy share link** copies the full URL with hash.
- **New retro** link returns to the home screen.

### Theater audience (8 seats)

- **Roll-call** row under the marquee: eight “seats” with a name field and **Here** vs **Missed it** (playful copy for who attended the retro vs who skipped the “sprint movie”).
- Rows live in **`retro_seats`** (one row per seat index per session); the app **inserts missing seats 1–8** on first load.
- Updates sync over **Realtime** so everyone sees the same seating chart.

### PDF export

- **Export PDF** downloads a wrap-up document: movie title, export time, seat roll-call, all column notes (numbered), and the action tracker checklist.
- Implemented with **jsPDF** (`src/pdfExport.ts`); filenames look like `retro-<slug>-<date>.pdf`.

### Landing page

- **Movie-themed** intro with optional curtain animation (skippable).
- If Supabase env vars are missing, shows setup instructions instead of **Start new retro**.

### Error handling

- Network failures to Supabase show an **inline** message with troubleshooting hints (not only `alert`).
- Humanized messages for common DB errors (e.g. missing tables) where applicable.

---

## Technical stack

| Layer | Choice |
|-------|--------|
| UI | **Vite** + **TypeScript** (vanilla DOM, no React) |
| Backend | **Supabase** (Postgres, RLS, Realtime publications) |
| Fonts | **Bebas Neue** + **DM Sans** (Google Fonts) |

### Main source files

| File | Role |
|------|------|
| `src/main.ts` | Hash routing (`#/`, `#/s/:id`), landing vs board |
| `src/board.ts` | Columns, cards, votes, drag-drop, timer UI, tasks, theater seats, Realtime subscriptions |
| `src/pdfExport.ts` | Build and download the retro summary PDF |
| `src/session.ts` | Create/fetch session, movie title, timer updates |
| `src/supabase.ts` | Client init, URL normalization |
| `src/identity.ts` | `voter_key`, saved display name & avatar |
| `src/types.ts` | Column keys, session/card/task types |
| `src/errors.ts` | Friendly error text for network / schema issues |
| `src/style.css` | Theme, grid, glass panels, drag states |

### Database (high level)

- **`retro_sessions`** — movie title, timer fields.
- **`retro_cards`** — notes; `column_key`, body, anonymous/name/avatar.
- **`retro_votes`** — one row per `(card_id, voter_key)` with `vote_value` ∈ {1, -1}.
- **`retro_tasks`** — action items; optional `source_card_id`; unique per session when tracking from a card.
- **`retro_seats`** — eight seats per session (`seat_index` 1–8), optional `occupant_name`, `presence` ∈ {present, missed}.

Realtime enabled on: `retro_cards`, `retro_sessions`, `retro_votes`, `retro_tasks`, `retro_seats` (see README).

### Environment

- `VITE_SUPABASE_URL` — project URL (`https://<ref>.supabase.co`).
- `VITE_SUPABASE_ANON_KEY` — anon public key.

---

## Documentation map

- **[README.md](./README.md)** — install, full SQL (including migrations, dedupe, policies, Realtime), troubleshooting (fetch errors, `timer_phase`, unique index 23505), deploy.
- **This file (`FEATURES.md`)** — what the app does and how it’s structured in code.

---

## Optional future ideas (not implemented)

- Facilitator-only locks (e.g. title or timer).
- Export board to PNG or a richer PDF layout.
- Rate limiting / CAPTCHA for public boards.
- Unvote or edit history audit.
