# Movie Theme Retro

Shareable **sprint retrospective** with a cinema vibe: four columns (**Hit / Flop / Plot twist / Next sequel**), **sticky notes** in a **scrollable grid** (see more cards at once), **drag-and-drop** to move notes between columns, optional **anonymous** posting or **name + avatar**, **❤️ / 💔** reactions (sorted by net score in vote phase), **shared timer**, **theater audience** (8 seats: who’s here vs who “missed the movie”), **PDF export** of the full board, and an **action tracker** (each **Next sequel** note can be tracked **once**). Powered by Supabase **realtime**.

## Stack

- Vite + TypeScript (vanilla)
- [Supabase](https://supabase.com) (Postgres + Row Level Security + Realtime)

## Local setup

1. Copy environment variables:

   ```bash
   cp .env.example .env
   ```

   Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from **Supabase → Project Settings → API**.

2. In the Supabase **SQL Editor**, run the script below.  
   It is safe if you already have older tables: **`create table if not exists` does not add new columns**, so the **`alter table … add column if not exists`** block below runs next and adds `timer_phase` / card identity columns before any policy references them.

   ```sql
   -- Sessions (one per retro board) + shared timer
   create table if not exists public.retro_sessions (
     id uuid primary key default gen_random_uuid(),
     movie_title text not null default 'Untitled Sprint Premiere'
       check (char_length(movie_title) >= 1 and char_length(movie_title) <= 120),
     timer_phase text default 'idle',
     timer_ends_at timestamptz,
     created_at timestamptz not null default now()
   );

   -- If the table already existed without timer columns, add them here (required before RLS policies)
   alter table public.retro_sessions
     add column if not exists timer_phase text default 'idle',
     add column if not exists timer_ends_at timestamptz;

   update public.retro_sessions
     set timer_phase = coalesce(nullif(trim(timer_phase), ''), 'idle')
     where timer_phase is null;

   alter table public.retro_sessions
     alter column timer_phase set default 'idle';

   alter table public.retro_sessions
     drop constraint if exists retro_sessions_timer_phase_check;
   alter table public.retro_sessions
     add constraint retro_sessions_timer_phase_check
     check (timer_phase in ('idle', 'collect', 'vote', 'discuss'));

   alter table public.retro_sessions
     alter column timer_phase set not null;

   -- Sticky notes per column (identity + optional name)
   create table if not exists public.retro_cards (
     id uuid primary key default gen_random_uuid(),
     session_id uuid not null references public.retro_sessions (id) on delete cascade,
     column_key text not null
       check (column_key in (
         'hit_scenes',
         'flop_scenes',
         'plot_twist',
         'next_sequel'
       )),
     body text not null
       check (char_length(body) >= 1 and char_length(body) <= 300),
     is_anonymous boolean not null default true,
     display_name text,
     avatar_emoji text not null default '🎬',
     created_at timestamptz not null default now(),
     constraint retro_cards_display_name_len check (
       display_name is null or char_length(display_name) <= 40
     ),
     constraint retro_cards_display_consistency check (
       (is_anonymous = true and display_name is null)
       or (
         is_anonymous = false
         and display_name is not null
         and char_length(display_name) >= 1
       )
     )
   );

   -- Older retro_cards without identity columns
   alter table public.retro_cards
     add column if not exists is_anonymous boolean default true,
     add column if not exists display_name text,
     add column if not exists avatar_emoji text default '🎬';

   update public.retro_cards set is_anonymous = coalesce(is_anonymous, true);
   update public.retro_cards set display_name = null where is_anonymous = true;
   update public.retro_cards
     set is_anonymous = true,
         display_name = null
     where is_anonymous = false
       and (display_name is null or trim(display_name) = '');
   update public.retro_cards
     set avatar_emoji = coalesce(nullif(trim(avatar_emoji), ''), '🎬');

   alter table public.retro_cards alter column is_anonymous set default true;
   alter table public.retro_cards alter column avatar_emoji set default '🎬';

   alter table public.retro_cards
     drop constraint if exists retro_cards_display_name_len;
   alter table public.retro_cards
     add constraint retro_cards_display_name_len check (
       display_name is null or char_length(display_name) <= 40
     );

   alter table public.retro_cards
     drop constraint if exists retro_cards_display_consistency;
   alter table public.retro_cards
     add constraint retro_cards_display_consistency check (
       (is_anonymous = true and display_name is null)
       or (
         is_anonymous = false
         and display_name is not null
         and char_length(display_name) >= 1
       )
     );

   alter table public.retro_cards alter column is_anonymous set not null;
   alter table public.retro_cards alter column avatar_emoji set not null;

   -- One reaction per browser per card: +1 = heart, -1 = broken heart (toggle / switch via update or delete)
   create table if not exists public.retro_votes (
     id uuid primary key default gen_random_uuid(),
     card_id uuid not null references public.retro_cards (id) on delete cascade,
     voter_key text not null check (char_length(voter_key) between 8 and 128),
     vote_value smallint not null default 1,
     created_at timestamptz not null default now(),
     unique (card_id, voter_key)
   );

   alter table public.retro_votes
     add column if not exists vote_value smallint default 1;
   update public.retro_votes set vote_value = 1 where vote_value is null;
   alter table public.retro_votes alter column vote_value set not null;
   alter table public.retro_votes alter column vote_value set default 1;
   alter table public.retro_votes
     drop constraint if exists retro_votes_value_check;
   alter table public.retro_votes
     add constraint retro_votes_value_check check (vote_value in (-1, 1));

   create index if not exists retro_votes_card_id on public.retro_votes (card_id);

   -- Include full row on DELETE for realtime (optional but recommended)
   alter table public.retro_votes replica identity full;

   -- Action items (from “Next sequel” or manual)
   create table if not exists public.retro_tasks (
     id uuid primary key default gen_random_uuid(),
     session_id uuid not null references public.retro_sessions (id) on delete cascade,
     body text not null check (char_length(body) >= 1 and char_length(body) <= 500),
     done boolean not null default false,
     source_card_id uuid references public.retro_cards (id) on delete set null,
     created_at timestamptz not null default now()
   );

   create index if not exists retro_tasks_session on public.retro_tasks (session_id, created_at);

   -- One Action tracker row per source note (Next sequel): remove older duplicates first
   delete from public.retro_tasks t
   where t.id in (
     select id from (
       select id,
         row_number() over (
           partition by session_id, source_card_id
           order by created_at asc, id asc
         ) as rn
       from public.retro_tasks
       where source_card_id is not null
     ) sub
     where sub.rn > 1
   );

   drop index if exists public.retro_tasks_session_source_unique;
   create unique index retro_tasks_session_source_unique
     on public.retro_tasks (session_id, source_card_id)
     where source_card_id is not null;

   -- Theater audience: 8 seats per session (names + present / missed)
   create table if not exists public.retro_seats (
     id uuid primary key default gen_random_uuid(),
     session_id uuid not null references public.retro_sessions (id) on delete cascade,
     seat_index int not null check (seat_index >= 1 and seat_index <= 8),
     occupant_name text,
     presence text not null default 'present',
     updated_at timestamptz not null default now(),
     unique (session_id, seat_index)
   );

   alter table public.retro_seats
     drop constraint if exists retro_seats_presence_check;
   alter table public.retro_seats
     add constraint retro_seats_presence_check
     check (presence in ('present', 'missed'));

   alter table public.retro_seats
     drop constraint if exists retro_seats_name_len;
   alter table public.retro_seats
     add constraint retro_seats_name_len check (
       occupant_name is null or char_length(occupant_name) <= 40
     );

   create index if not exists retro_seats_session
     on public.retro_seats (session_id, seat_index);

   create index if not exists retro_cards_session_column_created
     on public.retro_cards (session_id, column_key, created_at desc);

   alter table public.retro_cards replica identity full;

   alter table public.retro_sessions enable row level security;
   alter table public.retro_cards enable row level security;
   alter table public.retro_votes enable row level security;
   alter table public.retro_tasks enable row level security;
   alter table public.retro_seats enable row level security;

   drop policy if exists "retro_sessions_select" on public.retro_sessions;
   drop policy if exists "retro_sessions_insert" on public.retro_sessions;
   drop policy if exists "retro_sessions_update" on public.retro_sessions;
   drop policy if exists "retro_cards_select" on public.retro_cards;
   drop policy if exists "retro_cards_insert" on public.retro_cards;
   drop policy if exists "retro_cards_update" on public.retro_cards;
   drop policy if exists "retro_votes_select" on public.retro_votes;
   drop policy if exists "retro_votes_insert" on public.retro_votes;
   drop policy if exists "retro_votes_update" on public.retro_votes;
   drop policy if exists "retro_votes_delete" on public.retro_votes;
   drop policy if exists "retro_tasks_select" on public.retro_tasks;
   drop policy if exists "retro_tasks_insert" on public.retro_tasks;
   drop policy if exists "retro_tasks_update" on public.retro_tasks;
   drop policy if exists "retro_seats_select" on public.retro_seats;
   drop policy if exists "retro_seats_insert" on public.retro_seats;
   drop policy if exists "retro_seats_update" on public.retro_seats;

   create policy "retro_sessions_select"
     on public.retro_sessions for select using (true);

   create policy "retro_sessions_insert"
     on public.retro_sessions for insert
     with check (
       char_length(movie_title) >= 1 and char_length(movie_title) <= 120
     );

   create policy "retro_sessions_update"
     on public.retro_sessions for update
     using (true)
     with check (
       char_length(movie_title) >= 1 and char_length(movie_title) <= 120
     );

   create policy "retro_cards_select"
     on public.retro_cards for select using (true);

   create policy "retro_cards_insert"
     on public.retro_cards for insert
     with check (
       session_id in (select id from public.retro_sessions)
       and char_length(body) >= 1
       and char_length(body) <= 300
     );

   create policy "retro_cards_update"
     on public.retro_cards for update
     using (true)
     with check (
       char_length(body) >= 1
       and char_length(body) <= 300
       and column_key in (
         'hit_scenes',
         'flop_scenes',
         'plot_twist',
         'next_sequel'
       )
     );

   create policy "retro_votes_select"
     on public.retro_votes for select using (true);

   create policy "retro_votes_insert"
     on public.retro_votes for insert
     with check (
       card_id in (select id from public.retro_cards)
       and char_length(voter_key) >= 8
       and vote_value in (-1, 1)
     );

   create policy "retro_votes_update"
     on public.retro_votes for update
     using (true)
     with check (
       card_id in (select id from public.retro_cards)
       and vote_value in (-1, 1)
     );

   create policy "retro_votes_delete"
     on public.retro_votes for delete
     using (true);

   create policy "retro_tasks_select"
     on public.retro_tasks for select using (true);

   create policy "retro_tasks_insert"
     on public.retro_tasks for insert
     with check (
       session_id in (select id from public.retro_sessions)
       and char_length(body) >= 1
     );

   create policy "retro_tasks_update"
     on public.retro_tasks for update
     using (true)
     with check (true);

   create policy "retro_seats_select"
     on public.retro_seats for select using (true);

   create policy "retro_seats_insert"
     on public.retro_seats for insert
     with check (
       session_id in (select id from public.retro_sessions)
       and seat_index between 1 and 8
       and presence in ('present', 'missed')
       and (occupant_name is null or char_length(occupant_name) <= 40)
     );

   create policy "retro_seats_update"
     on public.retro_seats for update
     using (true)
     with check (
       seat_index between 1 and 8
       and presence in ('present', 'missed')
       and (occupant_name is null or char_length(occupant_name) <= 40)
     );
   ```

3. Enable **Realtime** for live boards (Dashboard → **Database** → **Replication**, or SQL).  
   Ignore errors if a table is already in the publication.

   ```sql
   alter publication supabase_realtime add table public.retro_cards;
   alter publication supabase_realtime add table public.retro_votes;
   alter publication supabase_realtime add table public.retro_tasks;
   alter publication supabase_realtime add table public.retro_sessions;
   alter publication supabase_realtime add table public.retro_seats;
   ```

4. Install and run:

   ```bash
   npm install
   npm run dev
   ```

Open the URL shown (e.g. `http://localhost:5173`). Use **Start new retro**, then **Copy share link** so teammates can join the same board.

Routing uses the hash: `https://yoursite.com/#/s/<session-uuid>` so static hosts work without SPA rewrites.

## Upgrading from an older DB

If you already created `retro_sessions` / `retro_cards` **without** timer columns, votes, or tasks, run this **before** the `create table` lines for `retro_votes` / `retro_tasks` (or run the full script on a fresh project instead).

```sql
alter table public.retro_sessions
  add column if not exists timer_phase text default 'idle',
  add column if not exists timer_ends_at timestamptz;

update public.retro_sessions set timer_phase = coalesce(timer_phase, 'idle');

alter table public.retro_sessions
  drop constraint if exists retro_sessions_timer_phase_check;
alter table public.retro_sessions
  add constraint retro_sessions_timer_phase_check
  check (timer_phase in ('idle', 'collect', 'vote', 'discuss'));

alter table public.retro_cards
  add column if not exists is_anonymous boolean default true,
  add column if not exists display_name text,
  add column if not exists avatar_emoji text default '🎬';

update public.retro_cards set is_anonymous = coalesce(is_anonymous, true);
update public.retro_cards set display_name = null where is_anonymous = true;
update public.retro_cards set avatar_emoji = coalesce(nullif(trim(avatar_emoji), ''), '🎬');

alter table public.retro_cards alter column is_anonymous set default true;
alter table public.retro_cards alter column avatar_emoji set default '🎬';

-- Optional: add the same named constraints as a new install (skip if it errors)
alter table public.retro_cards drop constraint if exists retro_cards_display_name_len;
alter table public.retro_cards add constraint retro_cards_display_name_len
  check (display_name is null or char_length(display_name) <= 40);

alter table public.retro_cards drop constraint if exists retro_cards_display_consistency;
alter table public.retro_cards add constraint retro_cards_display_consistency check (
  (is_anonymous = true and display_name is null)
  or (is_anonymous = false and display_name is not null and char_length(display_name) >= 1)
);
```

Then create `retro_votes` and `retro_tasks`, policies, and realtime publication as in step 2–3.

### Adding theater seats to an existing database

If your project already has the other tables but not **`retro_seats`**, run the **`retro_seats` block** (table + constraints + index + `enable row level security` + the three **`retro_seats_*` policies**) from step 2 above, then:

```sql
alter publication supabase_realtime add table public.retro_seats;
```

(Re-run is safe if the table is already in the publication.)

## Error: `column "timer_phase" does not exist`

Your `retro_sessions` table was created **before** timer columns existed. `create table if not exists` does not alter old tables.

**Quick fix** — run this in the SQL Editor **first**, then run the full script from step 2 (or continue from policies if the rest is already applied):

```sql
alter table public.retro_sessions
  add column if not exists timer_phase text default 'idle',
  add column if not exists timer_ends_at timestamptz;

update public.retro_sessions
  set timer_phase = coalesce(nullif(trim(timer_phase), ''), 'idle')
  where timer_phase is null;

alter table public.retro_sessions
  drop constraint if exists retro_sessions_timer_phase_check;
alter table public.retro_sessions
  add constraint retro_sessions_timer_phase_check
  check (timer_phase in ('idle', 'collect', 'vote', 'discuss'));

alter table public.retro_sessions
  alter column timer_phase set not null;
```

## Hearts, broken hearts, toggles, and editing notes

If the app expects **❤️ / 💔** toggles and **Edit note** but your database is older, run:

```sql
-- Votes: +1 heart, -1 broken heart (tap again to remove)
alter table public.retro_votes
  add column if not exists vote_value smallint default 1;
update public.retro_votes set vote_value = 1 where vote_value is null;
alter table public.retro_votes alter column vote_value set not null;
alter table public.retro_votes alter column vote_value set default 1;
alter table public.retro_votes drop constraint if exists retro_votes_value_check;
alter table public.retro_votes
  add constraint retro_votes_value_check check (vote_value in (-1, 1));

alter table public.retro_votes replica identity full;

drop policy if exists "retro_votes_insert" on public.retro_votes;
drop policy if exists "retro_votes_update" on public.retro_votes;
drop policy if exists "retro_votes_delete" on public.retro_votes;

create policy "retro_votes_insert"
  on public.retro_votes for insert
  with check (
    card_id in (select id from public.retro_cards)
    and char_length(voter_key) >= 8
    and vote_value in (-1, 1)
  );

create policy "retro_votes_update"
  on public.retro_votes for update
  using (true)
  with check (
    card_id in (select id from public.retro_cards)
    and vote_value in (-1, 1)
  );

create policy "retro_votes_delete"
  on public.retro_votes for delete
  using (true);

drop policy if exists "retro_cards_update" on public.retro_cards;
create policy "retro_cards_update"
  on public.retro_cards for update
  using (true)
  with check (
    char_length(body) >= 1
    and char_length(body) <= 300
    and column_key in (
      'hit_scenes',
      'flop_scenes',
      'plot_twist',
      'next_sequel'
    )
  );

delete from public.retro_tasks t
where t.id in (
  select id from (
    select id,
      row_number() over (
        partition by session_id, source_card_id
        order by created_at asc, id asc
      ) as rn
    from public.retro_tasks
    where source_card_id is not null
  ) sub
  where sub.rn > 1
);

drop index if exists public.retro_tasks_session_source_unique;
create unique index retro_tasks_session_source_unique
  on public.retro_tasks (session_id, source_card_id)
  where source_card_id is not null;

alter table public.retro_cards replica identity full;
```

## Error: `could not create unique index "retro_tasks_session_source_unique"` (23505)

That means **duplicate tracker rows** already exist for the same note (`session_id` + `source_card_id`) — e.g. **Track** was clicked twice before the unique index existed.

**Fix** — run in the SQL Editor **in this order**:

1. **Remove duplicates**, keeping the **oldest** row per `(session_id, source_card_id)`:

```sql
delete from public.retro_tasks t
where t.id in (
  select id from (
    select id,
      row_number() over (
        partition by session_id, source_card_id
        order by created_at asc, id asc
      ) as rn
    from public.retro_tasks
    where source_card_id is not null
  ) sub
  where sub.rn > 1
);
```

2. **Drop the index** if a failed run left it in a bad state (ignore error if it does not exist):

```sql
drop index if exists public.retro_tasks_session_source_unique;
```

3. **Create the index again**:

```sql
create unique index retro_tasks_session_source_unique
  on public.retro_tasks (session_id, source_card_id)
  where source_card_id is not null;
```

Step 2 in the main setup script now runs the same dedupe **before** creating the index, so new installs stay clean.

## Troubleshooting: `TypeError: Failed to fetch`

That message means the browser never got a normal response from Supabase. Check these in order:

1. **Restart the dev server** after editing `.env` (`Ctrl+C`, then `npm run dev`). Vite reads env vars only at startup.
2. **`VITE_SUPABASE_URL` shape** — must be exactly the project base, e.g. `https://abcdefghijklmnop.supabase.co`  
   - No trailing `/` needed (the app strips it).  
   - Do **not** paste the REST path only; do **not** append `/rest/v1`.
3. **Un-pause the project** — on the free tier, idle projects pause; open the Supabase dashboard and resume if prompted.
4. **Network / extensions** — try another network, disable VPN, or try Incognito with ad blockers off (some block `*.supabase.co`).
5. **Sanity check in the browser** — open `https://YOUR_REF.supabase.co/rest/v1/` (your real URL). You should see a JSON message about the API key, not a blank “can’t connect” page.

If DevTools → **Network** shows the request in red, click it and note the **Request URL** and error (blocked, CORS, `ERR_NAME_NOT_RESOLVED`, etc.) — that pinpoints the cause.

## Deploy (Vercel / Netlify)

1. Connect the `movie-theme-retro` folder as a static site (build command `npm run build`, output directory `dist`).
2. Set the same env vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

Security note: the anon key is public in the browser; RLS above allows any client to create sessions and cards. For internal team use this is usually enough. For stricter control, add rate limiting (e.g. Edge Functions) or facilitator-only policies later.

## Column map

| Key           | UI              | Meaning              |
|---------------|-----------------|----------------------|
| `hit_scenes`  | Hit scenes      | What went well       |
| `flop_scenes` | Flop scenes     | What went wrong      |
| `plot_twist`  | Plot twist      | Unexpected issues    |
| `next_sequel` | Next sequel     | Action items         |

The **Title** row is `retro_sessions.movie_title` (🎥 sprint as a movie name).
