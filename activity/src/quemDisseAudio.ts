// Procedural Web Audio API midnight chat-archive soundtrack, SFX, and Magna voiceover engine for Quem disse isso?.
// Self-hosted MP3 voice clips + procedural music/SFX, strict CSP safe,
// and graceful no-op fallback in headless, Node, or restricted environments.

import { playVoiceoverSequence, preloadVoiceovers, stopVoiceover } from './voiceover'
import { loadVoiceNames, resolveVoiceNameUrl } from './voiceNames'

export type QuemMusicMood = 'off' | 'lobby' | 'silent' | 'debate'

export type QuemTrackInfo = {
  id: string
  title: string
  mood: Exclude<QuemMusicMood, 'off'>
  index: number
  total: number
}

export type QuemSfx =
  | 'mark'
  | 'hint'
  | 'confirm'
  | 'votes_reveal'
  | 'author_reveal'
  | 'story_reveal'
  | 'pearl_react'
  | 'victory'
  | 'tick'

export type QuemVoiceCue =
  | 'silent'
  | 'accomplice'
  | 'debate'
  | 'votes'
  | 'author'
  | 'story'
  | 'pearl'
  | 'final'

export type QuemAudioSettings = {
  enabled: boolean
  music: boolean
  sfx: boolean
  voice: boolean
  volume: number // 0..1
}

type AudioContextCtor = typeof AudioContext
type WindowWithWebkitAudio = Window & {
  AudioContext?: AudioContextCtor
  webkitAudioContext?: AudioContextCtor
}

const STORAGE_KEY = 'magna.quemdisse.audio.v1'

const DEFAULT_SETTINGS: QuemAudioSettings = {
  enabled: true,
  music: true,
  sfx: true,
  voice: true,
  volume: 0.42,
}

// Voice-call friendly gain staging: cozy late-night lounge music sits comfortably
// below Discord call voices while clicks, hints, voiceover, and reveals stay crisp.
const MUSIC_BUS_SCALE = 0.21
const SFX_BUS_SCALE = 0.62
const VOICE_BUS_SCALE = 0.88

const VOICE_CLIPS: Record<QuemVoiceCue, readonly string[]> = {
  silent: ['/vo/quem/silent_1.mp3', '/vo/quem/silent_2.mp3'],
  accomplice: ['/vo/quem/accomplice_1.mp3'],
  debate: ['/vo/quem/debate_1.mp3', '/vo/quem/debate_2.mp3'],
  votes: ['/vo/quem/votes_1.mp3'],
  author: ['/vo/quem/author_1.mp3', '/vo/quem/author_2.mp3'],
  story: ['/vo/quem/story_1.mp3'],
  pearl: ['/vo/quem/pearl_1.mp3'],
  final: ['/vo/quem/final_1.mp3'],
}

const ALL_VOICE_URLS = Object.values(VOICE_CLIPS).flat()
const voiceCursor = new Map<QuemVoiceCue, number>()
let voicesPreloaded = false

const LOOKAHEAD_MS = 25
const SCHEDULE_AHEAD_SEC = 0.14
const CROSSFADE_OUT_SEC = 0.34
const CROSSFADE_IN_SEC = 0.46
const SFX_MIN_GAP_MS = 35

type ActiveMusicLoop = {
  mood: Exclude<QuemMusicMood, 'off'>
  trackIndex: number
  trackId: string
  gain: GainNode
  step: number
  nextStepTime: number
  timerId: number | null
}

type EngineNodes = {
  ctx: AudioContext
  masterGain: GainNode
  musicBusGain: GainNode
  musicDuckGain: GainNode
  musicInput: AudioNode
  sfxBusGain: GainNode
  sfxInput: AudioNode
  voiceBusGain: GainNode
  noiseBuffer: AudioBuffer
}

const listeners = new Set<(settings: QuemAudioSettings) => void>()
const trackListeners = new Set<(track: QuemTrackInfo | null) => void>()
const fadingGains = new Set<GainNode>()
const cleanupTimers = new Set<number>()
const lastSfxAt = new Map<QuemSfx, number>()

let settings: QuemAudioSettings = loadSettings()
let engine: EngineNodes | null = null
let desiredMood: QuemMusicMood = 'off'
let desiredVariant = 0
let manualOffset = 0
let lobbySeed = Math.floor(Math.random() * 2)
let activeLoop: ActiveMusicLoop | null = null
let unlockListenersAttached = false

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.volume
  if (value < 0) return 0
  if (value > 1) return 1
  return Math.round(value * 1000) / 1000
}

function loadSettings(): QuemAudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const obj = parsed as Partial<Record<keyof QuemAudioSettings, unknown>>
    return {
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_SETTINGS.enabled,
      music: typeof obj.music === 'boolean' ? obj.music : DEFAULT_SETTINGS.music,
      sfx: typeof obj.sfx === 'boolean' ? obj.sfx : DEFAULT_SETTINGS.sfx,
      voice: typeof obj.voice === 'boolean' ? obj.voice : DEFAULT_SETTINGS.voice,
      volume: typeof obj.volume === 'number' ? clampVolume(obj.volume) : DEFAULT_SETTINGS.volume,
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings(next: QuemAudioSettings): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function notifySettings(): void {
  const snapshot: QuemAudioSettings = { ...settings }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function notifyTrack(): void {
  const info = getCurrentQuemTrack()
  for (const listener of trackListeners) {
    try {
      listener(info)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as WindowWithWebkitAudio
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 1.4))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buffer
}

// Synthesize a warm cozy lounge impulse (~0.48s) for midnight archive depth.
function createCozyRoomImpulse(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const duration = 0.48
  const length = Math.max(1, Math.floor(sampleRate * duration))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  const lpAlpha = 0.25
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      const env = i < sampleRate * 0.012 ? i / (sampleRate * 0.012) : Math.pow(1 - t, 2.6)
      const white = Math.random() * 2 - 1
      lp += lpAlpha * (white - lp)
      data[i] = lp * env * 0.52
    }
  }
  return buffer
}

function ensureEngine(): EngineNodes | null {
  if (engine && engine.ctx.state !== 'closed') return engine
  engine = null

  const Ctor = getAudioContextCtor()
  if (!Ctor) return null

  try {
    const ctx = new Ctor()
    const masterGain = ctx.createGain()
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.setValueAtTime(-14, ctx.currentTime)
    compressor.knee.setValueAtTime(18, ctx.currentTime)
    compressor.ratio.setValueAtTime(4, ctx.currentTime)
    compressor.attack.setValueAtTime(0.006, ctx.currentTime)
    compressor.release.setValueAtTime(0.18, ctx.currentTime)

    // Music bus: highpass rumble cut, Discord vocal-pocket dip, cozy lowpass ceiling, warm room send.
    const musicBusGain = ctx.createGain()
    const musicDuckGain = ctx.createGain()
    musicDuckGain.gain.setValueAtTime(1, ctx.currentTime)

    const musicInput = ctx.createGain()
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.setValueAtTime(42, ctx.currentTime)

    const vocalDip = ctx.createBiquadFilter()
    vocalDip.type = 'peaking'
    vocalDip.frequency.setValueAtTime(1250, ctx.currentTime)
    vocalDip.Q.setValueAtTime(0.9, ctx.currentTime)
    vocalDip.gain.setValueAtTime(-4.2, ctx.currentTime)

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(3900, ctx.currentTime)
    lp.Q.setValueAtTime(0.7, ctx.currentTime)

    const dryGain = ctx.createGain()
    dryGain.gain.setValueAtTime(0.84, ctx.currentTime)
    const wetGain = ctx.createGain()
    wetGain.gain.setValueAtTime(0.24, ctx.currentTime)

    const convolver = ctx.createConvolver()
    convolver.buffer = createCozyRoomImpulse(ctx)

    musicInput.connect(hp)
    hp.connect(vocalDip)
    vocalDip.connect(lp)
    lp.connect(dryGain)
    lp.connect(convolver)
    convolver.connect(wetGain)
    dryGain.connect(musicDuckGain)
    wetGain.connect(musicDuckGain)
    musicDuckGain.connect(musicBusGain)
    musicBusGain.connect(masterGain)

    // SFX bus: crisp direct signal + gentle room shimmer.
    const sfxBusGain = ctx.createGain()
    const sfxInput = ctx.createGain()
    const sfxDry = ctx.createGain()
    sfxDry.gain.setValueAtTime(0.92, ctx.currentTime)
    const sfxWet = ctx.createGain()
    sfxWet.gain.setValueAtTime(0.14, ctx.currentTime)
    sfxInput.connect(sfxDry)
    sfxInput.connect(convolver)
    convolver.connect(sfxWet)
    sfxDry.connect(sfxBusGain)
    sfxWet.connect(sfxBusGain)
    sfxBusGain.connect(masterGain)

    // Voice bus: clean direct narrator channel into master compressor.
    const voiceBusGain = ctx.createGain()
    voiceBusGain.connect(masterGain)

    masterGain.connect(compressor)
    compressor.connect(ctx.destination)

    engine = {
      ctx,
      masterGain,
      musicBusGain,
      musicDuckGain,
      musicInput,
      sfxBusGain,
      sfxInput,
      voiceBusGain,
      noiseBuffer: createNoiseBuffer(ctx),
    }

    applyGainsImmediate(engine)
    return engine
  } catch {
    return null
  }
}

function applyGainsImmediate(nodes: EngineNodes): void {
  const now = nodes.ctx.currentTime
  const master = settings.enabled ? settings.volume : 0
  const music = settings.enabled && settings.music ? MUSIC_BUS_SCALE : 0
  const sfx = settings.enabled && settings.sfx ? SFX_BUS_SCALE : 0
  const voice = settings.enabled && settings.voice ? VOICE_BUS_SCALE : 0
  nodes.masterGain.gain.setValueAtTime(master, now)
  nodes.musicBusGain.gain.setValueAtTime(music, now)
  nodes.sfxBusGain.gain.setValueAtTime(sfx, now)
  nodes.voiceBusGain.gain.setValueAtTime(voice, now)
}

function applyGainsSmooth(nodes: EngineNodes): void {
  const now = nodes.ctx.currentTime
  const master = settings.enabled ? settings.volume : 0
  const music = settings.enabled && settings.music ? MUSIC_BUS_SCALE : 0
  const sfx = settings.enabled && settings.sfx ? SFX_BUS_SCALE : 0
  const voice = settings.enabled && settings.voice ? VOICE_BUS_SCALE : 0
  for (const [param, target] of [
    [nodes.masterGain.gain, master],
    [nodes.musicBusGain.gain, music],
    [nodes.sfxBusGain.gain, sfx],
    [nodes.voiceBusGain.gain, voice],
  ] as const) {
    param.cancelScheduledValues(now)
    param.setTargetAtTime(target, now, 0.04)
  }
}

function duckMusicForSfx(nodes: EngineNodes, amount = 0.62, holdSec = 0.35): void {
  if (!settings.enabled || !settings.music) return
  const now = nodes.ctx.currentTime
  const g = nodes.musicDuckGain.gain
  g.cancelScheduledValues(now)
  g.setTargetAtTime(amount, now, 0.025)
  g.setTargetAtTime(1, now + holdSec, 0.14)
}

// ---------------------------------------------------------------------------
// Midnight-Archive Instrument Palette
// ---------------------------------------------------------------------------

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function scheduleFeltKey(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const out = ctx.createGain()
  out.gain.setValueAtTime(0.0001, t)
  out.gain.linearRampToValueAtTime(vel, t + 0.014)
  out.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.44), t + Math.min(dur * 0.58, 0.42))
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.16)

  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  const warmth = ctx.createOscillator()
  warmth.type = 'triangle'
  warmth.frequency.setValueAtTime(freq * 2, t)
  const warmthGain = ctx.createGain()
  warmthGain.gain.setValueAtTime(vel * 0.18, t)
  warmthGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.22, dur * 0.65))

  body.connect(out)
  warmth.connect(warmthGain)
  warmthGain.connect(out)
  out.connect(dest)

  body.start(t)
  warmth.start(t)
  body.stop(t + dur + 0.2)
  warmth.stop(t + dur + 0.2)
}

function scheduleFeltChord(
  ctx: AudioContext,
  dest: AudioNode,
  notes: readonly number[],
  t: number,
  dur: number,
  vel: number,
): void {
  const per = vel / Math.sqrt(Math.max(1, notes.length))
  notes.forEach((m, i) => {
    scheduleFeltKey(ctx, dest, m, t + i * 0.016, dur, per)
  })
}

function scheduleKalimbaNote(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const out = ctx.createGain()
  out.gain.setValueAtTime(0.0001, t)
  out.gain.linearRampToValueAtTime(vel, t + 0.005)
  out.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.14, dur + 0.12))

  const fundamental = ctx.createOscillator()
  fundamental.type = 'sine'
  fundamental.frequency.setValueAtTime(freq, t)

  // Woody percussive overtone
  const overtone = ctx.createOscillator()
  overtone.type = 'sine'
  overtone.frequency.setValueAtTime(freq * 2.76, t)
  const overGain = ctx.createGain()
  overGain.gain.setValueAtTime(vel * 0.24, t)
  overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055)

  fundamental.connect(out)
  overtone.connect(overGain)
  overGain.connect(out)
  out.connect(dest)

  fundamental.start(t)
  overtone.start(t)
  fundamental.stop(t + dur + 0.16)
  overtone.stop(t + 0.08)
}

function scheduleChimeNote(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const out = ctx.createGain()
  out.gain.setValueAtTime(0.0001, t)
  out.gain.linearRampToValueAtTime(vel, t + 0.006)
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.24)

  const osc1 = ctx.createOscillator()
  osc1.type = 'sine'
  osc1.frequency.setValueAtTime(freq, t)

  const osc2 = ctx.createOscillator()
  osc2.type = 'sine'
  osc2.frequency.setValueAtTime(freq * 3, t)
  const g2 = ctx.createGain()
  g2.gain.setValueAtTime(vel * 0.15, t)
  g2.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.16, dur * 0.5))

  osc1.connect(out)
  osc2.connect(g2)
  g2.connect(out)
  out.connect(dest)

  osc1.start(t)
  osc2.start(t)
  osc1.stop(t + dur + 0.28)
  osc2.stop(t + dur + 0.28)
}

function scheduleWarmBass(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const tri = ctx.createOscillator()
  tri.type = 'triangle'
  tri.frequency.setValueAtTime(freq, t)

  const sub = ctx.createOscillator()
  sub.type = 'sine'
  sub.frequency.setValueAtTime(freq, t)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(420, t)
  filter.frequency.exponentialRampToValueAtTime(155, t + Math.min(dur, 0.34))

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.01)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09)

  tri.connect(filter)
  sub.connect(filter)
  filter.connect(env)
  env.connect(dest)

  tri.start(t)
  sub.start(t)
  tri.stop(t + dur + 0.12)
  sub.stop(t + dur + 0.12)
}

function scheduleBanterPluck(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const osc = ctx.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(freq, t)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(2200, freq * 4.5), t)
  filter.frequency.exponentialRampToValueAtTime(Math.max(250, freq * 1.35), t + Math.min(0.16, dur))
  filter.Q.setValueAtTime(1.8, t)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.005)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05)

  osc.connect(filter)
  filter.connect(env)
  env.connect(dest)

  osc.start(t)
  osc.stop(t + dur + 0.08)
}

function scheduleBrushShaker(
  ctx: AudioContext,
  noiseBuffer: AudioBuffer,
  dest: AudioNode,
  t: number,
  vel: number,
  open = false,
): void {
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(open ? 4900 : 6200, t)
  filter.Q.setValueAtTime(1.5, t)

  const env = ctx.createGain()
  const dur = open ? 0.12 : 0.044
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.004)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

  src.connect(filter)
  filter.connect(env)
  env.connect(dest)
  src.start(t, Math.random() * 0.4, dur + 0.02)
}

function scheduleWoodClick(
  ctx: AudioContext,
  dest: AudioNode,
  t: number,
  vel: number,
  pitch = 780,
): void {
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(pitch, t)
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.42, t + 0.026)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.002)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.038)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.046)
}

function scheduleSoftKick(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(92, t)
  osc.frequency.exponentialRampToValueAtTime(46, t + 0.1)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.14)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.16)
}

// ---------------------------------------------------------------------------
// 7 Original Midnight-Archive Tracks across 3 Moods
// ---------------------------------------------------------------------------

type TrackDef = {
  id: string
  title: string
  bpm: number
  stepsPerBeat: number
  lengthSteps: number
  swing?: number
  schedule: (ctx: AudioContext, noise: AudioBuffer, dest: AudioNode, step: number, t: number, stepSec: number) => void
}

const TRACKS: Record<Exclude<QuemMusicMood, 'off'>, readonly TrackDef[]> = {
  lobby: [
    {
      id: 'lobby_arquivo_call',
      title: 'Arquivo da Call',
      bpm: 76,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Cozy lo-fi lounge: Fmaj9 -> Dm9 -> Gm9 -> C13
        const chords: Record<number, number[]> = {
          0: [53, 57, 60, 64, 67],
          8: [50, 53, 57, 60, 64],
          16: [55, 58, 62, 65, 69],
          24: [48, 52, 58, 62, 69],
        }
        const bass: Record<number, number> = {
          0: 41, 6: 45, 8: 38, 14: 41, 16: 43, 22: 38, 24: 36, 30: 40,
        }
        const kalimba: Record<number, number> = {
          2: 72, 5: 76, 7: 74, 10: 72, 13: 69, 18: 74, 21: 77, 23: 74, 26: 72, 29: 76, 31: 72,
        }
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 7.2, 0.23)
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 2.5, 0.27)
        if (kalimba[step] !== undefined) scheduleKalimbaNote(ctx, dest, kalimba[step], t, stepSec * 1.9, 0.12)
        if (step % 4 === 2) scheduleBrushShaker(ctx, noise, dest, t, 0.042, step % 8 === 6)
        if (step % 8 === 0) scheduleSoftKick(ctx, dest, t, 0.14)
        if (step % 8 === 4) scheduleWoodClick(ctx, dest, t, 0.055, 680)
      },
    },
    {
      id: 'lobby_madrugada_wg',
      title: 'Madrugada na WG',
      bpm: 82,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Late-night Discord chill: Cmaj9 -> Am9 -> Fmaj7 -> G13
        const chords: Record<number, number[]> = {
          0: [48, 55, 59, 62, 64],
          6: [48, 55, 59, 64],
          8: [45, 52, 55, 59, 60],
          14: [45, 52, 55, 60],
          16: [53, 57, 60, 64],
          22: [53, 57, 60, 62],
          24: [55, 59, 62, 65, 69],
        }
        const bass: Record<number, number> = {
          0: 36, 4: 43, 8: 33, 12: 40, 16: 41, 20: 36, 24: 43, 28: 38, 30: 41,
        }
        const melody: Record<number, number> = {
          1: 76, 4: 74, 9: 72, 11: 76, 17: 77, 20: 76, 25: 74, 28: 71, 31: 74,
        }
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 4.8, 0.21)
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 2.3, 0.26)
        if (melody[step] !== undefined) scheduleChimeNote(ctx, dest, melody[step], t, stepSec * 1.9, 0.095)
        if (step % 2 === 0) scheduleBrushShaker(ctx, noise, dest, t, step % 4 === 2 ? 0.044 : 0.024)
        if (step % 8 === 0 || step % 8 === 5) scheduleSoftKick(ctx, dest, t, step % 8 === 0 ? 0.13 : 0.08)
      },
    },
  ],

  silent: [
    {
      id: 'silent_quem_escreveu',
      title: 'Quem Escreveu?',
      bpm: 94,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Playful tiptoe curiosity in Dm -> Bbmaj7 -> Gm9 -> A7b9
        const bass: Record<number, number> = {
          0: 38, 2: 45, 4: 41, 6: 45, 8: 34, 10: 41, 12: 38, 14: 41,
          16: 31, 18: 38, 20: 34, 22: 38, 24: 33, 26: 40, 28: 37, 30: 40,
        }
        const chords: Record<number, number[]> = {
          0: [50, 53, 57, 60],
          8: [46, 50, 53, 57],
          16: [55, 58, 62, 65],
          24: [57, 61, 64, 67],
        }
        const tipToe: Record<number, number> = {
          0: 74, 3: 77, 5: 76, 7: 74, 10: 70, 13: 74, 15: 72,
          16: 74, 19: 79, 21: 77, 23: 74, 25: 73, 28: 76, 30: 73,
        }
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 1.4, 0.25)
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 5.8, 0.16)
        if (tipToe[step] !== undefined) scheduleKalimbaNote(ctx, dest, tipToe[step], t, stepSec * 1.2, 0.13)
        if (step % 4 === 2) scheduleWoodClick(ctx, dest, t, 0.08, 860)
        if (step % 2 === 1) scheduleBrushShaker(ctx, noise, dest, t, 0.03)
        if (step % 8 === 0) scheduleSoftKick(ctx, dest, t, 0.13)
      },
    },
    {
      id: 'silent_leitura_silenciosa',
      title: 'Leitura Silenciosa',
      bpm: 90,
      stepsPerBeat: 2,
      lengthSteps: 32,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Hushed clockwork archive puzzle in Am9 -> Fmaj7 -> Dm9 -> E7
        const chords: Record<number, number[]> = {
          0: [57, 60, 64, 67, 71],
          8: [53, 57, 60, 64],
          16: [50, 53, 57, 60, 64],
          24: [52, 56, 59, 62],
        }
        const bass: Record<number, number> = {
          0: 45, 4: 40, 8: 41, 12: 36, 16: 38, 20: 45, 24: 40, 28: 44, 30: 47,
        }
        const chimes: Record<number, number> = {
          1: 76, 4: 72, 6: 79, 9: 77, 12: 76, 14: 72,
          17: 74, 20: 77, 22: 76, 25: 75, 28: 79, 31: 76,
        }
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 6.8, 0.19)
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 2.2, 0.25)
        if (chimes[step] !== undefined) scheduleChimeNote(ctx, dest, chimes[step], t, stepSec * 1.8, 0.1)
        if (step % 4 === 0) scheduleSoftKick(ctx, dest, t, 0.12)
        if (step % 4 === 2) scheduleBrushShaker(ctx, noise, dest, t, 0.036)
        if (step % 8 === 6) scheduleWoodClick(ctx, dest, t, 0.065, 740)
      },
    },
  ],

  debate: [
    {
      id: 'debate_teoria_call',
      title: 'Teoria da Call',
      bpm: 112,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.07,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Lively investigative banter in Em -> Cmaj7 -> Am9 -> B7
        const bass: Record<number, number> = {
          0: 40, 3: 43, 4: 45, 6: 47, 8: 36, 11: 40, 12: 43, 14: 40,
          16: 33, 19: 36, 20: 40, 22: 43, 24: 35, 26: 39, 28: 42, 30: 39,
        }
        const stabs: Record<number, number[]> = {
          2: [52, 55, 59, 64],
          6: [52, 55, 59, 62],
          10: [48, 52, 55, 59],
          14: [48, 52, 55, 62],
          18: [45, 48, 52, 57],
          22: [45, 48, 52, 55],
          26: [47, 51, 54, 59],
          30: [47, 51, 54, 57],
        }
        const banter: Record<number, number> = {
          0: 76, 2: 79, 5: 76, 7: 74, 8: 72, 11: 76, 14: 74,
          16: 72, 18: 76, 21: 74, 23: 72, 24: 71, 27: 75, 29: 78, 31: 75,
        }
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 1.4, 0.28)
        if (stabs[step]) scheduleFeltChord(ctx, dest, stabs[step], t, stepSec * 1.5, 0.19)
        if (banter[step] !== undefined) scheduleKalimbaNote(ctx, dest, banter[step], t, stepSec * 1.15, 0.13)
        if (step % 4 === 0) scheduleSoftKick(ctx, dest, t, 0.17)
        if (step % 4 === 2) scheduleWoodClick(ctx, dest, t, 0.095, 820)
        scheduleBrushShaker(ctx, noise, dest, t, step % 2 === 1 ? 0.042 : 0.02, step % 8 === 6)
      },
    },
    {
      id: 'debate_cumplice_sala',
      title: 'Cúmplice na Sala',
      bpm: 116,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Mischievous bluff-and-banter groove in Gm -> Ebmaj7 -> Cm9 -> D7
        const bass: Record<number, number> = {
          0: 43, 2: 46, 4: 50, 6: 48, 8: 39, 10: 43, 12: 46, 14: 43,
          16: 36, 18: 39, 20: 43, 22: 41, 24: 38, 26: 42, 28: 45, 30: 42,
        }
        const chords: Record<number, number[]> = {
          0: [55, 58, 62, 65],
          10: [51, 55, 58, 62],
          16: [48, 51, 55, 62],
          26: [50, 54, 57, 60],
        }
        const cheeky: Record<number, number> = {
          1: 79, 3: 77, 5: 74, 8: 75, 11: 79, 14: 77,
          17: 75, 19: 74, 21: 72, 24: 74, 27: 78, 29: 81, 31: 78,
        }
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 1.35, 0.28)
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 3.6, 0.18)
        if (cheeky[step] !== undefined) scheduleBanterPluck(ctx, dest, cheeky[step], t, stepSec * 1.1, 0.1)
        if (step % 4 === 0) scheduleSoftKick(ctx, dest, t, 0.17)
        if (step % 4 === 2) scheduleWoodClick(ctx, dest, t, 0.09, 900)
        if (step % 2 === 1) scheduleBrushShaker(ctx, noise, dest, t, 0.04, step === 15 || step === 31)
      },
    },
    {
      id: 'debate_acusacao_cruzada',
      title: 'Acusação Cruzada',
      bpm: 118,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Spirited cross-examination caper in Dm -> Bbmaj7 -> Gm9 -> A7
        const bass: Record<number, number> = {
          0: 38, 3: 41, 4: 45, 6: 43, 8: 34, 11: 38, 12: 41, 14: 38,
          16: 43, 19: 46, 20: 50, 22: 46, 24: 45, 27: 49, 28: 52, 30: 49,
        }
        const chords: Record<number, number[]> = {
          2: [50, 53, 57, 62],
          10: [46, 50, 53, 57],
          18: [55, 58, 62, 65],
          26: [57, 61, 64, 67],
        }
        const lead: Record<number, number> = {
          0: 74, 2: 77, 4: 81, 7: 79, 9: 77, 12: 74, 14: 77,
          16: 79, 18: 82, 21: 81, 23: 79, 24: 76, 26: 81, 29: 79, 31: 76,
        }
        if (bass[step] !== undefined) scheduleWarmBass(ctx, dest, bass[step], t, stepSec * 1.35, 0.28)
        if (chords[step]) scheduleFeltChord(ctx, dest, chords[step], t, stepSec * 3.4, 0.18)
        if (lead[step] !== undefined) scheduleKalimbaNote(ctx, dest, lead[step], t, stepSec * 1.1, 0.13)
        if (step === 4 || step === 20) scheduleChimeNote(ctx, dest, step === 4 ? 86 : 82, t, stepSec * 1.8, 0.085)
        if (step % 4 === 0) scheduleSoftKick(ctx, dest, t, 0.17)
        if (step % 4 === 2) scheduleWoodClick(ctx, dest, t, 0.095, 760)
        scheduleBrushShaker(ctx, noise, dest, t, step % 2 === 1 ? 0.04 : 0.018, step === 14 || step === 30)
      },
    },
  ],
}

function pickTrackIndex(mood: Exclude<QuemMusicMood, 'off'>): number {
  const pool = TRACKS[mood]
  const base = mood === 'lobby' ? lobbySeed : desiredVariant
  return ((base + manualOffset) % pool.length + pool.length) % pool.length
}

function getTrackInfo(mood: Exclude<QuemMusicMood, 'off'>, index: number): QuemTrackInfo {
  const pool = TRACKS[mood]
  const safe = ((index % pool.length) + pool.length) % pool.length
  const track = pool[safe]
  return { id: track.id, title: track.title, mood, index: safe, total: pool.length }
}

function fadeOutAndDispose(loop: ActiveMusicLoop, nodes: EngineNodes): void {
  if (loop.timerId !== null && typeof window !== 'undefined') {
    window.clearInterval(loop.timerId)
    loop.timerId = null
  }
  const now = nodes.ctx.currentTime
  loop.gain.gain.cancelScheduledValues(now)
  loop.gain.gain.setValueAtTime(loop.gain.gain.value, now)
  loop.gain.gain.linearRampToValueAtTime(0.0001, now + CROSSFADE_OUT_SEC)
  fadingGains.add(loop.gain)
  if (typeof window !== 'undefined') {
    const id = window.setTimeout(() => {
      cleanupTimers.delete(id)
      fadingGains.delete(loop.gain)
      try {
        loop.gain.disconnect()
      } catch {
        // Already disconnected
      }
    }, Math.ceil((CROSSFADE_OUT_SEC + 0.12) * 1000))
    cleanupTimers.add(id)
  }
}

function startLoop(mood: Exclude<QuemMusicMood, 'off'>, trackIndex: number, nodes: EngineNodes): void {
  const pool = TRACKS[mood]
  const safeIdx = ((trackIndex % pool.length) + pool.length) % pool.length
  const track = pool[safeIdx]
  const now = nodes.ctx.currentTime
  const gain = nodes.ctx.createGain()
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.linearRampToValueAtTime(1, now + CROSSFADE_IN_SEC)
  gain.connect(nodes.musicInput)

  const stepSec = 60 / track.bpm / track.stepsPerBeat
  const loop: ActiveMusicLoop = {
    mood,
    trackIndex: safeIdx,
    trackId: track.id,
    gain,
    step: 0,
    nextStepTime: now + 0.04,
    timerId: null,
  }

  const pump = () => {
    if (activeLoop !== loop || !engine || engine.ctx.state !== 'running') return
    const horizon = engine.ctx.currentTime + SCHEDULE_AHEAD_SEC
    while (loop.nextStepTime < horizon) {
      const swingOffset = track.swing && loop.step % 2 === 1 ? stepSec * track.swing : 0
      track.schedule(
        engine.ctx,
        engine.noiseBuffer,
        loop.gain,
        loop.step % track.lengthSteps,
        loop.nextStepTime + swingOffset,
        stepSec,
      )
      loop.step = (loop.step + 1) % track.lengthSteps
      loop.nextStepTime += stepSec
    }
  }

  activeLoop = loop
  pump()
  if (typeof window !== 'undefined') {
    loop.timerId = window.setInterval(pump, LOOKAHEAD_MS)
  }
  notifyTrack()
}

function syncMusic(): void {
  const shouldPlay = settings.enabled && settings.music && desiredMood !== 'off'
  if (!shouldPlay) {
    if (activeLoop && engine) {
      fadeOutAndDispose(activeLoop, engine)
    }
    activeLoop = null
    notifyTrack()
    return
  }

  const nodes = ensureEngine()
  if (!nodes) return
  if (nodes.ctx.state !== 'running') {
    attachUnlockListeners()
    notifyTrack()
    return
  }

  const targetMood = desiredMood as Exclude<QuemMusicMood, 'off'>
  const targetIndex = pickTrackIndex(targetMood)
  if (activeLoop && activeLoop.mood === targetMood && activeLoop.trackIndex === targetIndex) {
    return
  }
  if (activeLoop) {
    fadeOutAndDispose(activeLoop, nodes)
    activeLoop = null
  }
  startLoop(targetMood, targetIndex, nodes)
}

function attachUnlockListeners(): void {
  if (unlockListenersAttached || typeof window === 'undefined') return
  unlockListenersAttached = true
  const onGesture = () => {
    unlockQuemAudio()
    if (engine && engine.ctx.state === 'running') {
      for (const ev of ['pointerdown', 'keydown', 'click'] as const) {
        window.removeEventListener(ev, onGesture, true)
      }
      unlockListenersAttached = false
    }
  }
  for (const ev of ['pointerdown', 'keydown', 'click'] as const) {
    window.addEventListener(ev, onGesture, true)
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function getQuemAudioSettings(): QuemAudioSettings {
  return { ...settings }
}

export function subscribeQuemAudioSettings(
  listener: (next: QuemAudioSettings) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function updateQuemAudioSettings(patch: Partial<QuemAudioSettings>): void {
  settings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : settings.enabled,
    music: typeof patch.music === 'boolean' ? patch.music : settings.music,
    sfx: typeof patch.sfx === 'boolean' ? patch.sfx : settings.sfx,
    voice: typeof patch.voice === 'boolean' ? patch.voice : settings.voice,
    volume: typeof patch.volume === 'number' ? clampVolume(patch.volume) : settings.volume,
  }
  saveSettings(settings)
  if (engine && engine.ctx.state !== 'closed') {
    applyGainsSmooth(engine)
    if (!settings.enabled || !settings.voice) {
      stopVoiceover(engine.ctx)
    }
  }
  if (settings.enabled && settings.music) {
    unlockQuemAudio()
  }
  syncMusic()
  notifySettings()
}

export function getCurrentQuemTrack(): QuemTrackInfo | null {
  if (desiredMood === 'off') return null
  if (activeLoop && activeLoop.mood === desiredMood) {
    return getTrackInfo(activeLoop.mood, activeLoop.trackIndex)
  }
  return getTrackInfo(desiredMood, pickTrackIndex(desiredMood))
}

export function subscribeQuemTrack(
  listener: (track: QuemTrackInfo | null) => void,
): () => void {
  trackListeners.add(listener)
  return () => trackListeners.delete(listener)
}

export function setQuemMusicMood(mood: QuemMusicMood, variant = 0): void {
  const moodChanged = mood !== desiredMood
  const variantChanged = variant !== desiredVariant
  desiredMood = mood
  desiredVariant = variant
  if (moodChanged || variantChanged) {
    manualOffset = 0
  }
  if (mood === 'lobby' && moodChanged) {
    lobbySeed = (lobbySeed + 1) % TRACKS.lobby.length
  }
  syncMusic()
  notifyTrack()
}

export function nextQuemTrack(): void {
  if (desiredMood === 'off') return
  manualOffset += 1
  unlockQuemAudio()
  syncMusic()
  notifyTrack()
}

export function unlockQuemAudio(): void {
  const nodes = ensureEngine()
  if (!nodes) return
  if (nodes.ctx.state === 'suspended') {
    nodes.ctx.resume().then(() => {
      syncMusic()
      if (!voicesPreloaded && settings.enabled && settings.voice) {
        voicesPreloaded = true
        void loadVoiceNames()
        preloadVoiceovers(nodes.ctx, ALL_VOICE_URLS)
      }
    }).catch(() => {
      // Blocked until user gesture
    })
  } else if (nodes.ctx.state === 'running') {
    syncMusic()
    if (!voicesPreloaded && settings.enabled && settings.voice) {
      voicesPreloaded = true
      void loadVoiceNames()
      preloadVoiceovers(nodes.ctx, ALL_VOICE_URLS)
    }
  }
}

export function stopQuemAudio(): void {
  desiredMood = 'off'
  manualOffset = 0
  if (engine) {
    stopVoiceover(engine.ctx)
  }
  if (activeLoop && engine) {
    fadeOutAndDispose(activeLoop, engine)
  }
  activeLoop = null
  notifyTrack()
}

export function playQuemVoice(cue: QuemVoiceCue, authorName?: string | null): void {
  if (!settings.enabled || !settings.voice) return
  const nodes = ensureEngine()
  if (!nodes) return

  const pool = VOICE_CLIPS[cue]
  if (!pool.length) return
  const idx = voiceCursor.get(cue) ?? 0
  voiceCursor.set(cue, (idx + 1) % pool.length)
  const start = () => {
    if (!settings.enabled || !settings.voice || nodes.ctx.state !== 'running') return
    const fire = () => {
      if (!settings.enabled || !settings.voice || nodes.ctx.state !== 'running') return
      const urls: string[] = [pool[idx]]
      if (cue === 'author') {
        const nameUrl = resolveVoiceNameUrl(authorName)
        if (nameUrl) urls.push(nameUrl)
      }
      playVoiceoverSequence(nodes.ctx, nodes.voiceBusGain, urls, {
        gapSec: 0.09,
        onDuck: dur => duckMusicForSfx(nodes, 0.28, Math.max(0.5, dur + 0.14)),
      })
    }
    if (cue === 'author' && authorName) {
      void loadVoiceNames().then(fire)
    } else {
      fire()
    }
  }

  if (nodes.ctx.state === 'suspended') {
    nodes.ctx.resume().then(start).catch(() => {})
    return
  }
  start()
}

export function playQuemSfx(sfx: QuemSfx): void {
  if (!settings.enabled || !settings.sfx) return
  const nowMs = Date.now()
  const prev = lastSfxAt.get(sfx) ?? 0
  if (nowMs - prev < SFX_MIN_GAP_MS) return
  lastSfxAt.set(sfx, nowMs)

  const nodes = ensureEngine()
  if (!nodes) return
  if (nodes.ctx.state === 'suspended') {
    nodes.ctx.resume().catch(() => {})
    return
  }
  if (nodes.ctx.state !== 'running') return

  const { ctx, sfxInput, noiseBuffer } = nodes
  const t = ctx.currentTime + 0.005

  switch (sfx) {
    case 'mark': {
      scheduleWoodClick(ctx, sfxInput, t, 0.22, 820)
      scheduleKalimbaNote(ctx, sfxInput, 74, t + 0.012, 0.1, 0.11)
      break
    }
    case 'hint': {
      duckMusicForSfx(nodes, 0.68, 0.4)
      scheduleBrushShaker(ctx, noiseBuffer, sfxInput, t, 0.07, true)
      scheduleChimeNote(ctx, sfxInput, 74, t + 0.015, 0.24, 0.14)
      scheduleChimeNote(ctx, sfxInput, 81, t + 0.085, 0.36, 0.16)
      break
    }
    case 'confirm': {
      duckMusicForSfx(nodes, 0.68, 0.35)
      scheduleFeltChord(ctx, sfxInput, [60, 64, 67, 72], t, 0.32, 0.26)
      scheduleKalimbaNote(ctx, sfxInput, 79, t + 0.055, 0.26, 0.15)
      break
    }
    case 'votes_reveal': {
      duckMusicForSfx(nodes, 0.56, 0.55)
      scheduleBrushShaker(ctx, noiseBuffer, sfxInput, t, 0.09, true)
      scheduleFeltChord(ctx, sfxInput, [57, 60, 64, 67, 71], t + 0.02, 0.5, 0.28)
      scheduleKalimbaNote(ctx, sfxInput, 76, t + 0.09, 0.28, 0.14)
      break
    }
    case 'author_reveal': {
      duckMusicForSfx(nodes, 0.48, 0.72)
      scheduleFeltChord(ctx, sfxInput, [53, 57, 60, 64, 69], t, 0.72, 0.32)
      const flare = [69, 72, 76, 81]
      flare.forEach((m, i) => {
        scheduleChimeNote(ctx, sfxInput, m, t + 0.03 + i * 0.055, 0.48, 0.16)
      })
      break
    }
    case 'story_reveal': {
      duckMusicForSfx(nodes, 0.58, 0.52)
      const bounce = [72, 76, 79, 84]
      bounce.forEach((m, i) => {
        scheduleKalimbaNote(ctx, sfxInput, m, t + i * 0.055, 0.28, 0.16)
      })
      scheduleChimeNote(ctx, sfxInput, 88, t + 0.22, 0.42, 0.13)
      break
    }
    case 'pearl_react': {
      scheduleChimeNote(ctx, sfxInput, 81, t, 0.24, 0.15)
      scheduleChimeNote(ctx, sfxInput, 85, t + 0.05, 0.28, 0.16)
      scheduleChimeNote(ctx, sfxInput, 88, t + 0.1, 0.4, 0.17)
      break
    }
    case 'victory': {
      duckMusicForSfx(nodes, 0.44, 1.1)
      const arp = [65, 69, 72, 76, 77, 81, 84, 89]
      arp.forEach((m, i) => {
        scheduleChimeNote(ctx, sfxInput, m, t + i * 0.062, 0.62, 0.17)
      })
      scheduleFeltChord(ctx, sfxInput, [53, 57, 60, 64, 69], t + 0.18, 1.1, 0.33)
      break
    }
    case 'tick': {
      scheduleWoodClick(ctx, sfxInput, t, 0.16, 880)
      break
    }
  }
}

export function listQuemTracks(): QuemTrackInfo[] {
  const all: QuemTrackInfo[] = []
  for (const mood of ['lobby', 'silent', 'debate'] as const) {
    const pool = TRACKS[mood]
    pool.forEach((track, index) => {
      all.push({ id: track.id, title: track.title, mood, index, total: pool.length })
    })
  }
  return all
}
