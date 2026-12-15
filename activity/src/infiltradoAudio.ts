// Procedural Web Audio API noir-deduction soundtrack, SFX, and voiceover engine for Infiltrado.
import { playVoiceoverSequence, preloadVoiceovers, stopVoiceover } from './voiceover'
import { loadVoiceNames, resolveVoiceNameUrl } from './voiceNames'
// Zero runtime dependencies, zero external audio assets, strict CSP safe,
// and graceful no-op fallback in headless, Node, or restricted environments.

export type SpyMusicMood = 'off' | 'lobby' | 'clues' | 'vote'

export type SpyTrackInfo = {
  id: string
  title: string
  mood: Exclude<SpyMusicMood, 'off'>
  index: number
  total: number
}

export type SpySfx =
  | 'card_flip'
  | 'turn_next'
  | 'vote_cast'
  | 'reveal_caught'
  | 'reveal_escaped'
  | 'victory'

export type SpyVoiceCue = 'clues' | 'vote' | 'caught' | 'escaped' | 'final'

export type SpyAudioSettings = {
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

const STORAGE_KEY = 'magna.infiltrado.audio.v1'

const DEFAULT_SETTINGS: SpyAudioSettings = {
  enabled: true,
  music: true,
  sfx: true,
  voice: true,
  volume: 0.42,
}

// Voice-call friendly gain staging: smoky noir lounge stays tucked beneath
// Discord call voices while card flips, ballot stamps, voiceover, and reveals stay clear.
const MUSIC_BUS_SCALE = 0.21
const SFX_BUS_SCALE = 0.62
const VOICE_BUS_SCALE = 0.88

const VOICE_CLIPS: Record<SpyVoiceCue, readonly string[]> = {
  clues: ['/vo/infiltrado/clues_1.mp3', '/vo/infiltrado/clues_2.mp3'],
  vote: ['/vo/infiltrado/vote_1.mp3', '/vo/infiltrado/vote_2.mp3'],
  caught: ['/vo/infiltrado/caught_1.mp3'],
  escaped: ['/vo/infiltrado/escaped_1.mp3'],
  final: ['/vo/infiltrado/final_1.mp3'],
}
const ALL_VOICE_URLS = Object.values(VOICE_CLIPS).flat()
const voiceCursor = new Map<SpyVoiceCue, number>()
let voicesPreloaded = false

const LOOKAHEAD_MS = 25
const SCHEDULE_AHEAD_SEC = 0.14
const CROSSFADE_OUT_SEC = 0.34
const CROSSFADE_IN_SEC = 0.46
const SFX_MIN_GAP_MS = 35

type ActiveMusicLoop = {
  mood: Exclude<SpyMusicMood, 'off'>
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

const listeners = new Set<(settings: SpyAudioSettings) => void>()
const trackListeners = new Set<(track: SpyTrackInfo | null) => void>()
const fadingGains = new Set<GainNode>()
const cleanupTimers = new Set<number>()
const lastSfxAt = new Map<SpySfx, number>()

let settings: SpyAudioSettings = loadSettings()
let engine: EngineNodes | null = null
let desiredMood: SpyMusicMood = 'off'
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

function loadSettings(): SpyAudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const obj = parsed as Partial<Record<keyof SpyAudioSettings, unknown>>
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

function saveSettings(next: SpyAudioSettings): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function notifySettings(): void {
  const snapshot: SpyAudioSettings = { ...settings }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function notifyTrack(): void {
  const info = getCurrentSpyTrack()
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

// Synthesize a warm smoky lounge impulse (~0.62s) with velvety high-frequency rolloff.
function createNoirLoungeImpulse(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const duration = 0.62
  const length = Math.max(1, Math.floor(sampleRate * duration))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  const lpAlpha = 0.22
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      const env = i < sampleRate * 0.012 ? i / (sampleRate * 0.012) : Math.pow(1 - t, 2.7)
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

    // Music bus: high-pass rumble cut, Discord vocal-pocket scoop, smoky low-pass ceiling.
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
    vocalDip.gain.setValueAtTime(-4.4, ctx.currentTime)

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(3700, ctx.currentTime)
    lp.Q.setValueAtTime(0.7, ctx.currentTime)

    const dryGain = ctx.createGain()
    dryGain.gain.setValueAtTime(0.82, ctx.currentTime)
    const wetGain = ctx.createGain()
    wetGain.gain.setValueAtTime(0.26, ctx.currentTime)

    const convolver = ctx.createConvolver()
    convolver.buffer = createNoirLoungeImpulse(ctx)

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

    // SFX bus: crisp direct path + subtle smoky lounge tail.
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

function duckMusicForSfx(nodes: EngineNodes, amount = 0.62, holdSec = 0.36): void {
  if (!settings.enabled || !settings.music) return
  const now = nodes.ctx.currentTime
  const g = nodes.musicDuckGain.gain
  g.cancelScheduledValues(now)
  g.setTargetAtTime(amount, now, 0.025)
  g.setTargetAtTime(1, now + holdSec, 0.14)
}

// ---------------------------------------------------------------------------
// Note Utilities & Smoky Noir-Detective Instrument Palette
// ---------------------------------------------------------------------------

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function scheduleNoirRhodesNote(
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
  out.gain.linearRampToValueAtTime(vel, t + 0.015)
  out.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.44), t + Math.min(dur * 0.62, 0.48))
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.18)

  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  const tine = ctx.createOscillator()
  tine.type = 'triangle'
  tine.frequency.setValueAtTime(freq * 2, t)
  const tineGain = ctx.createGain()
  tineGain.gain.setValueAtTime(vel * 0.19, t)
  tineGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.22, dur * 0.65))

  body.connect(out)
  tine.connect(tineGain)
  tineGain.connect(out)
  out.connect(dest)

  body.start(t)
  tine.start(t)
  body.stop(t + dur + 0.21)
  tine.stop(t + dur + 0.21)
}

function scheduleNoirChord(
  ctx: AudioContext,
  dest: AudioNode,
  notes: readonly number[],
  t: number,
  dur: number,
  vel: number,
): void {
  const per = vel / Math.sqrt(Math.max(1, notes.length))
  notes.forEach((m, i) => {
    scheduleNoirRhodesNote(ctx, dest, m, t + i * 0.016, dur, per)
  })
}

function scheduleUprightBass(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const pluck = ctx.createOscillator()
  pluck.type = 'triangle'
  pluck.frequency.setValueAtTime(freq, t)

  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(510, t)
  filter.frequency.exponentialRampToValueAtTime(140, t + Math.min(dur, 0.34))
  filter.Q.setValueAtTime(1.1, t)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.008)
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.35), t + Math.min(dur * 0.55, 0.32))
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09)

  pluck.connect(filter)
  body.connect(filter)
  filter.connect(env)
  env.connect(dest)

  pluck.start(t)
  body.start(t)
  pluck.stop(t + dur + 0.12)
  body.stop(t + dur + 0.12)
}

function scheduleVibraphone(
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
  out.gain.linearRampToValueAtTime(vel, t + 0.007)
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.28)

  const main = ctx.createOscillator()
  main.type = 'sine'
  main.frequency.setValueAtTime(freq, t)

  const shimmer = ctx.createOscillator()
  shimmer.type = 'sine'
  shimmer.frequency.setValueAtTime(freq * 4, t)
  const shimmerGain = ctx.createGain()
  shimmerGain.gain.setValueAtTime(vel * 0.11, t)
  shimmerGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.16, dur * 0.45))

  main.connect(out)
  shimmer.connect(shimmerGain)
  shimmerGain.connect(out)
  out.connect(dest)

  main.start(t)
  shimmer.start(t)
  main.stop(t + dur + 0.3)
  shimmer.stop(t + dur + 0.3)
}

function scheduleMutedHorn(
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

  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(Math.min(1850, Math.max(520, freq * 2.4)), t)
  bp.Q.setValueAtTime(2.6, t)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.024)
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.52), t + Math.min(dur * 0.65, 0.35))
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.07)

  osc.connect(bp)
  bp.connect(env)
  env.connect(dest)

  osc.start(t)
  osc.stop(t + dur + 0.1)
}

function scheduleBrushSweep(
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
  filter.frequency.setValueAtTime(open ? 4200 : 5400, t)
  filter.Q.setValueAtTime(1.3, t)

  const env = ctx.createGain()
  const dur = open ? 0.15 : 0.055
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

  src.connect(filter)
  filter.connect(env)
  env.connect(dest)
  src.start(t, Math.random() * 0.4, dur + 0.02)
}

function scheduleRimClick(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(760, t)
  osc.frequency.exponentialRampToValueAtTime(310, t + 0.026)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.002)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.042)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.05)
}

function scheduleHeartbeatSub(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(92, t)
  osc.frequency.exponentialRampToValueAtTime(44, t + 0.12)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.18)
}

// ---------------------------------------------------------------------------
// 7 Handcrafted Noir-Deduction Tracks across 3 Moods
// ---------------------------------------------------------------------------

type TrackDef = {
  id: string
  title: string
  bpm: number
  stepsPerBeat: number // 2 = 8th notes
  lengthSteps: number
  swing?: number
  schedule: (ctx: AudioContext, noise: AudioBuffer, dest: AudioNode, step: number, t: number, stepSec: number) => void
}

const TRACKS: Record<Exclude<SpyMusicMood, 'off'>, readonly TrackDef[]> = {
  lobby: [
    {
      id: 'lobby_beco_das_pistas',
      title: 'Beco das Pistas',
      bpm: 76,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.09,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Smoky Dm9 -> Gm9 -> Bbmaj7 -> A7b13 noir lounge
        const chords: Record<number, number[]> = {
          0: [50, 57, 60, 64, 65],
          8: [43, 50, 53, 57, 58],
          16: [46, 53, 57, 60, 62],
          24: [45, 52, 55, 58, 61],
        }
        const bass: Record<number, number> = {
          0: 38, 4: 41, 6: 40, 8: 31, 12: 34, 14: 33, 16: 34, 20: 38, 22: 36, 24: 33, 28: 37, 30: 39,
        }
        const vibes: Record<number, number> = {
          2: 74, 5: 72, 10: 70, 13: 74, 18: 77, 21: 74, 26: 73, 29: 76, 31: 72,
        }
        if (chords[step]) scheduleNoirChord(ctx, dest, chords[step], t, stepSec * 7.4, 0.22)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.3, 0.31)
        if (vibes[step] !== undefined) scheduleVibraphone(ctx, dest, vibes[step], t, stepSec * 2.4, 0.1)
        if (step % 4 === 2) scheduleBrushSweep(ctx, noise, dest, t, 0.042, step % 8 === 6)
        if (step % 8 === 0) scheduleHeartbeatSub(ctx, dest, t, 0.13)
      },
    },
    {
      id: 'lobby_cafe_meia_noite',
      title: 'Café da Meia-Noite',
      bpm: 82,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Late-night bossa-noir in Am9 -> Dm9 -> Fmaj7 -> E7b9
        const chords: Record<number, number[]> = {
          0: [57, 60, 64, 67, 71],
          6: [57, 60, 64, 67],
          8: [50, 53, 57, 60, 64],
          14: [50, 53, 57, 60],
          16: [53, 57, 60, 64, 67],
          22: [53, 57, 60, 64],
          24: [52, 56, 59, 62, 65],
        }
        const bass: Record<number, number> = {
          0: 45, 3: 40, 6: 45, 8: 38, 11: 45, 14: 38, 16: 41, 19: 36, 22: 41, 24: 40, 27: 44, 30: 47,
        }
        const vibes: Record<number, number> = {
          1: 76, 4: 72, 9: 77, 12: 74, 17: 76, 20: 72, 25: 71, 28: 74, 31: 76,
        }
        if (chords[step]) scheduleNoirChord(ctx, dest, chords[step], t, stepSec * 4.4, 0.2)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.2, 0.29)
        if (vibes[step] !== undefined) scheduleVibraphone(ctx, dest, vibes[step], t, stepSec * 2.0, 0.095)
        if (step % 2 === 0) scheduleBrushSweep(ctx, noise, dest, t, step % 4 === 2 ? 0.044 : 0.024)
        if (step % 8 === 3 || step % 8 === 6) scheduleRimClick(ctx, dest, t, 0.075)
      },
    },
  ],

  clues: [
    {
      id: 'clues_dossie_aberto',
      title: 'Dossiê Aberto',
      bpm: 92,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.08,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Walking investigative noir in Cm9 -> Fm9 -> Abmaj7 -> G7b9
        const bass: Record<number, number> = {
          0: 36, 2: 39, 4: 43, 6: 42, 8: 41, 10: 44, 12: 48, 14: 46,
          16: 44, 18: 43, 20: 41, 22: 39, 24: 43, 26: 41, 28: 38, 30: 35,
        }
        const chords: Record<number, number[]> = {
          0: [48, 55, 58, 62, 63],
          8: [41, 48, 51, 55, 56],
          16: [44, 51, 55, 58, 60],
          24: [43, 50, 53, 56, 59],
        }
        const vibes: Record<number, number> = {
          2: 75, 5: 74, 7: 72, 10: 77, 13: 75, 18: 79, 21: 75, 24: 74, 27: 71, 30: 74,
        }
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 1.8, 0.31)
        if (chords[step]) scheduleNoirChord(ctx, dest, chords[step], t, stepSec * 6.0, 0.18)
        if (vibes[step] !== undefined) scheduleVibraphone(ctx, dest, vibes[step], t, stepSec * 1.9, 0.1)
        if (step % 4 === 2) scheduleRimClick(ctx, dest, t, 0.08)
        if (step % 2 === 1) scheduleBrushSweep(ctx, noise, dest, t, 0.036, step % 8 === 7)
        if (step % 8 === 0) scheduleHeartbeatSub(ctx, dest, t, 0.14)
      },
    },
    {
      id: 'clues_olhar_desconfiado',
      title: 'Olhar Desconfiado',
      bpm: 96,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Suspicious stealth groove in Em9 -> Cmaj7 -> Am9 -> B7#9
        const bass: Record<number, number> = {
          0: 40, 3: 43, 4: 47, 6: 46, 8: 36, 11: 40, 12: 43, 14: 42,
          16: 33, 19: 36, 20: 40, 22: 39, 24: 35, 27: 39, 28: 42, 30: 41,
        }
        const chords: Record<number, number[]> = {
          2: [52, 55, 59, 62, 66],
          10: [48, 52, 55, 59, 62],
          18: [45, 48, 52, 55, 59],
          26: [47, 51, 54, 57, 62],
        }
        const horn: Record<number, number> = {
          0: 71, 4: 72, 6: 71, 10: 67, 16: 69, 20: 72, 22: 71, 26: 75, 29: 71,
        }
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 1.7, 0.3)
        if (chords[step]) scheduleNoirChord(ctx, dest, chords[step], t, stepSec * 4.6, 0.17)
        if (horn[step] !== undefined) scheduleMutedHorn(ctx, dest, horn[step], t, stepSec * 2.2, 0.11)
        if (step % 4 === 2) scheduleBrushSweep(ctx, noise, dest, t, 0.044, step === 14 || step === 30)
        if (step % 8 === 4) scheduleRimClick(ctx, dest, t, 0.08)
      },
    },
    {
      id: 'clues_voz_no_escuro',
      title: 'Voz no Escuro',
      bpm: 88,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.07,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Midnight intrigue in F#m9 -> Bm9 -> Dmaj7 -> C#7b9
        const chords: Record<number, number[]> = {
          0: [54, 57, 61, 64, 68],
          8: [47, 50, 54, 57, 61],
          16: [50, 54, 57, 61, 64],
          24: [49, 53, 56, 59, 62],
        }
        const bass: Record<number, number> = {
          0: 42, 4: 45, 6: 44, 8: 35, 12: 38, 14: 42, 16: 38, 20: 42, 22: 40, 24: 37, 28: 41, 30: 43,
        }
        const vibes: Record<number, number> = {
          1: 73, 3: 76, 6: 80, 9: 78, 11: 74, 14: 73, 17: 78, 21: 76, 25: 77, 28: 73, 31: 71,
        }
        if (chords[step]) scheduleNoirChord(ctx, dest, chords[step], t, stepSec * 6.8, 0.2)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.3, 0.28)
        if (vibes[step] !== undefined) scheduleVibraphone(ctx, dest, vibes[step], t, stepSec * 2.1, 0.11)
        if (step % 4 === 0) scheduleHeartbeatSub(ctx, dest, t, 0.13)
        if (step % 4 === 2) scheduleBrushSweep(ctx, noise, dest, t, 0.038)
      },
    },
  ],

  vote: [
    {
      id: 'vote_hora_da_acusacao',
      title: 'Hora da Acusação',
      bpm: 110,
      stepsPerBeat: 2,
      lengthSteps: 16,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Tense hushed Gm deliberation pulse
        const ostinato = [43, 43, 46, 43, 49, 46, 43, 42, 43, 43, 46, 43, 50, 49, 46, 42]
        scheduleUprightBass(ctx, dest, ostinato[step % 16], t, stepSec * 0.9, step % 4 === 0 ? 0.3 : 0.19)
        if (step === 0 || step === 8) scheduleHeartbeatSub(ctx, dest, t, 0.21)
        if (step === 2 || step === 10) scheduleHeartbeatSub(ctx, dest, t, 0.12)
        if (step % 4 === 2) scheduleRimClick(ctx, dest, t, 0.085)
        if (step % 2 === 1) scheduleBrushSweep(ctx, noise, dest, t, 0.034)
        if (step === 0) scheduleVibraphone(ctx, dest, 79, t, stepSec * 2.6, 0.095)
        if (step === 8) scheduleVibraphone(ctx, dest, 78, t, stepSec * 2.6, 0.085)
        if (step === 12) scheduleMutedHorn(ctx, dest, 70, t, stepSec * 2.4, 0.09)
      },
    },
    {
      id: 'vote_alibi_quebrado',
      title: 'Álibi Quebrado',
      bpm: 114,
      stepsPerBeat: 2,
      lengthSteps: 16,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Chromatic Dm noir tension line
        const bassLine = [38, 45, 44, 43, 38, 45, 44, 41, 38, 45, 44, 43, 41, 40, 39, 37]
        scheduleUprightBass(ctx, dest, bassLine[step % 16], t, stepSec * 0.88, step % 2 === 0 ? 0.28 : 0.18)
        if (step === 0) scheduleNoirChord(ctx, dest, [50, 53, 57, 61], t, stepSec * 3.4, 0.16)
        if (step === 8) scheduleNoirChord(ctx, dest, [50, 53, 56, 61], t, stepSec * 3.4, 0.16)
        if (step === 6 || step === 14) {
          scheduleMutedHorn(ctx, dest, step === 6 ? 74 : 73, t, stepSec * 1.4, 0.1)
        }
        if (step % 4 === 0) scheduleHeartbeatSub(ctx, dest, t, 0.18)
        if (step % 4 === 2) scheduleBrushSweep(ctx, noise, dest, t, 0.044, step === 14)
        if (step === 4 || step === 12) scheduleRimClick(ctx, dest, t, 0.07)
      },
    },
  ],
}

function pickTrackIndex(mood: Exclude<SpyMusicMood, 'off'>): number {
  const pool = TRACKS[mood]
  const base = mood === 'lobby' ? lobbySeed : desiredVariant
  return ((base + manualOffset) % pool.length + pool.length) % pool.length
}

function getTrackInfo(mood: Exclude<SpyMusicMood, 'off'>, index: number): SpyTrackInfo {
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

function startLoop(mood: Exclude<SpyMusicMood, 'off'>, trackIndex: number, nodes: EngineNodes): void {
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
    // Guard against background-tab timer throttling bursts.
    if (loop.nextStepTime < engine.ctx.currentTime - 0.25) {
      loop.nextStepTime = engine.ctx.currentTime + 0.03
    }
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

  const targetMood = desiredMood as Exclude<SpyMusicMood, 'off'>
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
    unlockSpyAudio()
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

export function getSpyAudioSettings(): SpyAudioSettings {
  return { ...settings }
}

export function subscribeSpyAudioSettings(
  listener: (next: SpyAudioSettings) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function updateSpyAudioSettings(patch: Partial<SpyAudioSettings>): void {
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
    unlockSpyAudio()
  }
  syncMusic()
  notifySettings()
}

export function getCurrentSpyTrack(): SpyTrackInfo | null {
  if (desiredMood === 'off') return null
  if (activeLoop && activeLoop.mood === desiredMood) {
    return getTrackInfo(activeLoop.mood, activeLoop.trackIndex)
  }
  return getTrackInfo(desiredMood, pickTrackIndex(desiredMood))
}

export function subscribeSpyTrack(
  listener: (track: SpyTrackInfo | null) => void,
): () => void {
  trackListeners.add(listener)
  return () => trackListeners.delete(listener)
}

export function setSpyMusicMood(mood: SpyMusicMood, variant = 0): void {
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

export function nextSpyTrack(): void {
  if (desiredMood === 'off') return
  manualOffset += 1
  unlockSpyAudio()
  syncMusic()
  notifyTrack()
}

export function unlockSpyAudio(): void {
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

export function stopSpyAudio(): void {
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

export function playSpyVoice(cue: SpyVoiceCue, agentName?: string | null): void {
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
      if (cue === 'caught' || cue === 'escaped') {
        const nameUrl = resolveVoiceNameUrl(agentName)
        if (nameUrl) urls.push(nameUrl)
      }
      playVoiceoverSequence(nodes.ctx, nodes.voiceBusGain, urls, {
        gapSec: 0.09,
        onDuck: dur => duckMusicForSfx(nodes, 0.28, Math.max(0.5, dur + 0.14)),
      })
    }
    if ((cue === 'caught' || cue === 'escaped') && agentName) {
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

export function playSpySfx(sfx: SpySfx): void {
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
    case 'card_flip': {
      scheduleBrushSweep(ctx, noiseBuffer, sfxInput, t, 0.14, false)
      scheduleRimClick(ctx, sfxInput, t + 0.025, 0.22)
      scheduleVibraphone(ctx, sfxInput, 74, t + 0.03, 0.14, 0.1)
      break
    }
    case 'turn_next': {
      duckMusicForSfx(nodes, 0.75, 0.28)
      scheduleRimClick(ctx, sfxInput, t, 0.18)
      scheduleVibraphone(ctx, sfxInput, 69, t + 0.02, 0.18, 0.14)
      scheduleVibraphone(ctx, sfxInput, 74, t + 0.085, 0.24, 0.16)
      break
    }
    case 'vote_cast': {
      duckMusicForSfx(nodes, 0.68, 0.34)
      scheduleHeartbeatSub(ctx, sfxInput, t, 0.24)
      scheduleRimClick(ctx, sfxInput, t + 0.015, 0.24)
      scheduleNoirChord(ctx, sfxInput, [57, 60, 64], t + 0.03, 0.26, 0.22)
      break
    }
    case 'reveal_caught': {
      duckMusicForSfx(nodes, 0.48, 0.75)
      const notes = [62, 66, 69, 74, 78]
      notes.forEach((m, i) => {
        scheduleVibraphone(ctx, sfxInput, m, t + i * 0.055, 0.48, 0.16)
      })
      scheduleNoirChord(ctx, sfxInput, [50, 57, 62, 66, 69], t + 0.07, 0.72, 0.28)
      break
    }
    case 'reveal_escaped': {
      duckMusicForSfx(nodes, 0.52, 0.75)
      // Sly noir spy minor-major7 getaway sting
      scheduleNoirChord(ctx, sfxInput, [50, 53, 57, 61], t, 0.65, 0.26)
      scheduleMutedHorn(ctx, sfxInput, 73, t + 0.04, 0.34, 0.17)
      scheduleVibraphone(ctx, sfxInput, 74, t + 0.12, 0.25, 0.14)
      scheduleVibraphone(ctx, sfxInput, 73, t + 0.22, 0.42, 0.15)
      break
    }
    case 'victory': {
      duckMusicForSfx(nodes, 0.45, 1.1)
      const arp = [62, 66, 69, 74, 76, 78, 81, 86]
      arp.forEach((m, i) => {
        scheduleVibraphone(ctx, sfxInput, m, t + i * 0.065, 0.62, 0.17)
      })
      scheduleNoirChord(ctx, sfxInput, [50, 57, 62, 66, 69], t + 0.18, 1.05, 0.32)
      break
    }
  }
}

export function listSpyTracks(): SpyTrackInfo[] {
  const all: SpyTrackInfo[] = []
  for (const mood of ['lobby', 'clues', 'vote'] as const) {
    const pool = TRACKS[mood]
    pool.forEach((track, index) => {
      all.push({ id: track.id, title: track.title, mood, index, total: pool.length })
    })
  }
  return all
}
