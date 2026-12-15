// Runtime discovery for private server-specific member voice clips served from DATA_DIR/vo/names/.
// Keeps real player names out of the public git repository while allowing drop-in MP3 files
// (generated via TTS, ElevenLabs, or recorded by players) on each server deployment.

const knownSlugs = new Set<string>()
let loaded = false
let loading: Promise<void> | null = null

export function slugifyVoiceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

export function loadVoiceNames(): Promise<void> {
  if (loaded) return Promise.resolve()
  if (loading) return loading
  if (typeof fetch !== 'function') {
    loaded = true
    return Promise.resolve()
  }
  loading = fetch('/api/vo/names')
    .then(res => (res.ok ? res.json() : null))
    .then(data => {
      if (data && Array.isArray(data.names)) {
        for (const item of data.names) {
          if (typeof item === 'string' && item) knownSlugs.add(item)
        }
      }
      loaded = true
    })
    .catch(() => {
      // Ignore network/offline errors; announcer simply plays the intro line
    })
    .finally(() => {
      loading = null
    })
  return loading
}

export function resolveVoiceNameUrl(name?: string | null): string | null {
  if (!name || knownSlugs.size === 0) return null
  const slug = slugifyVoiceName(name)
  if (slug && knownSlugs.has(slug)) {
    return `/api/vo/names/${slug}.mp3`
  }
  const firstWord = slugifyVoiceName(name.trim().split(/\s+/)[0] ?? '')
  if (firstWord && knownSlugs.has(firstWord)) {
    return `/api/vo/names/${firstWord}.mp3`
  }
  return null
}
