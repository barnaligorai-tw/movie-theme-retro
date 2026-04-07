import './style.css'
import { mountBoard } from './board'
import { getSupabase, isConfigured } from './supabase'
import { createSession, fetchSession } from './session'

const app = document.querySelector<HTMLDivElement>('#app')!

function parseSessionIdFromHash(): string | null {
  const m = /^#\/s\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(
    window.location.hash
  )
  return m ? m[1] : null
}

let boardTeardown: (() => void) | null = null

function clearBoard() {
  if (boardTeardown) {
    boardTeardown()
    boardTeardown = null
  }
}

function renderLanding() {
  clearBoard()
  const configured = isConfigured()
  app.innerHTML = `
    <div class="landing grain-overlay">
      <div class="curtain curtain-left" aria-hidden="true"></div>
      <div class="curtain curtain-right" aria-hidden="true"></div>
      <div class="landing-inner">
        <p class="landing-eyebrow">Team retrospective</p>
        <h1 class="landing-title">Movie Theme Retro</h1>
        <p class="landing-lead">
          Name your sprint like a blockbuster, then fill the four columns together — anonymously, in real time.
        </p>
        <div class="landing-credits" aria-label="Credits">
          <p class="landing-credit-line">Producer</p>
          <p class="landing-credit-line">Screenplay</p>
          <p class="landing-credit-line landing-credit-spotlight">
            Directed by <span class="landing-credit-brand">Lenovo TSM</span>
          </p>
        </div>
        ${
          configured
            ? `<button type="button" class="btn-primary" id="start-retro">Start new retro</button>
               <p class="start-error" id="start-error" role="alert" hidden></p>`
            : `<div class="config-missing">
                <p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to <code>.env</code> (see README).</p>
              </div>`
        }
        <p class="landing-foot">⭐ Hit scenes · 💣 Flop scenes · 🎭 Plot twist · 🎯 Next sequel</p>
      </div>
      <button type="button" class="skip-curtains" id="skip-curtains">Skip intro</button>
    </div>
  `

  const skip = document.getElementById('skip-curtains')
  skip?.addEventListener('click', () => {
    document.querySelector('.landing')?.classList.add('curtains-open')
    skip.remove()
  })

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduceMotion) {
    document.querySelector('.landing')?.classList.add('curtains-open')
    skip?.remove()
  } else {
    window.setTimeout(() => {
      document.querySelector('.landing')?.classList.add('curtains-open')
      skip?.remove()
    }, 2200)
  }

  const start = document.getElementById('start-retro')
  const startErr = document.getElementById('start-error')
  start?.addEventListener('click', async () => {
    const client = getSupabase()
    if (!client) return
    startErr?.setAttribute('hidden', '')
    startErr && (startErr.textContent = '')
    start.setAttribute('disabled', 'true')
    const result = await createSession(client)
    if ('error' in result) {
      start.removeAttribute('disabled')
      if (startErr) {
        startErr.textContent = result.error
        startErr.removeAttribute('hidden')
      }
      return
    }
    window.location.hash = `#/s/${result.id}`
  })
}

async function renderBoard(sessionId: string) {
  clearBoard()
  const client = getSupabase()
  if (!client) {
    renderLanding()
    return
  }

  app.innerHTML = `<div class="board-loading grain-overlay">Loading your retro…</div>`

  const sessionResult = await fetchSession(client, sessionId)
  if (sessionResult && 'error' in sessionResult) {
    app.innerHTML = `<div class="board-error grain-overlay"><p>${sessionResult.error}</p><a href="#/" class="link-home">← Home</a></div>`
    return
  }
  if (!sessionResult) {
    app.innerHTML = `<div class="board-error grain-overlay"><p>Session not found.</p><a href="#/" class="link-home">← Home</a></div>`
    return
  }

  app.innerHTML = `<div id="board-root" class="grain-overlay"></div>`
  const root = document.getElementById('board-root')!
  boardTeardown = mountBoard(root, client, sessionResult)
}

function route() {
  const id = parseSessionIdFromHash()
  if (id) void renderBoard(id)
  else renderLanding()
}

window.addEventListener('hashchange', route)
route()
