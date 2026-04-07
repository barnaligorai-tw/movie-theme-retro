const VOTER_KEY = 'movie-retro-voter-id'

export function getVoterKey(): string {
  try {
    let k = localStorage.getItem(VOTER_KEY)
    if (!k) {
      k = crypto.randomUUID()
      localStorage.setItem(VOTER_KEY, k)
    }
    return k
  } catch {
    return `guest-${Math.random().toString(36).slice(2)}`
  }
}

export function getSavedDisplayName(sessionId: string): string {
  try {
    return localStorage.getItem(`movie-retro-name-${sessionId}`) ?? ''
  } catch {
    return ''
  }
}

export function saveDisplayName(sessionId: string, name: string): void {
  try {
    if (name.trim()) localStorage.setItem(`movie-retro-name-${sessionId}`, name.trim().slice(0, 40))
  } catch {
    /* ignore */
  }
}

export function getSavedAvatar(sessionId: string): string {
  try {
    return localStorage.getItem(`movie-retro-avatar-${sessionId}`) ?? '🎬'
  } catch {
    return '🎬'
  }
}

export function saveAvatar(sessionId: string, emoji: string): void {
  try {
    localStorage.setItem(`movie-retro-avatar-${sessionId}`, emoji.slice(0, 8))
  } catch {
    /* ignore */
  }
}
