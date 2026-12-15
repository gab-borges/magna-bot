// Shared Web Audio voiceover player for Magna Games.
// Fetches self-hosted MP3 clips, caches decoded AudioBuffers per AudioContext,
// chains multi-clip announcements (e.g. intro + player name) with sample-accurate timing,
// prevents overlapping narration, and ducks game music automatically.

type ContextCache = {
  buffers: Map<string, AudioBuffer>
  pending: Map<string, Promise<AudioBuffer | null>>
  activeSources: Set<AudioBufferSourceNode>
  playToken: number
}

const caches = new WeakMap<AudioContext, ContextCache>()

function cacheFor(ctx: AudioContext): ContextCache {
  let c = caches.get(ctx)
  if (!c) {
    c = {
      buffers: new Map(),
      pending: new Map(),
      activeSources: new Set(),
      playToken: 0,
    }
    caches.set(ctx, c)
  }
  return c
}

async function loadBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  const c = cacheFor(ctx)
  const hit = c.buffers.get(url)
  if (hit) return hit
  const inflight = c.pending.get(url)
  if (inflight) return inflight

  const task = (async () => {
    try {
      const res = await fetch(url)
      if (!res.ok) return null
      const raw = await res.arrayBuffer()
      if (ctx.state === 'closed') return null
      const decoded = await ctx.decodeAudioData(raw.slice(0))
      c.buffers.set(url, decoded)
      return decoded
    } catch {
      return null
    } finally {
      c.pending.delete(url)
    }
  })()

  c.pending.set(url, task)
  return task
}

function stopActive(c: ContextCache): void {
  for (const src of c.activeSources) {
    try {
      src.stop()
      src.disconnect()
    } catch {
      // Ignore already stopped source
    }
  }
  c.activeSources.clear()
}

export function stopVoiceover(ctx: AudioContext | null | undefined): void {
  if (!ctx) return
  const c = caches.get(ctx)
  if (!c) return
  c.playToken += 1
  stopActive(c)
}

export function preloadVoiceovers(ctx: AudioContext, urls: readonly string[]): void {
  if (ctx.state === 'closed') return
  for (const url of urls) {
    void loadBuffer(ctx, url)
  }
}

export function playVoiceoverSequence(
  ctx: AudioContext,
  dest: AudioNode,
  urls: readonly string[],
  options?: {
    onDuck?: (durationSec: number) => void
    playbackRate?: number
    gapSec?: number
  },
): void {
  if (ctx.state !== 'running' || urls.length === 0) return
  const c = cacheFor(ctx)
  const token = ++c.playToken
  stopActive(c)

  const rate = options?.playbackRate ?? 1
  const gap = options?.gapSec ?? 0.08

  void Promise.all(urls.map(u => loadBuffer(ctx, u))).then(decoded => {
    if (ctx.state !== 'running' || c.playToken !== token) return
    const valid = decoded.filter((b): b is AudioBuffer => b !== null)
    if (valid.length === 0) return

    try {
      let cursor = ctx.currentTime + 0.015
      const totalDur = valid.reduce((acc, b, idx) => acc + b.duration / rate + (idx > 0 ? gap : 0), 0)
      options?.onDuck?.(totalDur)

      for (const buffer of valid) {
        const src = ctx.createBufferSource()
        src.buffer = buffer
        if (rate !== 1) src.playbackRate.value = rate
        src.connect(dest)
        src.onended = () => {
          c.activeSources.delete(src)
          try {
            src.disconnect()
          } catch {
            // Ignore disconnect error
          }
        }
        c.activeSources.add(src)
        src.start(cursor)
        cursor += buffer.duration / rate + gap
      }
    } catch {
      // Ignore Web Audio scheduling errors
    }
  })
}

export function playVoiceover(
  ctx: AudioContext,
  dest: AudioNode,
  url: string,
  options?: {
    onDuck?: (durationSec: number) => void
    playbackRate?: number
  },
): void {
  playVoiceoverSequence(ctx, dest, [url], options)
}
