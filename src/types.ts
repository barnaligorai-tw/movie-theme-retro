export type ColumnKey =
  | 'hit_scenes'
  | 'flop_scenes'
  | 'plot_twist'
  | 'next_sequel'

export type TimerPhase = 'idle' | 'collect' | 'vote' | 'discuss'

export interface RetroSession {
  id: string
  movie_title: string
  created_at: string
  timer_phase: TimerPhase
  timer_ends_at: string | null
}

export interface RetroCard {
  id: string
  session_id: string
  column_key: ColumnKey
  body: string
  created_at: string
  is_anonymous: boolean
  display_name: string | null
  avatar_emoji: string
}

export interface RetroTask {
  id: string
  session_id: string
  body: string
  done: boolean
  source_card_id: string | null
  created_at: string
}

/** Theater roll-call: 8 seats per session (names + present vs “missed the movie”). */
export interface RetroSeat {
  id: string
  session_id: string
  seat_index: number
  occupant_name: string | null
  presence: 'present' | 'missed'
  updated_at?: string
}

export const COLUMNS: {
  key: ColumnKey
  emoji: string
  title: string
  hint: string
}[] = [
  {
    key: 'hit_scenes',
    emoji: '⭐',
    title: 'Hit scenes',
    hint: 'What went well',
  },
  {
    key: 'flop_scenes',
    emoji: '💣',
    title: 'Flop scenes',
    hint: 'What went wrong',
  },
  {
    key: 'plot_twist',
    emoji: '🎭',
    title: 'Plot twist',
    hint: 'Unexpected issues',
  },
  {
    key: 'next_sequel',
    emoji: '🎯',
    title: 'Next sequel',
    hint: 'Action items',
  },
]

export const AVATAR_CHOICES = ['🎬', '🧑‍💻', '🦸', '👩‍🎤', '🎭', '🍿', '✨', '🎟️'] as const
