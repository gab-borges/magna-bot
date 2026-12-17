// Magna Games audio engine: one AudioContext, three buses (music, sfx, voice) and recorded assets.
// Music streams from <audio> elements with crossfades, effects are decoded once and pitched a little
// on each play so repeats don't sound robotic, and the narrator ducks the music while she talks.
import { MUSIC, SFX_SPECS as SFX } from './manifest'
import type { MusicId, MusicSpec, SfxId } from './manifest'
import { playVoiceoverSequence, preloadVoiceovers, stopVoiceover } from '../voiceover'
import { loadVoiceNames, resolveVoiceNameUrl } from '../voiceNames'

export type Mix = {
  master: number
  music: number
  sfx: number
  voice: number
  muted: boolean
}

export type NowPlaying = { id: MusicId; title: string; author: string } | null

const STORAGE_KEY = 'magna.audio.v2'
// Music sits under the Discord call; effects and the narrator stay on top.
const DEFAULT_MIX: Mix = { master: 0.8, music: 0.45, sfx: 0.75, voice: 0.9, muted: false }
const MUSIC_SCALE = 0.32
const SFX_SCALE = 0.7
const VOICE_SCALE = 1
const CROSSFADE = 1.4
const DUCK_TO = 0.3

type Nodes = {
  ctx: AudioContext
  master: GainNode
  music: GainNode
  duck: GainNode
  sfx: GainNode
  voice: GainNode
}

type Deck = { id: MusicId; el: HTMLAudioElement; gain: GainNode | null; source: MediaElementAudioSourceNode | null }

const clamp = (n: unknown, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback

function loadMix(): Mix {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Mix> | null
    if (!raw) return { ...DEFAULT_MIX }
    return {
      master: clamp(raw.master, DEFAULT_MIX.master),
      music: clamp(raw.music, DEFAULT_MIX.music),
      sfx: clamp(raw.sfx, DEFAULT_MIX.sfx),
      voice: clamp(raw.voice, DEFAULT_MIX.voice),
      muted: typeof raw.muted === 'boolean' ? raw.muted : false,
    }
  } catch {
    return { ...DEFAULT_MIX }
  }
}

let mix: Mix = typeof window === 'undefined' ? { ...DEFAULT_MIX } : loadMix()
let nodes: Nodes | null = null
let unlocked = false
let current: Deck | null = null
let wanted: MusicId | null = null
let playlist: readonly MusicId[] = []
let playlistIndex = 0
const decks = new Map<MusicId, Deck>()
const buffers = new Map<string, Promise<AudioBuffer | null>>()
const lastPlayed = new Map<SfxId, number>()
const variantCursor = new Map<SfxId, number>()
const mixListeners = new Set<(mix: Mix) => void>()
const trackListeners = new Set<(track: NowPlaying) => void>()
const unlockListeners = new Set<() => void>()

function ensureNodes(): Nodes | null {
  if (nodes) return nodes
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    const ctx = new Ctor({ latencyHint: 'interactive' })
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.knee.value = 6
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.2
    limiter.connect(ctx.destination)
    const master = ctx.createGain()
    master.connect(limiter)
    const duck = ctx.createGain()
    duck.connect(master)
    const music = ctx.createGain()
    music.connect(duck)
    const sfx = ctx.createGain()
    sfx.connect(master)
    const voice = ctx.createGain()
    voice.connect(master)
    nodes = { ctx, master, music, duck, sfx, voice }
    applyMix(true)
    return nodes
  } catch {
    return null
  }
}

function applyMix(immediate = false) {
  if (!nodes) {
    for (const deck of decks.values()) deck.el.volume = elementVolume()
    return
  }
  const t = nodes.ctx.currentTime
  const set = (param: AudioParam, value: number) => {
    param.cancelScheduledValues(t)
    if (immediate) param.setValueAtTime(value, t)
    else param.setTargetAtTime(value, t, 0.05)
  }
  set(nodes.master.gain, mix.muted ? 0 : mix.master)
  set(nodes.music.gain, mix.music * MUSIC_SCALE)
  set(nodes.sfx.gain, mix.sfx * SFX_SCALE)
  set(nodes.voice.gain, mix.voice * VOICE_SCALE)
}

// Without Web Audio the elements play straight to the speakers.
const elementVolume = () => mix.muted ? 0 : mix.master * mix.music * MUSIC_SCALE

export function getMix(): Mix {
  return mix
}

export function setMix(patch: Partial<Mix>) {
  mix = { ...mix, ...patch }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(mix)) } catch { /* private mode */ }
  applyMix()
  for (const listener of mixListeners) listener(mix)
}

export function subscribeMix(listener: (mix: Mix) => void) {
  mixListeners.add(listener)
  return () => { mixListeners.delete(listener) }
}

export function isUnlocked() {
  return unlocked
}

export function onUnlock(listener: () => void) {
  unlockListeners.add(listener)
  return () => { unlockListeners.delete(listener) }
}

// Browsers only start audio after a gesture. The title screen calls this on its first tap.
export function unlockAudio() {
  const n = ensureNodes()
  if (n && n.ctx.state === 'suspended') void n.ctx.resume().catch(() => {})
  if (unlocked) return
  unlocked = true
  for (const listener of unlockListeners) listener()
  if (wanted) startMusic(wanted)
  preloadSfx(['ui_hover', 'ui_click', 'ui_back', 'whoosh', 'stinger'])
}

if (typeof window !== 'undefined') {
  const gesture = () => unlockAudio()
  window.addEventListener('pointerdown', gesture, { passive: true })
  window.addEventListener('keydown', gesture, { passive: true })
}

// ---------------------------------------------------------------- music

function deckFor(id: MusicId): Deck {
  let deck = decks.get(id)
  if (deck) return deck
  const el = new Audio()
  el.src = MUSIC[id].url
  el.loop = true
  el.preload = 'auto'
  deck = { id, el, gain: null, source: null }
  const n = nodes
  if (n) {
    try {
      deck.source = n.ctx.createMediaElementSource(el)
      deck.gain = n.ctx.createGain()
      deck.gain.gain.value = 0
      deck.source.connect(deck.gain).connect(n.music)
    } catch {
      deck.source = null
      deck.gain = null
    }
  }
  if (!deck.gain) el.volume = 0
  decks.set(id, deck)
  // Keep at most three tracks in memory.
  if (decks.size > 3) {
    for (const [key, old] of decks) {
      if (old === current || key === id) continue
      old.el.pause()
      old.el.removeAttribute('src')
      old.el.load()
      try { old.source?.disconnect() } catch { /* already gone */ }
      decks.delete(key)
      if (decks.size <= 3) break
    }
  }
  return deck
}

function fade(deck: Deck, to: number, seconds: number, then?: () => void) {
  const level = to * ((MUSIC[deck.id] as MusicSpec).gain ?? 1)
  if (deck.gain && nodes) {
    const t = nodes.ctx.currentTime
    deck.gain.gain.cancelScheduledValues(t)
    deck.gain.gain.setValueAtTime(deck.gain.gain.value, t)
    deck.gain.gain.linearRampToValueAtTime(level, t + seconds)
    if (then) window.setTimeout(then, seconds * 1000 + 60)
    return
  }
  // Element fallback: step the volume.
  const start = deck.el.volume
  const target = level * elementVolume()
  const steps = Math.max(1, Math.round(seconds * 20))
  let i = 0
  const timer = window.setInterval(() => {
    i += 1
    deck.el.volume = Math.min(1, Math.max(0, start + (target - start) * (i / steps)))
    if (i >= steps) {
      window.clearInterval(timer)
      then?.()
    }
  }, 50)
}

function startMusic(id: MusicId) {
  if (current?.id === id) {
    if (current.el.paused) void current.el.play().catch(() => {})
    fade(current, 1, 0.4)
    return
  }
  const previous = current
  const deck = deckFor(id)
  current = deck
  const start = (MUSIC[id] as MusicSpec).start
  if (start && deck.el.currentTime < 0.5) deck.el.currentTime = start
  void deck.el.play().catch(() => {})
  fade(deck, 1, previous ? CROSSFADE : 0.8)
  if (previous) fade(previous, 0, CROSSFADE, () => { if (current !== previous) previous.el.pause() })
  notifyTrack()
}

function notifyTrack() {
  const track: NowPlaying = current ? { id: current.id, title: MUSIC[current.id].title, author: MUSIC[current.id].author } : null
  for (const listener of trackListeners) listener(track)
}

/** Sets the background playlist. The variant picks which track starts, so each round can change song. */
export function playMusic(ids: readonly MusicId[] | MusicId | null, variant = 0) {
  const list = ids === null ? [] : typeof ids === 'string' ? [ids] : ids
  if (!list.length) {
    stopMusic()
    return
  }
  const same = list.length === playlist.length && list.every((id, i) => id === playlist[i])
  if (!same) playlist = list
  const index = ((variant % list.length) + list.length) % list.length
  if (same && wanted && list.includes(wanted) && index === playlistIndex) return
  playlistIndex = index
  wanted = list[index]
  if (unlocked) startMusic(wanted)
}

export function nextTrack() {
  if (!playlist.length) return
  playlistIndex = (playlistIndex + 1) % playlist.length
  wanted = playlist[playlistIndex]
  if (unlocked) startMusic(wanted)
}

export function stopMusic(seconds = 1) {
  wanted = null
  playlist = []
  const deck = current
  current = null
  if (deck) fade(deck, 0, seconds, () => { if (current !== deck) deck.el.pause() })
  notifyTrack()
}

export function subscribeTrack(listener: (track: NowPlaying) => void) {
  trackListeners.add(listener)
  return () => { trackListeners.delete(listener) }
}

export function currentTrack(): NowPlaying {
  return current ? { id: current.id, title: MUSIC[current.id].title, author: MUSIC[current.id].author } : null
}

/** Lowers the music for a moment: narration, big reveals. */
export function duckMusic(seconds: number, to = DUCK_TO) {
  const n = nodes
  if (!n) return
  const t = n.ctx.currentTime
  const g = n.duck.gain
  g.cancelScheduledValues(t)
  g.setValueAtTime(g.value, t)
  g.linearRampToValueAtTime(to, t + 0.12)
  g.setValueAtTime(to, t + 0.12 + seconds)
  g.linearRampToValueAtTime(1, t + 0.12 + seconds + 0.6)
}

// ---------------------------------------------------------------- effects

function loadBuffer(url: string): Promise<AudioBuffer | null> {
  const n = ensureNodes()
  if (!n) return Promise.resolve(null)
  let task = buffers.get(url)
  if (!task) {
    task = fetch(url)
      .then(res => res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status))))
      .then(data => n.ctx.decodeAudioData(data))
      .catch(() => null)
    buffers.set(url, task)
  }
  return task
}

export function preloadSfx(ids: readonly SfxId[]) {
  if (!unlocked) return
  for (const id of ids) for (const url of SFX[id].urls) void loadBuffer(url)
}

export type SfxOptions = { volume?: number; rate?: number; delay?: number; pan?: number }

export function playSfx(id: SfxId, options: SfxOptions = {}) {
  const spec = SFX[id]
  const n = ensureNodes()
  if (!n || !unlocked || mix.muted) return
  const now = performance.now()
  if (now - (lastPlayed.get(id) ?? 0) < (spec.gap ?? 40)) return
  lastPlayed.set(id, now)
  // Walk the variants in a shuffled-looking order without immediate repeats.
  const cursor = variantCursor.get(id) ?? Math.floor(Math.random() * spec.urls.length)
  const step = spec.urls.length > 2 ? 1 + Math.floor(Math.random() * (spec.urls.length - 1)) : 1
  variantCursor.set(id, (cursor + step) % spec.urls.length)
  const url = spec.urls[cursor % spec.urls.length]
  if (n.ctx.state === 'suspended') void n.ctx.resume().catch(() => {})
  void loadBuffer(url).then(buffer => {
    if (!buffer || !nodes) return
    const source = n.ctx.createBufferSource()
    source.buffer = buffer
    const spread = spec.pitch ?? 0.04
    source.playbackRate.value = (options.rate ?? 1) * (1 + (Math.random() * 2 - 1) * spread)
    const gain = n.ctx.createGain()
    gain.gain.value = (spec.volume ?? 1) * (options.volume ?? 1)
    let tail: AudioNode = gain
    if (options.pan && typeof n.ctx.createStereoPanner === 'function') {
      const panner = n.ctx.createStereoPanner()
      panner.pan.value = options.pan
      gain.connect(panner)
      tail = panner
    }
    tail.connect(n.sfx)
    source.connect(gain)
    source.onended = () => { try { source.disconnect(); gain.disconnect(); tail.disconnect() } catch { /* done */ } }
    source.start(n.ctx.currentTime + (options.delay ?? 0))
    if (spec.duck) duckMusic(Math.min(3, buffer.duration), spec.duck)
  })
}

// ---------------------------------------------------------------- narrator

const voiceCursor = new Map<string, number>()

/** Plays one of the clips for a cue, in rotation, optionally followed by a player's name clip. */
export function say(clips: readonly string[] | string,
  options: { name?: string | null; delay?: number; before?: string | null } = {}) {
  const pool = typeof clips === 'string' ? [clips] : clips
  if (!pool.length) return
  const key = pool.join('|')
  const index = voiceCursor.get(key) ?? 0
  voiceCursor.set(key, (index + 1) % pool.length)
  const fire = () => {
    const n = ensureNodes()
    if (!n || !unlocked || mix.muted || mix.voice === 0) return
    const urls = options.before ? [options.before, pool[index]] : [pool[index]]
    const nameUrl = options.name ? resolveVoiceNameUrl(options.name) : null
    if (nameUrl) urls.push(nameUrl)
    const run = () => playVoiceoverSequence(n.ctx, n.voice, urls, {
      gapSec: 0.12,
      onDuck: seconds => duckMusic(seconds + 0.1),
    })
    if (n.ctx.state === 'suspended') void n.ctx.resume().then(run).catch(() => {})
    else run()
  }
  const go = () => options.name ? void loadVoiceNames().then(fire) : fire()
  if (options.delay) window.setTimeout(go, options.delay * 1000)
  else go()
}

export function preloadVoice(urls: readonly string[]) {
  const n = ensureNodes()
  if (n && unlocked) preloadVoiceovers(n.ctx, urls)
}

export function hush() {
  if (nodes) stopVoiceover(nodes.ctx)
}

/** "Dez segundos!" once per countdown, only when the clock was long enough to forget about it. */
let warnedFor = ''
export function clockWarning(secs: number, totalSeconds: number, key: string) {
  if (secs !== 10 || totalSeconds < 30 || warnedFor === key) return
  warnedFor = key
  say('/vo/magna/ten_seconds.mp3')
}

const ROUND_CLIPS = Array.from({ length: 15 }, (_, i) => `/vo/magna/round_${i + 1}.mp3`)

/** "Rodada três." Falls back to silence past fifteen. */
export function roundClip(round: number, last = false): string | null {
  if (last && round > 1) return '/vo/magna/last_round.mp3'
  return ROUND_CLIPS[round - 1] ?? null
}
