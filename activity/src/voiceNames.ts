// Private member voice clips served from DATA_DIR/vo/names/ on each deployment, never from git.
// The server has no listing: the client asks for the clip of the one name it is about to say,
// so only someone who already knows a name can find out whether it has a clip.

const exists = new Map<string, Promise<boolean>>()

export function slugifyVoiceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

const clipUrl = (slug: string) => `/api/vo/names/${slug}.mp3`

function hasClip(slug: string): Promise<boolean> {
  let known = exists.get(slug)
  if (!known) {
    known = typeof fetch === 'function'
      ? fetch(clipUrl(slug), { method: 'HEAD' }).then(res => res.status === 200, () => false)
      : Promise.resolve(false)
    exists.set(slug, known)
  }
  return known
}

/** The clip for a player's full name, else for their first word, else null. */
export async function resolveVoiceNameUrl(name?: string | null): Promise<string | null> {
  if (!name) return null
  const candidates = [slugifyVoiceName(name), slugifyVoiceName(name.trim().split(/\s+/)[0] ?? '')]
  for (const slug of new Set(candidates)) {
    if (slug && slug.length <= 32 && await hasClip(slug)) return clipUrl(slug)
  }
  return null
}
