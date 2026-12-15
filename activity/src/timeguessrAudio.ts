// Procedural Web Audio API vintage-expedition soundtrack, SFX, and voiceover engine for TimeGuessr.
import { playVoiceover, preloadVoiceovers, stopVoiceover } from './voiceover'
// Zero runtime dependencies, zero external audio assets, strict CSP safe,
// and graceful no-op fallback in headless, Node, or restricted environments.

export type TimeGuessrMusicMood = 'off' | 'lobby' | 'playing'

export type TimeGuessrTrackInfo = {
  id: string
  title: string
  mood: Exclude<TimeGuessrMusicMood, 'off'>
  index: number
  total: number
}

export type TimeGuessrSfx =
  | 'pin_drop'
  | 'confirm'
  | 'reveal_high'
  | 'reveal_mid'
  | 'victory'
  | 'tick'

export type TimeGuessrVoiceCue = 'round' | 'reveal_high' | 'reveal_mid' | 'final'

export type TimeGuessrAudioSettings = {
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

const STORAGE_KEY = 'magna.timeguessr.audio.v1'

const DEFAULT_SETTINGS: TimeGuessrAudioSettings = {
  enabled: true,
  music: true,
  sfx: true,
  voice: true,
  volume: 0.42,
}

// Voice-call friendly gain staging: warm acoustic travelogue music stays softly
// tucked beneath Discord voices while map pins, voiceover, and reveal bells remain crisp.
const MUSIC_BUS_SCALE = 0.21
const SFX_BUS_SCALE = 0.62
const VOICE_BUS_SCALE = 0.88

const VOICE_CLIPS: Record<TimeGuessrVoiceCue, readonly string[]> = {
  round: ['/vo/timeguessr/round_1.mp3', '/vo/timeguessr/round_2.mp3'],
  reveal_high: ['/vo/timeguessr/reveal_high.mp3'],
  reveal_mid: ['/vo/timeguessr/reveal_mid.mp3'],
  final: ['/vo/timeguessr/final_1.mp3'],
}
const ALL_VOICE_URLS = Object.values(VOICE_CLIPS).flat()
const voiceCursor = new Map<TimeGuessrVoiceCue, number>()
let voicesPreloaded = false

const LOOKAHEAD_MS = 25
const SCHEDULE_AHEAD_SEC = 0.14
const CROSSFADE_OUT_SEC = 0.34
const CROSSFADE_IN_SEC = 0.48
const SFX_MIN_GAP_MS = 35

type ActiveMusicLoop = {
  mood: Exclude<TimeGuessrMusicMood, 'off'>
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

const listeners = new Set<(settings: TimeGuessrAudioSettings) => void>()
const trackListeners = new Set<(track: TimeGuessrTrackInfo | null) => void>()
const fadingGains = new Set<GainNode>()
const cleanupTimers = new Set<number>()
const lastSfxAt = new Map<TimeGuessrSfx, number>()

let settings: TimeGuessrAudioSettings = loadSettings()
let engine: EngineNodes | null = null
let desiredMood: TimeGuessrMusicMood = 'off'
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

function loadSettings(): TimeGuessrAudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const obj = parsed as Partial<Record<keyof TimeGuessrAudioSettings, unknown>>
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

function saveSettings(next: TimeGuessrAudioSettings): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function notifySettings(): void {
  const snapshot: TimeGuessrAudioSettings = { ...settings }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function notifyTrack(): void {
  const info = getCurrentTimeGuessrTrack()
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

// Synthesize a warm wooden study room impulse (~0.48s) for acoustic depth without muddiness.
function createStudyRoomImpulse(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const duration = 0.48
  const length = Math.max(1, Math.floor(sampleRate * duration))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  const lpAlpha = 0.24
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

    // Music bus: highpass rumble cut, Discord vocal-pocket dip around 1250Hz, and warm lowpass.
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
    wetGain.gain.setValueAtTime(0.22, ctx.currentTime)

    const convolver = ctx.createConvolver()
    convolver.buffer = createStudyRoomImpulse(ctx)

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

    // SFX bus: crisp direct path + gentle study-room warmth.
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
// Note utilities & Vintage-Cartography Instrument Palette
// ---------------------------------------------------------------------------

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

// Warm vintage Rhodes electric piano (mellow sine body + gentle tine shimmer)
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
  out.gain.linearRampToValueAtTime(vel, t + 0.014)
  out.gain.exponentialRampToValueAtTime(Math.max(0.0001, vel * 0.44), t + Math.min(dur * 0.6, 0.48))
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.18)

  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  const tine = ctx.createOscillator()
  tine.type = 'triangle'
  tine.frequency.setValueAtTime(freq * 2, t)
  const tineGain = ctx.createGain()
  tineGain.gain.setValueAtTime(vel * 0.2, t)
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
    scheduleRhodesNote(ctx, dest, m, t + i * 0.016, dur, per)
  })
}

// Wooden kalimba tine pluck (warm fundamental + brief woody 2.85x metallic ping)
function scheduleKalimbaNote(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(3400, freq * 4.5), t)
  filter.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.6), t + Math.min(0.24, dur))

  const out = ctx.createGain()
  out.gain.setValueAtTime(0.0001, t)
  out.gain.linearRampToValueAtTime(vel, t + 0.004)
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.14)

  const body = ctx.createOscillator()
  body.type = 'sine'
  body.frequency.setValueAtTime(freq, t)

  const overtone = ctx.createOscillator()
  overtone.type = 'triangle'
  overtone.frequency.setValueAtTime(freq * 2.85, t)
  const overGain = ctx.createGain()
  overGain.gain.setValueAtTime(vel * 0.26, t)
  overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055)

  body.connect(filter)
  overtone.connect(overGain)
  overGain.connect(filter)
  filter.connect(out)
  out.connect(dest)

  body.start(t)
  overtone.start(t)
  body.stop(t + dur + 0.17)
  overtone.stop(t + 0.08)
}

// Warm acoustic nylon-string guitar pluck
function scheduleNylonPluck(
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

  const harmonic = ctx.createOscillator()
  harmonic.type = 'sawtooth'
  harmonic.frequency.setValueAtTime(freq, t)
  const harmGain = ctx.createGain()
  harmGain.gain.setValueAtTime(vel * 0.22, t)
  harmGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(0.14, dur * 0.55))

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(2400, freq * 4.2), t)
  filter.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 1.35), t + Math.min(0.28, dur))
  filter.Q.setValueAtTime(1.1, t)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09)

  osc.connect(filter)
  harmonic.connect(harmGain)
  harmGain.connect(filter)
  filter.connect(env)
  env.connect(dest)

  osc.start(t)
  harmonic.start(t)
  osc.stop(t + dur + 0.12)
  harmonic.stop(t + Math.min(0.18, dur + 0.05))
}

// Soft upright acoustic bass
function scheduleUprightBass(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  t: number,
  dur: number,
  vel: number,
): void {
  const freq = midiToHz(midi)
  const wood = ctx.createOscillator()
  wood.type = 'triangle'
  wood.frequency.setValueAtTime(freq, t)

  const sub = ctx.createOscillator()
  sub.type = 'sine'
  sub.frequency.setValueAtTime(freq, t)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(420, t)
  filter.frequency.exponentialRampToValueAtTime(145, t + Math.min(dur, 0.36))

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.012)
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.09)

  wood.connect(filter)
  sub.connect(filter)
  filter.connect(env)
  env.connect(dest)

  wood.start(t)
  sub.start(t)
  wood.stop(t + dur + 0.12)
  sub.stop(t + dur + 0.12)
}

// Airy harmonic brass/glass bell for expedition highlights
function scheduleHarmonicBell(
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
  osc1.stop(t + dur + 0.27)
  osc2.stop(t + dur + 0.27)
}

// Subtle brushed compass percussion
function scheduleCompassBrush(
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
  filter.frequency.setValueAtTime(open ? 4800 : 6100, t)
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

// Tactile wooden compass tick / escapement rim
function scheduleCompassTick(ctx: AudioContext, dest: AudioNode, t: number, vel: number, pitch = 920): void {
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(pitch, t)
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.42, t + 0.026)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.002)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.036)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.044)
}

// Soft low travel-drum pulse
function scheduleSoftPulse(ctx: AudioContext, dest: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(92, t)
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.11)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(vel, t + 0.007)
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.15)

  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + 0.17)
}

// ---------------------------------------------------------------------------
// Handcrafted Vintage-Expedition Tracks (5 tracks across 2 moods)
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

const TRACKS: Record<Exclude<TimeGuessrMusicMood, 'off'>, readonly TrackDef[]> = {
  lobby: [
    {
      id: 'lobby_pocket_atlas',
      title: 'Atlas de Bolso',
      bpm: 82,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Warm acoustic travelogue in F: Fmaj9 -> Dm9 -> Bbmaj7 -> C9sus4
        const chords: Record<number, number[]> = {
          0: [53, 57, 60, 64, 67],
          8: [50, 53, 57, 60, 64],
          16: [46, 50, 53, 57, 60],
          24: [48, 53, 55, 58, 62],
        }
        const bass: Record<number, number> = {
          0: 41, 6: 45, 8: 38, 14: 41, 16: 34, 22: 38, 24: 36, 30: 40,
        }
        const kalimba: Record<number, number> = {
          1: 72, 4: 76, 7: 74, 10: 72, 13: 69, 17: 74, 20: 72, 23: 69, 26: 74, 29: 76, 31: 72,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 7.2, 0.23)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.5, 0.28)
        if (kalimba[step] !== undefined) scheduleKalimbaNote(ctx, dest, kalimba[step], t, stepSec * 1.9, 0.13)
        if (step % 4 === 2) scheduleCompassBrush(ctx, noise, dest, t, 0.04, step % 8 === 6)
        if (step % 8 === 0) scheduleSoftPulse(ctx, dest, t, 0.13)
        if (step === 12 || step === 28) scheduleHarmonicBell(ctx, dest, step === 12 ? 81 : 79, t, stepSec * 2.4, 0.07)
      },
    },
    {
      id: 'lobby_golden_compass',
      title: 'Bússola Dourada',
      bpm: 88,
      stepsPerBeat: 2,
      lengthSteps: 32,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Gentle vintage bossa travelogue in G: Gmaj9 -> Em9 -> Am9 -> D13
        const chords: Record<number, number[]> = {
          0: [55, 59, 62, 66, 69],
          6: [55, 59, 62, 66],
          8: [52, 55, 59, 62, 66],
          14: [52, 55, 59, 62],
          16: [57, 60, 64, 67, 71],
          22: [57, 60, 64, 67],
          24: [50, 54, 57, 60, 64],
          30: [50, 54, 57, 62],
        }
        const bass: Record<number, number> = {
          0: 43, 3: 38, 6: 43, 8: 40, 11: 47, 14: 40, 16: 45, 19: 40, 22: 45, 24: 38, 27: 45, 30: 42,
        }
        const nylon: Record<number, number> = {
          2: 74, 5: 71, 9: 76, 12: 74, 17: 72, 20: 76, 25: 74, 28: 71, 31: 74,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 4.4, 0.2)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.2, 0.27)
        if (nylon[step] !== undefined) scheduleNylonPluck(ctx, dest, nylon[step], t, stepSec * 1.8, 0.14)
        if (step % 2 === 0) scheduleCompassBrush(ctx, noise, dest, t, step % 4 === 2 ? 0.044 : 0.024)
        if (step % 8 === 3 || step % 8 === 6) scheduleCompassTick(ctx, dest, t, 0.07, 860)
      },
    },
  ],

  playing: [
    {
      id: 'playing_expedition_1920',
      title: 'Expedição 1920',
      bpm: 98,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.05,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Thoughtful vintage-explorer groove in Dm: Dm9 -> Gm9 -> Bbmaj7 -> A7sus4
        const bass: Record<number, number> = {
          0: 38, 4: 45, 6: 41, 8: 43, 12: 38, 14: 41,
          16: 34, 20: 41, 22: 38, 24: 33, 28: 40, 30: 37,
        }
        const chords: Record<number, number[]> = {
          0: [50, 53, 57, 60, 64],
          8: [55, 58, 62, 65, 69],
          16: [46, 50, 53, 57, 60],
          24: [45, 50, 52, 55, 61],
        }
        const nylon: Record<number, number> = {
          0: 69, 2: 72, 5: 74, 7: 72, 9: 70, 12: 74, 15: 70,
          16: 69, 18: 74, 21: 72, 23: 69, 25: 70, 28: 73, 30: 69,
        }
        const kalimba: Record<number, number> = {
          3: 77, 11: 79, 19: 77, 27: 76,
        }
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 5.8, 0.18)
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 2.0, 0.28)
        if (nylon[step] !== undefined) scheduleNylonPluck(ctx, dest, nylon[step], t, stepSec * 1.4, 0.13)
        if (kalimba[step] !== undefined) scheduleKalimbaNote(ctx, dest, kalimba[step], t, stepSec * 1.5, 0.11)
        if (step % 4 === 0) scheduleSoftPulse(ctx, dest, t, 0.15)
        if (step % 4 === 2) scheduleCompassTick(ctx, dest, t, 0.08, step % 8 === 6 ? 980 : 860)
        if (step % 2 === 1) scheduleCompassBrush(ctx, noise, dest, t, 0.034)
      },
    },
    {
      id: 'playing_meridian_route',
      title: 'Rota do Meridiano',
      bpm: 104,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.04,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Curious cartographic investigation in Em: Em9 -> Cmaj7 -> Am9 -> B7sus4
        const bass: Record<number, number> = {
          0: 40, 2: 43, 4: 47, 6: 43, 8: 36, 10: 40, 12: 43, 14: 40,
          16: 45, 18: 48, 20: 52, 22: 48, 24: 35, 26: 42, 28: 47, 30: 42,
        }
        const chords: Record<number, number[]> = {
          2: [52, 55, 59, 62, 66],
          10: [48, 52, 55, 59, 62],
          18: [57, 60, 64, 67, 71],
          26: [47, 52, 54, 57, 63],
        }
        const kalimba: Record<number, number> = {
          0: 76, 3: 74, 5: 71, 8: 72, 11: 76, 14: 74,
          16: 76, 19: 79, 21: 76, 24: 75, 27: 78, 30: 75,
        }
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 1.5, 0.27)
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 4.8, 0.18)
        if (kalimba[step] !== undefined) scheduleKalimbaNote(ctx, dest, kalimba[step], t, stepSec * 1.35, 0.13)
        if (step === 0 || step === 16) scheduleHarmonicBell(ctx, dest, step === 0 ? 83 : 81, t, stepSec * 2.5, 0.08)
        if (step % 4 === 0) scheduleSoftPulse(ctx, dest, t, 0.15)
        if (step % 4 === 2) scheduleCompassTick(ctx, dest, t, 0.075, 940)
        scheduleCompassBrush(ctx, noise, dest, t, step % 2 === 1 ? 0.036 : 0.018, step === 14 || step === 30)
      },
    },
    {
      id: 'playing_darkroom',
      title: 'Câmera Escura',
      bpm: 108,
      stepsPerBeat: 2,
      lengthSteps: 32,
      swing: 0.06,
      schedule(ctx, noise, dest, step, t, stepSec) {
        // Evocative photo-archive detective pulse in Am: Am9 -> Fmaj7 -> Dm9 -> E7b13
        const bass: Record<number, number> = {
          0: 45, 3: 48, 4: 50, 6: 48, 8: 41, 11: 45, 12: 48, 14: 45,
          16: 38, 19: 41, 20: 45, 22: 41, 24: 40, 27: 44, 28: 47, 30: 44,
        }
        const chords: Record<number, number[]> = {
          0: [57, 60, 64, 67, 71],
          8: [53, 57, 60, 64, 67],
          16: [50, 53, 57, 60, 64],
          24: [52, 56, 59, 62, 65],
        }
        const nylon: Record<number, number> = {
          1: 76, 4: 72, 6: 74, 9: 76, 12: 79, 14: 76,
          17: 74, 20: 77, 22: 76, 25: 74, 28: 76, 30: 71,
        }
        if (bass[step] !== undefined) scheduleUprightBass(ctx, dest, bass[step], t, stepSec * 1.45, 0.28)
        if (chords[step]) scheduleRhodesChord(ctx, dest, chords[step], t, stepSec * 4.5, 0.18)
        if (nylon[step] !== undefined) scheduleNylonPluck(ctx, dest, nylon[step], t, stepSec * 1.3, 0.13)
        if (step % 4 === 0) scheduleSoftPulse(ctx, dest, t, 0.16)
        if (step % 4 === 2) scheduleCompassTick(ctx, dest, t, 0.085, 900)
        if (step % 2 === 1) scheduleCompassBrush(ctx, noise, dest, t, 0.036, step % 8 === 7)
      },
    },
  ],
}

function pickTrackIndex(mood: Exclude<TimeGuessrMusicMood, 'off'>): number {
  const pool = TRACKS[mood]
  const base = mood === 'lobby' ? lobbySeed : desiredVariant
  return ((base + manualOffset) % pool.length + pool.length) % pool.length
}

function getTrackInfo(mood: Exclude<TimeGuessrMusicMood, 'off'>, index: number): TimeGuessrTrackInfo {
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

function startLoop(mood: Exclude<TimeGuessrMusicMood, 'off'>, trackIndex: number, nodes: EngineNodes): void {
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

  const targetMood = desiredMood as Exclude<TimeGuessrMusicMood, 'off'>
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
    unlockTimeGuessrAudio()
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

export function getTimeGuessrAudioSettings(): TimeGuessrAudioSettings {
  return { ...settings }
}

export function subscribeTimeGuessrAudioSettings(
  listener: (next: TimeGuessrAudioSettings) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function updateTimeGuessrAudioSettings(patch: Partial<TimeGuessrAudioSettings>): void {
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
    unlockTimeGuessrAudio()
  }
  syncMusic()
  notifySettings()
}

export function getCurrentTimeGuessrTrack(): TimeGuessrTrackInfo | null {
  if (desiredMood === 'off') return null
  if (activeLoop && activeLoop.mood === desiredMood) {
    return getTrackInfo(activeLoop.mood, activeLoop.trackIndex)
  }
  return getTrackInfo(desiredMood, pickTrackIndex(desiredMood))
}

export function subscribeTimeGuessrTrack(
  listener: (track: TimeGuessrTrackInfo | null) => void,
): () => void {
  trackListeners.add(listener)
  return () => trackListeners.delete(listener)
}

export function setTimeGuessrMusicMood(mood: TimeGuessrMusicMood, variant = 0): void {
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

export function nextTimeGuessrTrack(): void {
  if (desiredMood === 'off') return
  manualOffset += 1
  unlockTimeGuessrAudio()
  syncMusic()
  notifyTrack()
}

export function unlockTimeGuessrAudio(): void {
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

export function stopTimeGuessrAudio(): void {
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

export function playTimeGuessrVoice(cue: TimeGuessrVoiceCue): void {
  if (!settings.enabled || !settings.voice) return
  const nodes = ensureEngine()
  if (!nodes) return
  const pool = VOICE_CLIPS[cue]
  if (!pool.length) return
  const idx = voiceCursor.get(cue) ?? 0
  voiceCursor.set(cue, (idx + 1) % pool.length)
  const url = pool[idx]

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

export function playTimeGuessrSfx(sfx: TimeGuessrSfx): void {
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
    case 'pin_drop': {
      scheduleCompassTick(ctx, sfxInput, t, 0.24, 780)
      scheduleKalimbaNote(ctx, sfxInput, 74, t + 0.012, 0.14, 0.14)
      break
    }
    case 'confirm': {
      duckMusicForSfx(nodes, 0.68, 0.35)
      scheduleCompassBrush(ctx, noiseBuffer, sfxInput, t, 0.075, false)
      scheduleCompassTick(ctx, sfxInput, t + 0.008, 0.2, 1080)
      scheduleRhodesChord(ctx, sfxInput, [60, 64, 67, 72], t + 0.02, 0.34, 0.27)
      scheduleHarmonicBell(ctx, sfxInput, 79, t + 0.07, 0.36, 0.15)
      break
    }
    case 'reveal_high': {
      duckMusicForSfx(nodes, 0.48, 0.75)
      const notes = [65, 69, 72, 76, 81, 84]
      notes.forEach((m, i) => {
        scheduleHarmonicBell(ctx, sfxInput, m, t + i * 0.055, 0.5, 0.16)
      })
      scheduleKalimbaNote(ctx, sfxInput, 77, t + 0.14, 0.4, 0.16)
      scheduleRhodesChord(ctx, sfxInput, [53, 57, 60, 64, 69], t + 0.08, 0.78, 0.3)
      break
    }
    case 'reveal_mid': {
      duckMusicForSfx(nodes, 0.64, 0.45)
      scheduleRhodesChord(ctx, sfxInput, [57, 60, 64, 69], t, 0.5, 0.25)
      scheduleKalimbaNote(ctx, sfxInput, 74, t + 0.06, 0.32, 0.14)
      scheduleHarmonicBell(ctx, sfxInput, 76, t + 0.12, 0.4, 0.13)
      break
    }
    case 'victory': {
      duckMusicForSfx(nodes, 0.42, 1.15)
      const arp = [65, 69, 72, 77, 79, 81, 84, 89]
      arp.forEach((m, i) => {
        scheduleHarmonicBell(ctx, sfxInput, m, t + i * 0.062, 0.68, 0.17)
      })
      scheduleKalimbaNote(ctx, sfxInput, 72, t + 0.05, 0.45, 0.15)
      scheduleKalimbaNote(ctx, sfxInput, 77, t + 0.18, 0.55, 0.16)
      scheduleRhodesChord(ctx, sfxInput, [53, 60, 65, 69, 72], t + 0.2, 1.15, 0.34)
      break
    }
    case 'tick': {
      scheduleCompassTick(ctx, sfxInput, t, 0.16, 1020)
      break
    }
  }
}

export function listTimeGuessrTracks(): TimeGuessrTrackInfo[] {
  const all: TimeGuessrTrackInfo[] = []
  for (const mood of ['lobby', 'playing'] as const) {
    const pool = TRACKS[mood]
    pool.forEach((track, index) => {
      all.push({ id: track.id, title: track.title, mood, index, total: pool.length })
    })
  }
  return all
}
