import type { SupabaseClient } from '@supabase/supabase-js'
import { humanizeCaughtError, humanizeDataError } from './errors'
import type { RetroSession, TimerPhase } from './types'

const DEFAULT_TITLE = 'Untitled Sprint Premiere'

function normalizeSession(row: Record<string, unknown>): RetroSession {
  const phase = row.timer_phase as string | undefined
  const valid: TimerPhase[] = ['idle', 'collect', 'vote', 'discuss']
  return {
    id: row.id as string,
    movie_title: row.movie_title as string,
    created_at: row.created_at as string,
    timer_phase: valid.includes(phase as TimerPhase)
      ? (phase as TimerPhase)
      : 'idle',
    timer_ends_at: (row.timer_ends_at as string | null) ?? null,
  }
}

export async function createSession(
  client: SupabaseClient
): Promise<{ id: string } | { error: string }> {
  try {
    const { data, error } = await client
      .from('retro_sessions')
      .insert({
        movie_title: DEFAULT_TITLE,
        timer_phase: 'idle',
        timer_ends_at: null,
      })
      .select('id')
      .single()

    const friendly = humanizeDataError(error)
    if (friendly) return { error: friendly }
    if (error) return { error: error.message }
    if (!data?.id) return { error: 'No session id returned' }
    return { id: data.id }
  } catch (e) {
    return { error: humanizeCaughtError(e) }
  }
}

export async function fetchSession(
  client: SupabaseClient,
  sessionId: string
): Promise<RetroSession | null | { error: string }> {
  try {
    const { data, error } = await client
      .from('retro_sessions')
      .select('id, movie_title, created_at, timer_phase, timer_ends_at')
      .eq('id', sessionId)
      .maybeSingle()

    const friendly = humanizeDataError(error)
    if (friendly) return { error: friendly }
    if (error) return { error: error.message }
    if (!data) return null
    return normalizeSession(data)
  } catch (e) {
    return { error: humanizeCaughtError(e) }
  }
}

export async function updateMovieTitle(
  client: SupabaseClient,
  sessionId: string,
  movieTitle: string
): Promise<{ error?: string }> {
  const trimmed = movieTitle.trim().slice(0, 120)
  if (!trimmed) return { error: 'Title cannot be empty' }
  const { error } = await client
    .from('retro_sessions')
    .update({ movie_title: trimmed })
    .eq('id', sessionId)
  return error ? { error: error.message } : {}
}

export async function updateSessionTimer(
  client: SupabaseClient,
  sessionId: string,
  timerPhase: TimerPhase,
  timerEndsAt: string | null
): Promise<{ error?: string }> {
  const { error } = await client
    .from('retro_sessions')
    .update({ timer_phase: timerPhase, timer_ends_at: timerEndsAt })
    .eq('id', sessionId)
  return error ? { error: error.message } : {}
}
