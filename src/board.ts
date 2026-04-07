import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import {
  AVATAR_CHOICES,
  COLUMNS,
  type ColumnKey,
  type RetroCard,
  type RetroSeat,
  type RetroSession,
  type RetroTask,
  type TimerPhase,
} from './types'
import { exportRetroBoardPdf } from './pdfExport'
import {
  getSavedAvatar,
  getSavedDisplayName,
  getVoterKey,
  saveAvatar,
  saveDisplayName,
} from './identity'
import { updateMovieTitle, updateSessionTimer } from './session'

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const PHASE_MINUTES: Record<Exclude<TimerPhase, 'idle'>, number> = {
  collect: 5,
  vote: 5,
  discuss: 10,
}

function phaseLabel(p: TimerPhase): string {
  switch (p) {
    case 'collect':
      return 'Add ideas'
    case 'vote':
      return 'Vote'
    case 'discuss':
      return 'Discussion'
    default:
      return 'Not running'
  }
}

export function mountBoard(
  root: HTMLElement,
  client: SupabaseClient,
  session: RetroSession
): () => void {
  const sessionId = session.id
  const voterKey = getVoterKey()
  const cardsByColumn = new Map<ColumnKey, RetroCard[]>()
  for (const { key } of COLUMNS) cardsByColumn.set(key, [])

  type VoteTally = { up: number; down: number }
  const voteTally = new Map<string, VoteTally>()
  const myVoteMeta = new Map<string, { id: string; value: 1 | -1 }>()
  const seenVoteIds = new Set<string>()
  const suppressVoteEventIds = new Set<string>()
  const trackedSourceIds = new Set<string>()
  const seatsByIndex = new Map<number, RetroSeat>()
  const seatNameDebounce = new Map<number, ReturnType<typeof setTimeout>>()
  let tasks: RetroTask[] = []
  let timerPhase: TimerPhase = session.timer_phase
  let timerEndsAt: string | null = session.timer_ends_at

  let channels: RealtimeChannel[] = []
  let titleDebounce: ReturnType<typeof setTimeout> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null

  root.innerHTML = `
    <div class="board-shell">
      <header class="board-top">
        <a href="#/" class="link-home" data-home>← New retro</a>
        <button type="button" class="btn-copy" data-copy>Copy share link</button>
      </header>

      <section class="timer-panel" aria-label="Retro timer">
        <div class="timer-display">
          <span class="timer-phase" data-timer-phase>${escapeHtml(phaseLabel(timerPhase))}</span>
          <span class="timer-countdown" data-timer-countdown>—</span>
        </div>
        <div class="timer-actions">
          <button type="button" class="btn-timer" data-start-collect>5m · Ideas</button>
          <button type="button" class="btn-timer" data-start-vote>5m · Vote</button>
          <button type="button" class="btn-timer" data-start-discuss>10m · Discuss</button>
          <button type="button" class="btn-timer btn-timer-quiet" data-stop-timer>Stop</button>
        </div>
        <p class="timer-hint">Everyone sees the same phase — use for timeboxed retro flow.</p>
      </section>

      <div class="marquee-wrap" aria-label="Sprint movie title">
        <span class="marquee-label" aria-hidden="true">🎥 Title</span>
        <input
          type="text"
          class="marquee-input"
          maxlength="120"
          value="${escapeHtml(session.movie_title)}"
          aria-label="Sprint as a movie name"
          data-title
        />
      </div>
      <p class="marquee-hint">Suggest a movie name that suits this sprint.</p>

      <section class="theater-audience" aria-label="Theater audience roll call">
        <div class="theater-audience-top">
          <div class="theater-audience-titles">
            <h2 class="theater-heading">Tonight’s audience</h2>
            <p class="theater-sub">Who’s here for the premiere — and who “mysteriously missed” the sprint movie?</p>
          </div>
          <button type="button" class="btn-export-pdf" data-export-pdf title="Download board as PDF when the retro is done">
            Export PDF
          </button>
        </div>
        <div class="theater-screen" aria-hidden="true">
          <span class="theater-screen-glow">NOW SHOWING</span>
        </div>
        <div class="theater-seats" data-theater-seats></div>
        <p class="theater-foot">8 seats · names sync for everyone · drag notes below like changing scenes</p>
      </section>

      <section class="contributor-bar" aria-label="How you appear on new notes">
        <label class="toggle-anon">
          <input type="checkbox" data-anon-toggle checked />
          <span>Post anonymously</span>
        </label>
        <div class="name-avatar-row" data-name-row hidden>
          <label class="name-field">
            <span>Screen name</span>
            <input type="text" data-display-name maxlength="40" placeholder="e.g. Alex" />
          </label>
          <label class="avatar-field">
            <span>Avatar</span>
            <select data-avatar-emoji></select>
          </label>
        </div>
      </section>

      <p class="columns-hint">Tip: drag notes between columns. More notes show in a grid so you see more at once.</p>
      <div class="columns" data-columns></div>

      <details class="action-tracker">
        <summary>📌 Action tracker <span class="task-count" data-task-count>(0)</span></summary>
        <p class="action-tracker-hint">Promote items from <strong>Next sequel</strong> with 📌 Track. Check off when done.</p>
        <ul class="task-list" data-task-list></ul>
      </details>

      <p class="status-msg" data-status hidden></p>
    </div>
  `

  const avatarSelect = root.querySelector<HTMLSelectElement>('[data-avatar-emoji]')!
  for (const e of AVATAR_CHOICES) {
    const o = document.createElement('option')
    o.value = e
    o.textContent = e
    avatarSelect.appendChild(o)
  }
  avatarSelect.value = getSavedAvatar(sessionId)
  const nameInput = root.querySelector<HTMLInputElement>('[data-display-name]')!
  nameInput.value = getSavedDisplayName(sessionId)
  const anonToggle = root.querySelector<HTMLInputElement>('[data-anon-toggle]')!
  const nameRow = root.querySelector<HTMLElement>('[data-name-row]')!

  function syncAnonRow() {
    const on = anonToggle.checked
    nameRow.hidden = on
  }
  anonToggle.addEventListener('change', syncAnonRow)
  syncAnonRow()

  nameInput.addEventListener('change', () => saveDisplayName(sessionId, nameInput.value))
  avatarSelect.addEventListener('change', () => saveAvatar(sessionId, avatarSelect.value))

  const columnsEl = root.querySelector<HTMLElement>('[data-columns]')!
  const titleInput = root.querySelector<HTMLInputElement>('[data-title]')!
  const statusEl = root.querySelector<HTMLElement>('[data-status]')!
  const copyBtn = root.querySelector<HTMLButtonElement>('[data-copy]')!
  const phaseEl = root.querySelector<HTMLElement>('[data-timer-phase]')!
  const countdownEl = root.querySelector<HTMLElement>('[data-timer-countdown]')!
  const taskListEl = root.querySelector<HTMLUListElement>('[data-task-list]')!
  const taskCountEl = root.querySelector<HTMLElement>('[data-task-count]')!
  const theaterSeatsEl = root.querySelector<HTMLElement>('[data-theater-seats]')!

  function renderTheater() {
    if (!theaterSeatsEl) return
    const chunks: string[] = []
    for (let i = 1; i <= 8; i++) {
      const s = seatsByIndex.get(i)
      const id = s?.id ? escapeHtml(s.id) : ''
      const name = escapeHtml(s?.occupant_name ?? '')
      const pres = s?.presence === 'missed' ? 'missed' : 'present'
      const hereOn = pres === 'present' ? ' theater-toggle--on' : ''
      const missOn = pres === 'missed' ? ' theater-toggle--on' : ''
      chunks.push(`<div class="theater-seat" data-seat-wrap="${i}">
        <div class="theater-seat-shell">
          <span class="theater-seat-label">Seat ${i}</span>
          <input type="text" class="theater-seat-input" maxlength="40" data-seat-name="${i}" data-seat-id="${id}" placeholder="Name" value="${name}" aria-label="Seat ${i} name" />
          <div class="theater-seat-toggles" role="group" aria-label="Seat ${i} attendance">
            <button type="button" class="theater-toggle${hereOn}" draggable="false" data-seat-pres="${i}" data-presence="present">Here 🎬</button>
            <button type="button" class="theater-toggle${missOn}" draggable="false" data-seat-pres="${i}" data-presence="missed">Missed it 🍿</button>
          </div>
        </div>
      </div>`)
    }
    theaterSeatsEl.innerHTML = `<div class="theater-seats-grid">${chunks.join('')}</div>`

    theaterSeatsEl.querySelectorAll<HTMLInputElement>('[data-seat-name]').forEach((input) => {
      const idx = Number(input.dataset.seatName)
      input.addEventListener('input', () => {
        const prev = seatNameDebounce.get(idx)
        if (prev) clearTimeout(prev)
        seatNameDebounce.set(
          idx,
          setTimeout(() => void persistSeatName(idx, input.value), 450)
        )
      })
    })

    theaterSeatsEl.querySelectorAll<HTMLButtonElement>('[data-seat-pres]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.seatPres)
        const presence = btn.dataset.presence as 'present' | 'missed'
        void persistSeatPresence(idx, presence)
      })
    })
  }

  async function persistSeatName(seatIndex: number, raw: string) {
    seatNameDebounce.delete(seatIndex)
    const row = seatsByIndex.get(seatIndex)
    if (!row?.id) return
    const occupant_name = raw.trim() === '' ? null : raw.trim().slice(0, 40)
    const { error } = await client
      .from('retro_seats')
      .update({ occupant_name })
      .eq('id', row.id)
    if (error) showStatus(error.message, true)
    else seatsByIndex.set(seatIndex, { ...row, occupant_name })
  }

  async function persistSeatPresence(seatIndex: number, presence: 'present' | 'missed') {
    const row = seatsByIndex.get(seatIndex)
    if (!row?.id) return
    const { error } = await client.from('retro_seats').update({ presence }).eq('id', row.id)
    if (error) {
      showStatus(error.message, true)
      return
    }
    seatsByIndex.set(seatIndex, { ...row, presence })
    renderTheater()
  }

  async function loadSeats() {
    const { data, error } = await client
      .from('retro_seats')
      .select('id, session_id, seat_index, occupant_name, presence, updated_at')
      .eq('session_id', sessionId)
      .order('seat_index', { ascending: true })

    if (error) {
      theaterSeatsEl.innerHTML = `<p class="theater-error">Could not load seats. Add table <code>retro_seats</code> from README.</p>`
      showStatus(error.message, true)
      return
    }

    const have = new Set((data ?? []).map((r) => Number(r.seat_index)))
    for (let i = 1; i <= 8; i++) {
      if (have.has(i)) continue
      const ins = await client.from('retro_seats').insert({
        session_id: sessionId,
        seat_index: i,
        occupant_name: null,
        presence: 'present',
      })
      if (ins.error) {
        if (ins.error.code === '23505') continue
        showStatus(ins.error.message, true)
        return
      }
    }

    const res = await client
      .from('retro_seats')
      .select('id, session_id, seat_index, occupant_name, presence, updated_at')
      .eq('session_id', sessionId)
      .order('seat_index', { ascending: true })

    if (res.error) {
      showStatus(res.error.message, true)
      return
    }

    seatsByIndex.clear()
    for (const row of res.data ?? []) {
      const idx = Number(row.seat_index)
      const presence = row.presence === 'missed' ? 'missed' : 'present'
      seatsByIndex.set(idx, {
        id: row.id as string,
        session_id: row.session_id as string,
        seat_index: idx,
        occupant_name: (row.occupant_name as string | null) ?? null,
        presence,
        updated_at: row.updated_at as string | undefined,
      })
    }
    renderTheater()
  }

  function applySeatFromRemote(row: RetroSeat) {
    const idx = Number(row.seat_index)
    if (idx < 1 || idx > 8) return
    seatsByIndex.set(idx, {
      ...row,
      presence: row.presence === 'missed' ? 'missed' : 'present',
    })
    renderTheater()
  }

  function showStatus(msg: string, isError: boolean) {
    statusEl.hidden = false
    statusEl.textContent = msg
    statusEl.classList.toggle('status-error', isError)
    window.setTimeout(() => {
      statusEl.hidden = true
    }, 5000)
  }

  function ensureTally(cardId: string) {
    if (!voteTally.has(cardId)) voteTally.set(cardId, { up: 0, down: 0 })
  }

  function bumpTally(cardId: string, value: number, delta: number) {
    ensureTally(cardId)
    const t = voteTally.get(cardId)!
    if (value === 1) t.up = Math.max(0, t.up + delta)
    else if (value === -1) t.down = Math.max(0, t.down + delta)
  }

  function netScore(cardId: string): number {
    const t = voteTally.get(cardId) ?? { up: 0, down: 0 }
    return t.up - t.down
  }

  function rerenderCardColumn(cardId: string) {
    const card = [...cardsByColumn.values()]
      .flat()
      .find((c) => c.id === cardId)
    if (card) renderCardList(card.column_key)
  }

  function updateTimerDisplay() {
    phaseEl.textContent = phaseLabel(timerPhase)
    if (timerPhase === 'idle' || !timerEndsAt) {
      countdownEl.textContent = '—'
      return
    }
    const end = new Date(timerEndsAt).getTime()
    const now = Date.now()
    const sec = Math.max(0, Math.floor((end - now) / 1000))
    if (sec === 0 && now >= end) {
      countdownEl.textContent = 'Time’s up'
      return
    }
    const m = Math.floor(sec / 60)
    const s = sec % 60
    countdownEl.textContent = `${m}:${s.toString().padStart(2, '0')}`
  }

  function applyTimerRemote(phase: TimerPhase, ends: string | null) {
    timerPhase = phase
    timerEndsAt = ends
    updateTimerDisplay()
  }

  function startTick() {
    if (tickTimer) clearInterval(tickTimer)
    tickTimer = window.setInterval(updateTimerDisplay, 1000)
  }

  async function setTimerPhase(phase: TimerPhase) {
    if (phase === 'idle') {
      const err = (await updateSessionTimer(client, sessionId, 'idle', null)).error
      if (err) showStatus(err, true)
      return
    }
    const mins = PHASE_MINUTES[phase]
    const ends = new Date(Date.now() + mins * 60 * 1000).toISOString()
    const err = (await updateSessionTimer(client, sessionId, phase, ends)).error
    if (err) showStatus(err, true)
  }

  root.querySelector('[data-start-collect]')?.addEventListener('click', () => void setTimerPhase('collect'))
  root.querySelector('[data-start-vote]')?.addEventListener('click', () => void setTimerPhase('vote'))
  root.querySelector('[data-start-discuss]')?.addEventListener('click', () => void setTimerPhase('discuss'))
  root.querySelector('[data-stop-timer]')?.addEventListener('click', () => void setTimerPhase('idle'))

  for (const col of COLUMNS) {
    const section = document.createElement('section')
    section.className = 'column'
    section.dataset.column = col.key
    section.innerHTML = `
      <header class="column-head">
        <span class="column-emoji" aria-hidden="true">${col.emoji}</span>
        <div class="column-titles">
          <h2 class="column-title">${escapeHtml(col.title)}</h2>
          <p class="column-hint">${escapeHtml(col.hint)}</p>
        </div>
      </header>
      <ul class="card-list column-card-grid" data-cards="${col.key}" data-drop-column="${col.key}" aria-live="polite"></ul>
      <form class="card-form" data-form="${col.key}">
        <label class="sr-only" for="input-${col.key}">Sticky note — ${escapeHtml(col.title)}</label>
        <textarea
          id="input-${col.key}"
          class="card-input sticky-input"
          maxlength="300"
          rows="3"
          placeholder="Sticky note…"
          aria-label="${escapeHtml(col.title)}: new sticky note"
        ></textarea>
        <button type="submit" class="btn-submit">Add note</button>
      </form>
    `
    columnsEl.appendChild(section)
  }

  function triggerColumnCelebration(key: ColumnKey) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const colEl = columnsEl.querySelector<HTMLElement>(`[data-column="${key}"]`)
    if (!colEl) return
    const big = key === 'hit_scenes' || key === 'flop_scenes'
    const cls = big ? 'column-celebrate--burst' : 'column-celebrate--soft'
    colEl.classList.remove('column-celebrate--burst', 'column-celebrate--soft')
    void colEl.offsetWidth
    colEl.classList.add(cls)
    const ms = big ? 900 : 480
    window.setTimeout(() => colEl.classList.remove(cls), ms)
  }

  bindColumnDragDrop()

  function authorLine(c: RetroCard): string {
    if (c.is_anonymous) {
      return `<span class="ticket-meta">🎭 Anonymous</span>`
    }
    const name = escapeHtml(c.display_name ?? 'Guest')
    const av = escapeHtml(c.avatar_emoji || '🎬')
    return `<span class="ticket-meta">${av} ${name}</span>`
  }

  function sortCards(list: RetroCard[]): RetroCard[] {
    const out = [...list]
    if (timerPhase === 'vote') {
      out.sort((a, b) => {
        const nb = netScore(b.id)
        const na = netScore(a.id)
        if (nb !== na) return nb - na
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      })
    } else {
      out.sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      )
    }
    return out
  }

  function renderCardList(key: ColumnKey) {
    const ul = root.querySelector<HTMLUListElement>(`[data-cards="${key}"]`)!
    const list = sortCards(cardsByColumn.get(key) ?? [])
    ul.innerHTML = list
      .map((c) => {
        const t = voteTally.get(c.id) ?? { up: 0, down: 0 }
        const mine = myVoteMeta.get(c.id)?.value
        const alreadyTracked = trackedSourceIds.has(c.id)
        const trackBtn =
          c.column_key === 'next_sequel'
            ? alreadyTracked
              ? `<span class="btn-tracked" title="Already in Action tracker">✓ Tracked</span>`
              : `<button type="button" class="btn-track" draggable="false" data-track="${escapeHtml(c.id)}">📌 Track</button>`
            : ''
        return `<li class="ticket-card sticky-note" draggable="true" data-card-id="${escapeHtml(c.id)}" title="Drag into another column">
          <div class="card-drag-row" aria-hidden="true"><span class="card-drag-grip">⠿</span></div>
          ${authorLine(c)}
          <div class="ticket-body-block">
            <p class="ticket-body" data-body-display="${escapeHtml(c.id)}">${escapeHtml(c.body)}</p>
            <textarea class="ticket-body-edit" hidden maxlength="300" rows="3" data-body-edit="${escapeHtml(c.id)}" aria-label="Edit note text"></textarea>
          </div>
          <div class="ticket-actions ticket-actions-reactions">
            <button type="button" class="btn-heart" draggable="false" data-heart="${escapeHtml(c.id)}" aria-label="Heart — tap again to remove" aria-pressed="${mine === 1 ? 'true' : 'false'}">
              <span class="btn-emoji" aria-hidden="true">❤️</span>
              <span data-up-count="${escapeHtml(c.id)}">${t.up}</span>
            </button>
            <button type="button" class="btn-broken" draggable="false" data-broken="${escapeHtml(c.id)}" aria-label="Broken heart — tap again to remove" aria-pressed="${mine === -1 ? 'true' : 'false'}">
              <span class="btn-emoji" aria-hidden="true">💔</span>
              <span data-down-count="${escapeHtml(c.id)}">${t.down}</span>
            </button>
            ${trackBtn}
          </div>
          <div class="ticket-edit-bar">
            <button type="button" class="btn-edit-note" draggable="false" data-edit="${escapeHtml(c.id)}">Edit note</button>
            <span class="ticket-edit-actions" data-edit-actions="${escapeHtml(c.id)}" hidden>
              <button type="button" class="btn-save-note" draggable="false" data-save="${escapeHtml(c.id)}">Save</button>
              <button type="button" class="btn-cancel-note" draggable="false" data-cancel="${escapeHtml(c.id)}">Cancel</button>
            </span>
          </div>
        </li>`
      })
      .join('')

    ul.querySelectorAll<HTMLButtonElement>('[data-heart]').forEach((btn) => {
      btn.addEventListener('click', () => void onHeartToggle(btn.dataset.heart!))
    })
    ul.querySelectorAll<HTMLButtonElement>('[data-broken]').forEach((btn) => {
      btn.addEventListener('click', () => void onBrokenToggle(btn.dataset.broken!))
    })
    ul.querySelectorAll<HTMLButtonElement>('[data-track]').forEach((btn) => {
      btn.addEventListener('click', () => void onTrack(btn.dataset.track!))
    })
    ul.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => startEditNote(btn.dataset.edit!))
    })
    ul.querySelectorAll<HTMLButtonElement>('[data-save]').forEach((btn) => {
      btn.addEventListener('click', () => void saveNoteEdit(btn.dataset.save!))
    })
    ul.querySelectorAll<HTMLButtonElement>('[data-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => cancelEditNote(btn.dataset.cancel!))
    })
  }

  function renderAllColumns() {
    for (const { key } of COLUMNS) renderCardList(key)
  }

  function addCard(card: RetroCard) {
    const list = cardsByColumn.get(card.column_key)
    if (!list) return
    if (list.some((c) => c.id === card.id)) return
    list.push(normalizeCard(card))
    ensureTally(card.id)
    renderCardList(card.column_key)
  }

  function findCard(cardId: string): RetroCard | undefined {
    for (const list of cardsByColumn.values()) {
      const c = list.find((x) => x.id === cardId)
      if (c) return c
    }
    return undefined
  }

  function patchCardFromRemote(row: RetroCard) {
    const list = cardsByColumn.get(row.column_key)
    const i = list?.findIndex((c) => c.id === row.id) ?? -1
    if (list && i >= 0) list[i] = normalizeCard(row)
  }

  function relocateCardInState(row: RetroCard) {
    for (const { key } of COLUMNS) {
      const list = cardsByColumn.get(key)!
      const i = list.findIndex((c) => c.id === row.id)
      if (i >= 0) list.splice(i, 1)
    }
    const nk = row.column_key as ColumnKey
    const list = cardsByColumn.get(nk)!
    list.push(normalizeCard(row))
    list.sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )
  }

  function applyCardUpdateFromRemote(row: RetroCard) {
    const newKey = row.column_key as ColumnKey
    let foundKey: ColumnKey | null = null
    for (const { key } of COLUMNS) {
      if (cardsByColumn.get(key)!.some((c) => c.id === row.id)) {
        foundKey = key
        break
      }
    }
    if (foundKey === null) return
    if (foundKey !== newKey) {
      relocateCardInState(normalizeCard(row))
      renderCardList(foundKey)
      renderCardList(newKey)
    } else {
      patchCardFromRemote(row)
      renderCardList(newKey)
    }
  }

  async function moveCardToColumn(cardId: string, newColumn: ColumnKey) {
    const card = findCard(cardId)
    if (!card || card.column_key === newColumn) return
    const oldKey = card.column_key
    const { error } = await client
      .from('retro_cards')
      .update({ column_key: newColumn })
      .eq('id', cardId)
    if (error) {
      showStatus(error.message, true)
      return
    }
    card.column_key = newColumn
    relocateCardInState(normalizeCard(card))
    renderCardList(oldKey)
    renderCardList(newColumn)
  }

  function syncTrackedFromTasks() {
    trackedSourceIds.clear()
    for (const t of tasks) {
      if (t.source_card_id) trackedSourceIds.add(t.source_card_id)
    }
  }

  function bindColumnDragDrop() {
    for (const col of COLUMNS) {
      const ul = root.querySelector<HTMLUListElement>(
        `ul[data-drop-column="${col.key}"]`
      )
      if (!ul) continue

      ul.addEventListener('dragover', (e) => {
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
        ul.classList.add('card-list--drop-hover')
      })

      ul.addEventListener('dragleave', (e) => {
        const rel = e.relatedTarget as Node | null
        if (rel && ul.contains(rel)) return
        ul.classList.remove('card-list--drop-hover')
      })

      ul.addEventListener('drop', (e) => {
        e.preventDefault()
        ul.classList.remove('card-list--drop-hover')
        const id = e.dataTransfer?.getData('text/plain')
        if (id) void moveCardToColumn(id, col.key)
      })

      ul.addEventListener('dragstart', (e) => {
        const target = e.target as HTMLElement
        const li = target.closest<HTMLLIElement>('li[data-card-id]')
        if (!li || !ul.contains(li)) return
        const id = li.dataset.cardId
        if (!id || !e.dataTransfer) return
        e.dataTransfer.setData('text/plain', id)
        e.dataTransfer.effectAllowed = 'move'
        li.classList.add('ticket-card--dragging')
      })

      ul.addEventListener('dragend', (e) => {
        const target = e.target as HTMLElement
        const li = target.closest('li[data-card-id]')
        li?.classList.remove('ticket-card--dragging')
        root
          .querySelectorAll('.card-list--drop-hover')
          .forEach((el) => el.classList.remove('card-list--drop-hover'))
      })
    }
  }

  function startEditNote(cardId: string) {
    const p = root.querySelector<HTMLElement>(`[data-body-display="${cardId}"]`)
    const ta = root.querySelector<HTMLTextAreaElement>(`[data-body-edit="${cardId}"]`)
    const editBtn = root.querySelector<HTMLButtonElement>(`[data-edit="${cardId}"]`)
    const actions = root.querySelector<HTMLElement>(`[data-edit-actions="${cardId}"]`)
    const card = findCard(cardId)
    if (!p || !ta || !editBtn || !actions || !card) return
    ta.value = card.body
    p.hidden = true
    ta.hidden = false
    editBtn.setAttribute('hidden', '')
    actions.removeAttribute('hidden')
    ta.focus()
  }

  function cancelEditNote(cardId: string) {
    const p = root.querySelector<HTMLElement>(`[data-body-display="${cardId}"]`)
    const ta = root.querySelector<HTMLTextAreaElement>(`[data-body-edit="${cardId}"]`)
    const editBtn = root.querySelector<HTMLButtonElement>(`[data-edit="${cardId}"]`)
    const actions = root.querySelector<HTMLElement>(`[data-edit-actions="${cardId}"]`)
    const card = findCard(cardId)
    if (!p || !ta || !editBtn || !actions || !card) return
    ta.value = card.body
    ta.hidden = true
    p.hidden = false
    editBtn.removeAttribute('hidden')
    actions.setAttribute('hidden', '')
  }

  async function saveNoteEdit(cardId: string) {
    const ta = root.querySelector<HTMLTextAreaElement>(`[data-body-edit="${cardId}"]`)
    const body = ta?.value.trim() ?? ''
    if (!body) {
      showStatus('Note cannot be empty', true)
      return
    }
    const { error } = await client.from('retro_cards').update({ body }).eq('id', cardId)
    if (error) {
      showStatus(error.message, true)
      return
    }
    const card = findCard(cardId)
    if (card) card.body = body
    const p = root.querySelector<HTMLElement>(`[data-body-display="${cardId}"]`)
    const editBtn = root.querySelector<HTMLButtonElement>(`[data-edit="${cardId}"]`)
    const actions = root.querySelector<HTMLElement>(`[data-edit-actions="${cardId}"]`)
    if (ta) ta.hidden = true
    if (p) {
      p.textContent = body
      p.hidden = false
    }
    editBtn?.removeAttribute('hidden')
    actions?.setAttribute('hidden', '')
  }

  function normalizeCard(c: RetroCard): RetroCard {
    return {
      ...c,
      is_anonymous: c.is_anonymous !== false,
      display_name: c.display_name ?? null,
      avatar_emoji: c.avatar_emoji ?? '🎬',
    }
  }

  async function onHeartToggle(cardId: string) {
    const meta = myVoteMeta.get(cardId)
    if (meta?.value === 1) {
      suppressVoteEventIds.add(meta.id)
      const { error } = await client.from('retro_votes').delete().eq('id', meta.id)
      if (error) {
        suppressVoteEventIds.delete(meta.id)
        showStatus(error.message, true)
        return
      }
      seenVoteIds.delete(meta.id)
      bumpTally(cardId, 1, -1)
      myVoteMeta.delete(cardId)
      rerenderCardColumn(cardId)
      return
    }
    if (meta?.value === -1) {
      suppressVoteEventIds.add(meta.id)
      const { error } = await client
        .from('retro_votes')
        .update({ vote_value: 1 })
        .eq('id', meta.id)
      if (error) {
        suppressVoteEventIds.delete(meta.id)
        showStatus(error.message, true)
        return
      }
      bumpTally(cardId, -1, -1)
      bumpTally(cardId, 1, 1)
      myVoteMeta.set(cardId, { id: meta.id, value: 1 })
      rerenderCardColumn(cardId)
      return
    }
    const { data, error } = await client
      .from('retro_votes')
      .insert({ card_id: cardId, voter_key: voterKey, vote_value: 1 })
      .select('id')
      .single()
    if (error) {
      showStatus(error.message, true)
      return
    }
    if (data?.id) {
      seenVoteIds.add(data.id)
      myVoteMeta.set(cardId, { id: data.id, value: 1 })
      bumpTally(cardId, 1, 1)
      rerenderCardColumn(cardId)
    }
  }

  async function onBrokenToggle(cardId: string) {
    const meta = myVoteMeta.get(cardId)
    if (meta?.value === -1) {
      suppressVoteEventIds.add(meta.id)
      const { error } = await client.from('retro_votes').delete().eq('id', meta.id)
      if (error) {
        suppressVoteEventIds.delete(meta.id)
        showStatus(error.message, true)
        return
      }
      seenVoteIds.delete(meta.id)
      bumpTally(cardId, -1, -1)
      myVoteMeta.delete(cardId)
      rerenderCardColumn(cardId)
      return
    }
    if (meta?.value === 1) {
      suppressVoteEventIds.add(meta.id)
      const { error } = await client
        .from('retro_votes')
        .update({ vote_value: -1 })
        .eq('id', meta.id)
      if (error) {
        suppressVoteEventIds.delete(meta.id)
        showStatus(error.message, true)
        return
      }
      bumpTally(cardId, 1, -1)
      bumpTally(cardId, -1, 1)
      myVoteMeta.set(cardId, { id: meta.id, value: -1 })
      rerenderCardColumn(cardId)
      return
    }
    const { data, error } = await client
      .from('retro_votes')
      .insert({ card_id: cardId, voter_key: voterKey, vote_value: -1 })
      .select('id')
      .single()
    if (error) {
      showStatus(error.message, true)
      return
    }
    if (data?.id) {
      seenVoteIds.add(data.id)
      myVoteMeta.set(cardId, { id: data.id, value: -1 })
      bumpTally(cardId, -1, 1)
      rerenderCardColumn(cardId)
    }
  }

  async function onTrack(cardId: string) {
    const col = cardsByColumn.get('next_sequel')
    const card = col?.find((c) => c.id === cardId)
    if (!card) return
    if (trackedSourceIds.has(cardId)) {
      showStatus('This note is already in the Action tracker', false)
      return
    }
    const { error } = await client.from('retro_tasks').insert({
      session_id: sessionId,
      body: card.body,
      source_card_id: cardId,
      done: false,
    })
    if (error) {
      if (/duplicate|unique/i.test(error.message)) {
        trackedSourceIds.add(cardId)
        renderAllColumns()
        showStatus('Already in Action tracker', false)
        return
      }
      showStatus(error.message, true)
      return
    }
    trackedSourceIds.add(cardId)
    renderCardList('next_sequel')
    showStatus('Added to Action tracker', false)
  }

  function renderTasks() {
    taskCountEl.textContent = `(${tasks.filter((t) => !t.done).length} open)`
    taskListEl.innerHTML = tasks
      .slice()
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      )
      .map(
        (t) => `
      <li class="task-row" data-task-id="${escapeHtml(t.id)}">
        <label class="task-check-label">
          <input type="checkbox" data-task-done="${escapeHtml(t.id)}" ${t.done ? 'checked' : ''} />
          <span class="task-body ${t.done ? 'task-done' : ''}">${escapeHtml(t.body)}</span>
        </label>
      </li>`
      )
      .join('')

    taskListEl.querySelectorAll<HTMLInputElement>('[data-task-done]').forEach((cb) => {
      cb.addEventListener('change', () => void toggleTask(cb.dataset.taskDone!, cb.checked))
    })
  }

  async function toggleTask(taskId: string, done: boolean) {
    const { error } = await client.from('retro_tasks').update({ done }).eq('id', taskId)
    if (error) showStatus(error.message, true)
  }

  function addTask(t: RetroTask) {
    if (tasks.some((x) => x.id === t.id)) return
    tasks.push(t)
    if (t.source_card_id) trackedSourceIds.add(t.source_card_id)
    renderTasks()
    renderAllColumns()
  }

  function patchTask(t: RetroTask) {
    const i = tasks.findIndex((x) => x.id === t.id)
    if (i >= 0) tasks[i] = t
    else tasks.push(t)
    renderTasks()
  }

  async function loadCards() {
    const { data, error } = await client
      .from('retro_cards')
      .select(
        'id, session_id, column_key, body, created_at, is_anonymous, display_name, avatar_emoji'
      )
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true })

    if (error) {
      showStatus(error.message, true)
      return
    }
    for (const { key } of COLUMNS) cardsByColumn.set(key, [])
    for (const row of data ?? []) {
      const key = row.column_key as ColumnKey
      if (!cardsByColumn.has(key)) continue
      cardsByColumn.get(key)!.push(normalizeCard(row as RetroCard))
    }
    const ids = (data ?? []).map((r) => r.id as string)
    for (const id of ids) ensureTally(id)
    renderAllColumns()
    await loadVotes(ids)
    renderAllColumns()
  }

  async function refreshVoteTallyForCard(cardId: string) {
    const { data, error } = await client
      .from('retro_votes')
      .select('vote_value')
      .eq('card_id', cardId)
    if (error) return
    let up = 0
    let down = 0
    for (const row of data ?? []) {
      const v = Number(row.vote_value)
      if (v === 1) up++
      else if (v === -1) down++
    }
    voteTally.set(cardId, { up, down })
  }

  async function loadVotes(cardIds: string[]) {
    myVoteMeta.clear()
    seenVoteIds.clear()
    for (const id of cardIds) voteTally.set(id, { up: 0, down: 0 })
    if (cardIds.length === 0) return

    const { data, error } = await client
      .from('retro_votes')
      .select('id, card_id, voter_key, vote_value')
      .in('card_id', cardIds)

    if (error) {
      showStatus(error.message, true)
      return
    }
    for (const row of data ?? []) {
      const vid = row.id as string
      const v = Number(row.vote_value)
      seenVoteIds.add(vid)
      const cid = row.card_id as string
      if (v === 1 || v === -1) bumpTally(cid, v, 1)
      if (row.voter_key === voterKey && (v === 1 || v === -1)) {
        myVoteMeta.set(cid, { id: vid, value: v as 1 | -1 })
      }
    }
  }

  async function loadTasks() {
    const { data, error } = await client
      .from('retro_tasks')
      .select('id, session_id, body, done, source_card_id, created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true })

    if (error) {
      showStatus(error.message, true)
      return
    }
    tasks = (data ?? []) as RetroTask[]
    syncTrackedFromTasks()
    renderTasks()
    renderAllColumns()
  }

  titleInput.addEventListener('input', () => {
    if (titleDebounce) clearTimeout(titleDebounce)
    titleDebounce = setTimeout(async () => {
      titleDebounce = null
      const r = await updateMovieTitle(client, sessionId, titleInput.value)
      if (r.error) showStatus(r.error, true)
    }, 500)
  })

  copyBtn.addEventListener('click', async () => {
    const url = `${window.location.origin}${window.location.pathname}#/s/${sessionId}`
    try {
      await navigator.clipboard.writeText(url)
      showStatus('Link copied to clipboard', false)
    } catch {
      showStatus('Could not copy — copy the URL from the bar', true)
    }
  })

  const exportPdfBtn = root.querySelector<HTMLButtonElement>('[data-export-pdf]')!
  exportPdfBtn.addEventListener('click', () => {
    const seatPayload = []
    for (let i = 1; i <= 8; i++) {
      const s = seatsByIndex.get(i)
      seatPayload.push({
        index: i,
        name: (s?.occupant_name ?? '').trim(),
        presence: (s?.presence === 'missed' ? 'missed' : 'present') as 'present' | 'missed',
      })
    }
    const pdfColTag: Record<ColumnKey, string> = {
      hit_scenes: '[Hit]',
      flop_scenes: '[Flop]',
      plot_twist: '[Twist]',
      next_sequel: '[Next]',
    }
    const columnPayload = COLUMNS.map((c) => ({
      title: `${pdfColTag[c.key]} ${c.title}`,
      items: (cardsByColumn.get(c.key) ?? []).map((card) => {
        const who = card.is_anonymous ? 'Anonymous' : card.display_name?.trim() || 'Guest'
        return `${who}: ${card.body}`
      }),
    }))
    exportRetroBoardPdf({
      movieTitle: titleInput.value.trim() || 'Untitled Sprint Premiere',
      exportedAt: new Date().toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
      seats: seatPayload,
      columns: columnPayload,
      tasks: tasks.map((t) => ({ body: t.body, done: t.done })),
    })
    showStatus('PDF downloaded', false)
  })

  for (const col of COLUMNS) {
    const form = root.querySelector<HTMLFormElement>(`[data-form="${col.key}"]`)!
    const textarea = form.querySelector('textarea')!
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      const body = textarea.value.trim()
      if (!body) return

      const anonymous = anonToggle.checked
      const displayName = anonymous
        ? null
        : nameInput.value.trim().slice(0, 40) || 'Guest'
      if (!anonymous) saveDisplayName(sessionId, nameInput.value)

      const row: Record<string, unknown> = {
        session_id: sessionId,
        column_key: col.key,
        body,
        is_anonymous: anonymous,
        display_name: displayName,
        avatar_emoji: anonymous ? '🎬' : avatarSelect.value.slice(0, 8),
      }

      const { data, error } = await client
        .from('retro_cards')
        .insert(row)
        .select(
          'id, session_id, column_key, body, created_at, is_anonymous, display_name, avatar_emoji'
        )
        .single()

      if (error) {
        showStatus(error.message, true)
        return
      }
      if (data) {
        addCard(data as RetroCard)
        triggerColumnCelebration(col.key)
      }
      textarea.value = ''
    })
  }

  const chCards = client
    .channel(`retro_cards:${sessionId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'retro_cards',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => {
        const row = payload.new as RetroCard
        if (row.session_id !== sessionId) return
        addCard(row)
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'retro_cards',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => {
        const row = payload.new as RetroCard
        if (row.session_id !== sessionId) return
        applyCardUpdateFromRemote(row)
      }
    )
    .subscribe()

  const chVotes = client
    .channel(`retro_votes:${sessionId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'retro_votes' },
      (payload) => {
        const row = payload.new as {
          id: string
          card_id: string
          voter_key: string
          vote_value: number
        }
        if (seenVoteIds.has(row.id)) return
        seenVoteIds.add(row.id)
        const belongs = [...cardsByColumn.values()].some((list) =>
          list.some((c) => c.id === row.card_id)
        )
        if (!belongs) return
        const v = Number(row.vote_value)
        if (v === 1 || v === -1) bumpTally(row.card_id, v, 1)
        if (row.voter_key === voterKey && (v === 1 || v === -1)) {
          myVoteMeta.set(row.card_id, { id: row.id, value: v as 1 | -1 })
        }
        rerenderCardColumn(row.card_id)
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'retro_votes' },
      (payload) => {
        const row = payload.new as {
          id: string
          card_id: string
          voter_key: string
          vote_value: number
        }
        if (suppressVoteEventIds.has(row.id)) {
          suppressVoteEventIds.delete(row.id)
          return
        }
        const old = payload.old as { vote_value?: number }
        const oldV = Number(old?.vote_value)
        const newV = Number(row.vote_value)
        const belongs = [...cardsByColumn.values()].some((list) =>
          list.some((c) => c.id === row.card_id)
        )
        if (!belongs) return
        if (oldV === 1 || oldV === -1) bumpTally(row.card_id, oldV, -1)
        if (newV === 1 || newV === -1) bumpTally(row.card_id, newV, 1)
        if (row.voter_key === voterKey && (newV === 1 || newV === -1)) {
          myVoteMeta.set(row.card_id, { id: row.id, value: newV as 1 | -1 })
        }
        rerenderCardColumn(row.card_id)
      }
    )
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'retro_votes' },
      async (payload) => {
        const old = payload.old as {
          id: string
          card_id: string
          voter_key: string
          vote_value?: number
        }
        if (!old?.card_id) return
        if (suppressVoteEventIds.has(old.id)) {
          suppressVoteEventIds.delete(old.id)
          return
        }
        seenVoteIds.delete(old.id)
        if (old.voter_key === voterKey) myVoteMeta.delete(old.card_id)
        const v = Number(old.vote_value)
        if (v === 1 || v === -1) bumpTally(old.card_id, v, -1)
        else await refreshVoteTallyForCard(old.card_id)
        rerenderCardColumn(old.card_id)
      }
    )
    .subscribe()

  const chSession = client
    .channel(`retro_session:${sessionId}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'retro_sessions',
        filter: `id=eq.${sessionId}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown>
        const phase = row.timer_phase as TimerPhase
        const ends = (row.timer_ends_at as string | null) ?? null
        if (['idle', 'collect', 'vote', 'discuss'].includes(phase)) {
          applyTimerRemote(phase, ends)
          renderAllColumns()
        }
      }
    )
    .subscribe()

  const chTasks = client
    .channel(`retro_tasks:${sessionId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'retro_tasks',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => addTask(payload.new as RetroTask)
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'retro_tasks',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => patchTask(payload.new as RetroTask)
    )
    .subscribe()

  const chSeats = client
    .channel(`retro_seats:${sessionId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'retro_seats',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown>
        applySeatFromRemote({
          id: String(row.id),
          session_id: String(row.session_id),
          seat_index: Number(row.seat_index),
          occupant_name: (row.occupant_name as string | null) ?? null,
          presence: row.presence === 'missed' ? 'missed' : 'present',
        })
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'retro_seats',
        filter: `session_id=eq.${sessionId}`,
      },
      (payload) => {
        const row = payload.new as Record<string, unknown>
        applySeatFromRemote({
          id: String(row.id),
          session_id: String(row.session_id),
          seat_index: Number(row.seat_index),
          occupant_name: (row.occupant_name as string | null) ?? null,
          presence: row.presence === 'missed' ? 'missed' : 'present',
        })
      }
    )
    .subscribe()

  channels = [chCards, chVotes, chSession, chTasks, chSeats]

  applyTimerRemote(timerPhase, timerEndsAt)
  startTick()
  void loadCards()
  void loadTasks()
  void loadSeats()

  return () => {
    if (titleDebounce) clearTimeout(titleDebounce)
    if (tickTimer) clearInterval(tickTimer)
    for (const t of seatNameDebounce.values()) clearTimeout(t)
    seatNameDebounce.clear()
    for (const c of channels) client.removeChannel(c)
  }
}
