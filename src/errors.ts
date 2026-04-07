import type { PostgrestError } from '@supabase/supabase-js'

const NETWORK_HINT =
  'Browser could not reach Supabase (network error). Check: (1) VPN/firewall — try another network or disable VPN. (2) Ad blocker — try Incognito or allow *.supabase.co. (3) Project not paused — open Supabase dashboard and restore if needed. (4) .env URL is https://YOUR_REF.supabase.co with no extra path — then restart npm run dev.'

export function humanizeDataError(err: PostgrestError | null): string | null {
  if (!err) return null
  const msg = err.message ?? ''
  const code = err.code ?? ''
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return NETWORK_HINT
  }
  if (code === 'PGRST205' || /could not find the table/i.test(msg)) {
    return `Database tables missing: run the SQL in README to create retro_sessions and retro_cards. (${msg})`
  }
  return msg
}

export function humanizeCaughtError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return NETWORK_HINT
  }
  return msg
}
