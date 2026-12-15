// Procedural Web Audio API spy-constellation soundtrack, SFX, and voiceover engine for Codenames.
import { playVoiceover, preloadVoiceovers, stopVoiceover } from './voiceover'
// Zero runtime dependencies, zero external audio assets, strict CSP safe,
// and graceful no-op fallback in headless, Node, or restricted environments.

export type CodenamesMusicMood = 'off' | 'lobby' | 'hint' | 'intercept' | 'guess'

export type CodenamesTrackInfo = {
  id: string
  title: string
  mood: Exclude<CodenamesMusicMood, 'off'>
  index: number
  total: number
}

export type CodenamesSfx =
  | 'card_tap'
  | 'clue_send'
  | 'clues_reveal'
  | 'intercept_lock'
  | 'confirm'
  | 'reveal_good'
  | 'reveal_even'
  | 'victory'
  | 'tick'

export type CodenamesVoiceCue = 'hint' | 'intercept' | 'guess' | 'reveal' | 'red_wins' | 'blue_wins' | 'tie'

export type CodenamesAudioSettings = {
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

const STORAGE_KEY = 'magna.codenames.audio.v1'

const DEFAULT_SETTINGS: CodenamesAudioSettings = {
  enabled: true,
  music: true,
  sfx: true,
  voice: true,
  volume: 0.42,
}

// Voice-call friendly gain staging: atmospheric music stays politely tucked
// beneath Discord voices while tile clicks, voiceover, and reveal chimes stay crisp.
const MUSIC_BUS_SCALE = 0.21
const SFX_BUS_SCALE = 0.62
const VOICE_BUS_SCALE = 0.88

const VOICE_CLIPS: Record<CodenamesVoiceCue, string> = {
  hint: '/vo/codenames/hint_1.mp3',
  intercept: '/vo/codenames/intercept_1.mp3',
  guess: '/vo/codenames/guess_1.mp3',
  reveal: '/vo/codenames/reveal_1.mp3',
  red_wins: '/vo/codenames/red_wins.mp3',
  blue_wins: '/vo/codenames/blue_wins.mp3',
  tie: '/vo/codenames/tie.mp3',
}
const ALL_VOICE_URLS = Object.values(VOICE_CLIPS)
let voicesPreloaded = false

const LOOKAHEAD_MS = 25
const SCHEDULE_AHEAD_SEC = 0.14
const CROSSFADE_OUT_SEC = 0.34
const CROSSFADE_IN_SEC = 0.46
const SFX_MIN_GAP_MS = 35

type ActiveMusicLoop = {
  mood: Exclude<CodenamesMusicMood, 'off'>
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

const listeners = new Set<(settings: CodenamesAudioSettings) => void>()
const trackListeners = new Set<(track: CodenamesTrackInfo | null) => void>()
const fadingGains = new Set<GainNode>()
const cleanupTimers = new Set<number>()
const lastSfxAt = new Map<CodenamesSfx, number>()

let settings: CodenamesAudioSettings = loadSettings()
let engine: EngineNodes | null = null
let desiredMood: CodenamesMusicMood = 'off'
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

function loadSettings(): CodenamesAudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const obj = parsed as Partial<Record<keyof CodenamesAudioSettings, unknown>>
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

function saveSettings(next: CodenamesAudioSettings): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function notifySettings(): void {
  const snapshot: CodenamesAudioSettings = { ...settings }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function notifyTrack(): void {
  const info = getCurrentCodenamesTrack()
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

// Synthesize an airy nocturnal observatory impulse (~0.52s) for celesta & Rhodes depth.
function createObservatoryImpulse(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const duration = 0.52
  const length = Math.max(1, Math.floor(sampleRate * duration))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  const lpAlpha = 0.28
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      const env = i < sampleRate * 0.01 ? i / (sampleRate * 0.01) : Math.pow(1 - t, 2.5)
      const white = Math.random() * 2 - 1
      lp += lpAlpha * (white - lp)
      data[i] = lp * env * 0.55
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

    // Music bus: high-pass rumble cut, warm low-pass ceiling, and a Discord vocal-pocket scoop.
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
    lp.frequency.setValueAtTime(3850, ctx.currentTime)
    lp.Q.setValueAtTime(0.7, ctx.currentTime)

    const dryGain = ctx.createGain()
    dryGain.gain.setValueAtTime(0.84, ctx.currentTime)
    const wetGain = ctx.createGain()
    wetGain.gain.setValueAtTime(0.24, ctx.currentTime)

    const convolver = ctx.createConvolver()
    convolver.buffer = createObservatoryImpulse(ctx)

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

    // SFX bus: direct crisp path + light shimmer send.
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

function duckMusicForSfx(nodes: EngineNodes, amount = 0.62, holdSec = 0.35): void {
  if (!settings.enabled || !settings.music) return
  const now = nodes.ctx.currentTime
  const g = nodes.musicDuckGain.gain
  g.cancelScheduledValues(now)
  g.setTargetAtTime(amount, now, 0.025)
  g.setTargetAtTime(1, now + holdSec, 0.14)
}

// ---------------------------------------------------------------------------
// Note utilities & Spy-Constellation Instrument Palette
// ---------------------------------------------------------------------------

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function scheduleRhodesNote(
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
  out.gain.linearRampToValueAtTime(vel, t + 0.012)
  out.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.42), t + Math.min(dur * 0.6, 0.45))
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.16)

  // Warm fundamental sine
  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  // Gentle bell-tine overtone
  const tine = ctx.createOscillator()
  tine.type = 'triangle'
  tine.frequency.setValueAtTime(freq * 2, t)
  const tineGain = ctx.createGain()
  tineGain.gain.setValueAtTime(vel * 0.22, t)
  tineGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.24, dur * 0.7))

  body.connect(out)
  tine.connect(tineGain)
  tineGain.connect(out)
  out.connect(dest)

  body.start(t)
  tine.start(t)
  body.stop(t + dur + 0.19)
  tine.stop(t + dur + 0.19)
}

function scheduleRhodesChord(
  ctx: AudioContext,
  dest: AudioNode,
  notes: readonly number[],
  t: number,
  dur: number,
  vel: number,
): void {
  const per = vel / Math.sqrt(Math.max(1, notes.length))
  notes.forEach((m, i) => {
    scheduleRhodesNote(ctx, dest, m, t + i * 0.014, dur, per)
  })
}

function scheduleCelestaNote(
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
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.22)

  const osc1 = ctx.createOscillator()
  osc1.type = 'sine'
  osc1.frequency.setValueAtTime(freq, t)

  const osc2 = ctx.createOscillator()
  osc2.type = 'sine'
  osc2.frequency.setValueAtTime(freq * 3, t)
  const g2 = ctx.createGain()
  g2.gain.setValueAtTime(vel * 0.16, t)
  g2.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.14, dur * 0.5))

  osc1.connect(out)
  osc2.connect(g2)
  g2.connect(out)
  out.connect(dest)

  osc1.start(t)
  osc2.start(t)
  osc1.stop(t + dur + 0.25)
  osc2.stop(t + dur + 0.25)
}

function scheduleSpyBass(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(freq, t)

  const sub = ctx.createOscillator()
  sub.type = 'sine'
  sub.frequency.setValueAtTime(freq, t)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(440, t)
  filter.frequency.exponentialRampToValueAtTime(160, t + Math.min(dur, 0.35))

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.01)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08)

  osc.connect(filter)
  sub.connect(filter)
  filter.connect(env)
  env.connect(dest)

  osc.start(t)
  sub.start(t)
  osc.stop(t + dur + 0.11)
  sub.stop(t + dur + 0.11)
}

function scheduleSpyPluck(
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
  filter.frequency.setValueAtTime(Math.min(2400, freq * 5), t)
  filter.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.4), t + Math.min(0.18, dur))
  filter.Q.setValueAtTime(2.2, t)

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

function scheduleBrushHat(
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
  filter.frequency.setValueAtTime(open ? 5200 : 6400, t)
  filter.Q.setValueAtTime(1.4, t)

  const env = ctx.createGain()
  const dur = open ? 0.13 : 0.048
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.004)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

  src.connect(filter)
  filter.connect(env)
  env.connect(dest)
  src.start(t, Math.random() * 0.4, dur + 0.02)
}

function scheduleSoftRim(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(840, t)
  osc.frequency.exponentialRampToValueAtTime(340, t + 0.028)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.002)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.04)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.048)
}

function scheduleSubPulse(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(98, t)
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.11)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.15)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.17)
}

// ---------------------------------------------------------------------------
// Handcrafted Spy-Constellation Tracks (10 tracks across 4 moods)
// ---------------------------------------------------------------------------

type TrackDef = {
  id: string
  title: string
  bpm: number
  stepsPerBeat: number // 2 = 8th notes, 4 = 16th notes
  lengthSteps: number
  swing?: number
  schedule: (ctx: AudioContext, noise: AudioBuffer, dest: AudioNode, step: number, t: number, stepSec: number) => void
}

const TRACKS: Record<Exclude<CodenamesMusicMood, 'off'>, readonly TrackDef[]> = {
  lobby: [
    {
      id: 'lobby_observatory',
      title: 'Observatório Meia-Noite',
      bpm: 78,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Dm9 -> Bbmaj7 -> Gm9 -> A7b13
        const chords: Record<number, number[]> = {
          0: [50, 57, 60, 64, 65],
          8: [46, 53, 57, 60, 62],
          16: [43, 50, 53, 57, 58],
          24: [45, 52, 55, 58, 61],
        }
        const bass: Record<number, number> = {
          0: 38, 6: 41, 8: 34, 14: 36, 16: 31, 22: 34, 24: 33, 30: 37,
        }
        const stars: Record<number, number> = {
          2: 76, 5: 72, 7: 69, 10: 74, 13: 72, 18: 77, 21: 74, 23: 70, 26: 73, 29: 76, 31: 72,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 7.2, 0.24)
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 2.4, 0.28)
        if (stars[step] !== undefined) scheduleCelestaNote(ctx, dest, stars[step], t, stepSec * 2.2, 0.11)
        if (step % 4 === 2) scheduleBrushHat(ctx, noise, dest, t, 0.045, step % 8 === 6)
        if (step % 8 === 0) scheduleSubPulse(ctx, dest, t, 0.14)
      },
    },
    {
      id: 'lobby_star_chart',
      title: 'Carta Estelar',
      bpm: 84,
      stepsPerBeat: 2,
      lengthSteps: 32,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Am9 -> Fmaj7 -> Dm9 -> E7#9
        const chords: Record<number, number[]> = {
          0: [57, 60, 64, 67, 71],
          6: [57, 60, 64, 67],
          8: [53, 57, 60, 64],
          14: [53, 57, 60, 64],
          16: [50, 53, 57, 60, 64],
          22: [50, 53, 57, 60],
          24: [52, 56, 59, 62, 67],
        }
        const bass: Record<number, number> = {
          0: 45, 3: 40, 6: 45, 8: 41, 11: 36, 14: 41, 16: 38, 19: 45, 22: 38, 24: 40, 27: 47, 30: 44,
        }
        const melody: Record<number, number> = {
          1: 76, 4: 72, 9: 74, 12: 72, 17: 76, 20: 77, 25: 74, 28: 71, 31: 76,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 4.5, 0.22)
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 2.2, 0.27)
        if (melody[step] !== undefined) scheduleCelestaNote(ctx, dest, melody[step], t, stepSec * 1.9, 0.1)
        if (step % 2 === 0) scheduleBrushHat(ctx, noise, dest, t, step % 4 === 2 ? 0.05 : 0.028)
        if (step % 8 === 3 || step % 8 === 6) scheduleSoftRim(ctx, dest, t, 0.08)
      },
    },
  ],

  hint: [
    {
      id: 'hint_cipher',
      title: 'Código Cifrado',
      bpm: 96,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.04,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Cm9 -> Abmaj7 -> Fm9 -> G7b9
        const bass: Record<number, number> = {
          0: 36, 4: 43, 6: 39, 8: 32, 12: 39, 14: 35, 16: 29, 20: 36, 22: 32, 24: 31, 28: 38, 30: 35,
        }
        const chords: Record<number, number[]> = {
          0: [48, 55, 58, 62, 63],
          8: [44, 51, 55, 58, 60],
          16: [41, 48, 51, 55, 56],
          24: [43, 50, 53, 56, 59],
        }
        const motif: Record<number, number> = {
          0: 72, 2: 75, 4: 74, 7: 70, 10: 72, 12: 79, 15: 75,
          16: 72, 18: 77, 20: 75, 22: 72, 24: 71, 26: 74, 29: 77, 31: 74,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 6.4, 0.19)
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 2.1, 0.29)
        if (motif[step] !== undefined) scheduleSpyPluck(ctx, dest, motif[step], t, stepSec * 1.4, 0.11)
        if (step % 4 === 2) scheduleSoftRim(ctx, dest, t, 0.085)
        if (step % 2 === 1) scheduleBrushHat(ctx, noise, dest, t, 0.036)
        if (step % 8 === 0) scheduleSubPulse(ctx, dest, t, 0.16)
      },
    },
    {
      id: 'hint_invisible_ink',
      title: 'Tinta Invisível',
      bpm: 90,
      stepsPerBeat: 2,
      lengthSteps: 32,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // F#m9 -> Dmaj7 -> Bm9 -> C#7
        const chords: Record<number, number[]> = {
          0: [54, 57, 61, 64, 68],
          8: [50, 54, 57, 61, 64],
          16: [47, 50, 54, 57, 61],
          24: [49, 53, 56, 59, 62],
        }
        const bass: Record<number, number> = {
          0: 42, 4: 45, 8: 38, 12: 42, 16: 35, 20: 42, 24: 37, 28: 41, 30: 44,
        }
        const celesta: Record<number, number> = {
          1: 73, 3: 76, 6: 80, 9: 78, 11: 73, 14: 76,
          17: 74, 19: 78, 22: 81, 25: 80, 27: 77, 30: 73,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 7.0, 0.21)
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 2.4, 0.27)
        if (celesta[step] !== undefined) scheduleCelestaNote(ctx, dest, celesta[step], t, stepSec * 2.0, 0.12)
        if (step % 4 === 0) scheduleSubPulse(ctx, dest, t, 0.13)
        if (step % 4 === 2) scheduleBrushHat(ctx, noise, dest, t, 0.04)
      },
    },
    {
      id: 'hint_star_map',
      title: 'Mapa das Estrelas',
      bpm: 94,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Em9 -> Cmaj7 -> Am9 -> B7b9
        const bass: Record<number, number> = {
          0: 40, 2: 43, 4: 47, 6: 43, 8: 36, 10: 40, 12: 43, 14: 40,
          16: 33, 18: 36, 20: 40, 22: 43, 24: 35, 26: 39, 28: 42, 30: 39,
        }
        const chords: Record<number, number[]> = {
          2: [52, 55, 59, 62, 66],
          10: [48, 52, 55, 59, 62],
          18: [45, 48, 52, 55, 59],
          26: [47, 51, 54, 57, 60],
        }
        const pluck: Record<number, number> = {
          0: 71, 3: 74, 5: 76, 8: 72, 11: 76, 14: 74,
          16: 72, 19: 71, 21: 69, 24: 71, 27: 75, 30: 71,
        }
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 1.6, 0.27)
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 5.0, 0.18)
        if (pluck[step] !== undefined) scheduleSpyPluck(ctx, dest, pluck[step], t, stepSec * 1.2, 0.1)
        if (step % 2 === 0) scheduleBrushHat(ctx, noise, dest, t, step % 4 === 2 ? 0.048 : 0.025)
        if (step % 8 === 4) scheduleSoftRim(ctx, dest, t, 0.08)
      },
    },
  ],

  intercept: [
    {
      id: 'intercept_wiretap',
      title: 'Escuta Silenciosa',
      bpm: 108,
      stepsPerBeat: 2,
      lengthSteps: 16,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Tense hushed Gm stealth ostinato
        const ostinato = [43, 43, 46, 43, 50, 43, 49, 46, 43, 43, 46, 43, 48, 46, 45, 42]
        const note = ostinato[step % 16]
        scheduleSpyBass(ctx, dest, note, t, stepSec * 0.85, step % 4 === 0 ? 0.28 : 0.18)
        if (step === 0 || step === 8) scheduleSubPulse(ctx, dest, t, 0.2)
        if (step === 2 || step === 10) scheduleSubPulse(ctx, dest, t, 0.11)
        if (step % 4 === 2) scheduleSoftRim(ctx, dest, t, 0.075)
        if (step % 2 === 1) scheduleBrushHat(ctx, noise, dest, t, 0.035)
        // Subtle sonar ping on bar starts
        if (step === 0) scheduleCelestaNote(ctx, dest, 79, t, stepSec * 2.5, 0.095)
        if (step === 8) scheduleCelestaNote(ctx, dest, 78, t, stepSec * 2.5, 0.085)
      },
    },
    {
      id: 'intercept_shadow_line',
      title: 'Sombra na Linha',
      bpm: 112,
      stepsPerBeat: 2,
      lengthSteps: 16,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Chromatic spy tension in Dm
        const bassLine = [38, 45, 44, 43, 38, 45, 44, 41, 38, 45, 44, 43, 41, 40, 39, 37]
        scheduleSpyBass(ctx, dest, bassLine[step % 16], t, stepSec * 0.85, step % 2 === 0 ? 0.26 : 0.17)
        if (step === 0) scheduleRhodesChord(ctx, dest, [50, 53, 57, 61], t, stepSec * 3.5, 0.16)
        if (step === 8) scheduleRhodesChord(ctx, dest, [50, 53, 56, 61], t, stepSec * 3.5, 0.16)
        if (step === 6 || step === 14) scheduleSpyPluck(ctx, dest, step === 6 ? 74 : 73, t, stepSec * 1.1, 0.1)
        if (step % 4 === 0) scheduleSubPulse(ctx, dest, t, 0.17)
        if (step % 4 === 2) scheduleBrushHat(ctx, noise, dest, t, 0.048, step === 14)
      },
    },
  ],

  guess: [
    {
      id: 'guess_secret_link',
      title: 'Conexão Secreta',
      bpm: 114,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.07,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Upbeat spy-caper groove in Am
        const bass: Record<number, number> = {
          0: 45, 3: 48, 4: 50, 6: 52, 8: 45, 11: 43, 12: 41, 14: 40,
          16: 38, 19: 41, 20: 43, 22: 45, 24: 40, 26: 44, 28: 47, 30: 44,
        }
        const stabs: Record<number, number[]> = {
          2: [57, 60, 64, 67],
          6: [57, 60, 64, 69],
          10: [57, 60, 64, 67],
          18: [50, 53, 57, 60],
          22: [50, 53, 57, 62],
          26: [52, 56, 59, 62],
          30: [52, 56, 59, 64],
        }
        const lead: Record<number, number> = {
          0: 76, 2: 79, 5: 76, 7: 72, 8: 74, 12: 72, 14: 71,
          16: 74, 18: 77, 21: 76, 23: 72, 24: 71, 27: 76, 29: 79, 31: 76,
        }
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 1.5, 0.3)
        if (stabs[step]) scheduleRhodesChord(ctx, dest, stabs[step], t, stepSec * 1.5, 0.2)
        if (lead[step] !== undefined) scheduleSpyPluck(ctx, dest, lead[step], t, stepSec * 1.1, 0.11)
        if (step % 4 === 0) scheduleSubPulse(ctx, dest, t, 0.18)
        if (step % 4 === 2) scheduleSoftRim(ctx, dest, t, 0.1)
        scheduleBrushHat(ctx, noise, dest, t, step % 2 === 1 ? 0.044 : 0.022, step % 8 === 6)
      },
    },
    {
      id: 'guess_ops_table',
      title: 'Mesa de Operações',
      bpm: 118,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Crisp detective caper in Dm
        const bass: Record<number, number> = {
          0: 38, 2: 41, 4: 45, 6: 43, 8: 38, 10: 41, 12: 43, 14: 41,
          16: 34, 18: 38, 20: 41, 22: 38, 24: 33, 26: 37, 28: 40, 30: 37,
        }
        const chords: Record<number, number[]> = {
          0: [50, 53, 57, 62],
          8: [50, 53, 57, 60],
          16: [46, 50, 53, 58],
          24: [45, 49, 52, 57],
        }
        const celesta: Record<number, number> = {
          1: 74, 3: 77, 5: 81, 9: 79, 11: 77, 13: 74,
          17: 74, 19: 77, 21: 82, 25: 81, 27: 79, 29: 76, 31: 73,
        }
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 1.4, 0.28)
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 4.2, 0.19)
        if (celesta[step] !== undefined) scheduleCelestaNote(ctx, dest, celesta[step], t, stepSec * 1.3, 0.115)
        if (step % 4 === 0) scheduleSubPulse(ctx, dest, t, 0.17)
        if (step % 4 === 2) scheduleSoftRim(ctx, dest, t, 0.095)
        if (step % 2 === 1) scheduleBrushHat(ctx, noise, dest, t, 0.04)
      },
    },
    {
      id: 'guess_cross_dossier',
      title: 'Dossiê Cruzado',
      bpm: 116,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Sleek espionage groove in Em
        const bass: Record<number, number> = {
          0: 40, 3: 43, 4: 45, 6: 47, 8: 40, 11: 38, 12: 36, 14: 35,
          16: 33, 19: 36, 20: 38, 22: 40, 24: 35, 27: 39, 28: 42, 30: 39,
        }
        const chords: Record<number, number[]> = {
          2: [52, 55, 59, 64],
          10: [52, 55, 59, 62],
          18: [45, 48, 52, 57],
          26: [47, 51, 54, 59],
        }
        const pluck: Record<number, number> = {
          0: 76, 2: 79, 4: 78, 6: 76, 9: 74, 12: 71, 14: 74,
          16: 72, 18: 76, 20: 74, 22: 72, 24: 71, 26: 75, 28: 78, 30: 75,
        }
        if (bass[step] !== undefined) scheduleSpyBass(ctx, dest, bass[step], t, stepSec * 1.4, 0.29)
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 3.8, 0.19)
        if (pluck[step] !== undefined) scheduleSpyPluck(ctx, dest, pluck[step], t, stepSec * 1.15, 0.105)
        if (step % 4 === 0) scheduleSubPulse(ctx, dest, t, 0.18)
        if (step % 4 === 2) scheduleSoftRim(ctx, dest, t, 0.095)
        scheduleBrushHat(ctx, noise, dest, t, step % 2 === 1 ? 0.042 : 0.02, step === 14 || step === 30)
      },
    },
  ],
}

function pickTrackIndex(mood: Exclude<CodenamesMusicMood, 'off'>): number {
  const pool = TRACKS[mood]
  const base = mood === 'lobby' ? lobbySeed : desiredVariant
  return ((base + manualOffset) % pool.length + pool.length) % pool.length
}

function getTrackInfo(mood: Exclude<CodenamesMusicMood, 'off'>, index: number): CodenamesTrackInfo {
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

function startLoop(mood: Exclude<CodenamesMusicMood, 'off'>, trackIndex: number, nodes: EngineNodes): void {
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

  const targetMood = desiredMood as Exclude<CodenamesMusicMood, 'off'>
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
    unlockCodenamesAudio()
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

export function getCodenamesAudioSettings(): CodenamesAudioSettings {
  return { ...settings }
}

export function subscribeCodenamesAudioSettings(
  listener: (next: CodenamesAudioSettings) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function updateCodenamesAudioSettings(patch: Partial<CodenamesAudioSettings>): void {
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
    unlockCodenamesAudio()
  }
  syncMusic()
  notifySettings()
}

export function getCurrentCodenamesTrack(): CodenamesTrackInfo | null {
  if (desiredMood === 'off') return null
  if (activeLoop && activeLoop.mood === desiredMood) {
    return getTrackInfo(activeLoop.mood, activeLoop.trackIndex)
  }
  return getTrackInfo(desiredMood, pickTrackIndex(desiredMood))
}

export function subscribeCodenamesTrack(
  listener: (track: CodenamesTrackInfo | null) => void,
): () => void {
  trackListeners.add(listener)
  return () => trackListeners.delete(listener)
}

export function setCodenamesMusicMood(mood: CodenamesMusicMood, variant = 0): void {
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

export function nextCodenamesTrack(): void {
  if (desiredMood === 'off') return
  manualOffset += 1
  unlockCodenamesAudio()
  syncMusic()
  notifyTrack()
}

export function unlockCodenamesAudio(): void {
  const nodes = ensureEngine()
  if (!nodes) return
  if (nodes.ctx.state === 'suspended') {
    nodes.ctx.resume().then(() => {
      syncMusic()
      if (!voicesPreloaded && settings.enabled && settings.voice) {
        voicesPreloaded = true
        preloadVoiceovers(nodes.ctx, ALL_VOICE_URLS)
      }
    }).catch(() => {
      // Blocked until user gesture
    })
  } else if (nodes.ctx.state === 'running') {
    syncMusic()
    if (!voicesPreloaded && settings.enabled && settings.voice) {
      voicesPreloaded = true
      preloadVoiceovers(nodes.ctx, ALL_VOICE_URLS)
    }
  }
}

export function stopCodenamesAudio(): void {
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

export function playCodenamesVoice(cue: CodenamesVoiceCue): void {
  if (!settings.enabled || !settings.voice) return
  const nodes = ensureEngine()
  if (!nodes) return
  const url = VOICE_CLIPS[cue]
  const start = () => {
    if (!settings.enabled || !settings.voice || nodes.ctx.state !== 'running') return
    playVoiceover(nodes.ctx, nodes.voiceBusGain, url, {
      onDuck: dur => duckMusicForSfx(nodes, 0.28, Math.max(0.5, dur + 0.14)),
    })
  }
  if (nodes.ctx.state === 'suspended') {
    nodes.ctx.resume().then(start).catch(() => {})
    return
  }
  start()
}

export function playCodenamesSfx(sfx: CodenamesSfx): void {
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
    case 'card_tap': {
      scheduleSoftRim(ctx, sfxInput, t, 0.22)
      scheduleCelestaNote(ctx, sfxInput, 76, t + 0.01, 0.09, 0.08)
      break
    }
    case 'clue_send': {
      duckMusicForSfx(nodes, 0.72, 0.35)
      scheduleCelestaNote(ctx, sfxInput, 69, t, 0.18, 0.16)
      scheduleCelestaNote(ctx, sfxInput, 76, t + 0.065, 0.24, 0.18)
      scheduleCelestaNote(ctx, sfxInput, 81, t + 0.13, 0.36, 0.16)
      break
    }
    case 'clues_reveal': {
      duckMusicForSfx(nodes, 0.58, 0.5)
      scheduleBrushHat(ctx, noiseBuffer, sfxInput, t, 0.09, true)
      scheduleRhodesChord(ctx, sfxInput, [62, 69, 74, 76], t + 0.02, 0.45, 0.28)
      scheduleCelestaNote(ctx, sfxInput, 81, t + 0.09, 0.45, 0.18)
      scheduleCelestaNote(ctx, sfxInput, 86, t + 0.17, 0.55, 0.16)
      break
    }
    case 'intercept_lock': {
      scheduleSoftRim(ctx, sfxInput, t, 0.28)
      scheduleSpyPluck(ctx, sfxInput, 67, t + 0.02, 0.12, 0.18)
      scheduleSpyPluck(ctx, sfxInput, 74, t + 0.085, 0.18, 0.2)
      break
    }
    case 'confirm': {
      duckMusicForSfx(nodes, 0.68, 0.35)
      scheduleRhodesChord(ctx, sfxInput, [60, 64, 67, 72], t, 0.32, 0.28)
      scheduleCelestaNote(ctx, sfxInput, 79, t + 0.06, 0.34, 0.16)
      break
    }
    case 'reveal_good': {
      duckMusicForSfx(nodes, 0.5, 0.7)
      const notes = [62, 66, 69, 74, 78, 81]
      notes.forEach((m, i) => {
        scheduleCelestaNote(ctx, sfxInput, m, t + i * 0.055, 0.48, 0.16)
      })
      scheduleRhodesChord(ctx, sfxInput, [50, 57, 62, 66], t + 0.08, 0.72, 0.3)
      break
    }
    case 'reveal_even': {
      duckMusicForSfx(nodes, 0.65, 0.45)
      scheduleRhodesChord(ctx, sfxInput, [57, 60, 64, 69], t, 0.52, 0.26)
      scheduleCelestaNote(ctx, sfxInput, 76, t + 0.08, 0.42, 0.14)
      break
    }
    case 'victory': {
      duckMusicForSfx(nodes, 0.45, 1.1)
      const arp = [62, 66, 69, 74, 76, 78, 81, 86]
      arp.forEach((m, i) => {
        scheduleCelestaNote(ctx, sfxInput, m, t + i * 0.065, 0.65, 0.18)
      })
      scheduleRhodesChord(ctx, sfxInput, [50, 57, 62, 66, 69], t + 0.2, 1.1, 0.34)
      break
    }
    case 'tick': {
      scheduleSoftRim(ctx, sfxInput, t, 0.16)
      break
    }
  }
}

export function listCodenamesTracks(): CodenamesTrackInfo[] {
  const all: CodenamesTrackInfo[] = []
  for (const mood of ['lobby', 'hint', 'intercept', 'guess'] as const) {
    const pool = TRACKS[mood]
    pool.forEach((track, index) => {
      all.push({ id: track.id, title: track.title, mood, index, total: pool.length })
    })
  }
  return all
}
