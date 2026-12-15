// Procedural Web Audio API courtroom soundtrack, SFX, and voiceover engine for Tribunal da WG.
import { playVoiceoverSequence, preloadVoiceovers, stopVoiceover } from './voiceover'
import { loadVoiceNames, resolveVoiceNameUrl } from './voiceNames'
// Zero runtime dependencies, zero external audio assets, strict CSP safe,
// and graceful no-op fallback in headless, Node, or restricted environments.

export type CourtMusicMood =
  | 'off'
  | 'lobby'
  | 'prep'
  | 'prosecution'
  | 'defendant'
  | 'defense'
  | 'interrogation'
  | 'twist'
  | 'deliberation'

export type CourtTrackInfo = {
  id: string
  title: string
  mood: Exclude<CourtMusicMood, 'off'>
  index: number
  total: number
}

export type CourtSfx =
  | 'gavel'
  | 'gavel_triple'
  | 'paper'
  | 'twist_sting'
  | 'ready'
  | 'vote'
  | 'verdict_guilty'
  | 'verdict_innocent'
  | 'tick'

export type CourtVoiceCue =
  | 'prep'
  | 'open'
  | 'defendant'
  | 'defense'
  | 'jury'
  | 'twist'
  | 'vote'
  | 'guilty'
  | 'innocent'
  | 'final'

export type AudioSettings = {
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

const STORAGE_KEY = 'magna.tribunal.audio.v1'

const DEFAULT_SETTINGS: AudioSettings = {
  enabled: true,
  music: true,
  sfx: true,
  voice: true,
  volume: 0.45,
}

// Voice-call friendly gain staging: music sits quietly underneath Discord speech,
// while one-shot SFX and voiceover stay crisp and punchy without clipping.
const MUSIC_BUS_SCALE = 0.22
const SFX_BUS_SCALE = 0.65
const VOICE_BUS_SCALE = 0.88

const VOICE_CLIPS: Record<CourtVoiceCue, string> = {
  prep: '/vo/tribunal/prep_1.mp3',
  open: '/vo/tribunal/open_1.mp3',
  defendant: '/vo/tribunal/defendant_1.mp3',
  defense: '/vo/tribunal/defense_1.mp3',
  jury: '/vo/tribunal/jury_1.mp3',
  twist: '/vo/tribunal/twist_1.mp3',
  vote: '/vo/tribunal/vote_1.mp3',
  guilty: '/vo/tribunal/guilty_1.mp3',
  innocent: '/vo/tribunal/innocent_1.mp3',
  final: '/vo/tribunal/final_1.mp3',
}
const ALL_VOICE_URLS = Object.values(VOICE_CLIPS)
let voicesPreloaded = false

// Lookahead step sequencer timing
const LOOKAHEAD_MS = 25
const SCHEDULE_AHEAD_SEC = 0.14
const CROSSFADE_OUT_SEC = 0.36
const CROSSFADE_IN_SEC = 0.48
const SFX_MIN_GAP_MS = 35
const GESTURE_SFX_WINDOW_MS = 250

type ActiveMusicLoop = {
  mood: Exclude<CourtMusicMood, 'off'>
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

const listeners = new Set<(settings: AudioSettings) => void>()
const trackListeners = new Set<(track: CourtTrackInfo | null) => void>()
const fadingGains = new Set<GainNode>()
const cleanupTimers = new Set<number>()
const lastSfxAt = new Map<CourtSfx, number>()

let settings: AudioSettings = loadSettings()
let engine: EngineNodes | null = null
let desiredMood: CourtMusicMood = 'off'
let desiredVariant = 0
let manualOffset = 0
let lobbySeed = Math.floor(Math.random() * 3)
let activeLoop: ActiveMusicLoop | null = null
let unlockListenersAttached = false

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.volume
  if (value < 0) return 0
  if (value > 1) return 1
  return Math.round(value * 1000) / 1000
}

function loadSettings(): AudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
    const obj = parsed as Partial<Record<keyof AudioSettings, unknown>>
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

function saveSettings(next: AudioSettings): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function notifySettings(): void {
  const snapshot: AudioSettings = { ...settings }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      // Never let a subscriber error break audio state
    }
  }
}

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as WindowWithWebkitAudio
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 1.5))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buffer
}

// Synthesize a short warm mahogany courtroom room impulse response (~0.42s)
// using exponentially decaying one-pole low-passed stereo noise.
function createRoomImpulseBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const duration = 0.42
  const length = Math.max(1, Math.floor(sampleRate * duration))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  const lpAlpha = 0.24
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      // Quick initial pre-delay warmth + smooth exponential decay
      const env = i < sampleRate * 0.008 ? i / (sampleRate * 0.008) : Math.pow(1 - t, 2.7)
      const white = Math.random() * 2 - 1
      lp += lpAlpha * (white - lp)
      data[i] = lp * env * 0.6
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
    const musicBusGain = ctx.createGain()
    const musicDuckGain = ctx.createGain()
    const sfxBusGain = ctx.createGain()

    musicDuckGain.gain.setValueAtTime(1, ctx.currentTime)

    // Master dynamics compressor prevents clipping if loud SFX fire over music
    let masterInput: AudioNode = masterGain
    try {
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const compressor = ctx.createDynamicsCompressor()
        compressor.threshold.setValueAtTime(-14, ctx.currentTime)
        compressor.knee.setValueAtTime(16, ctx.currentTime)
        compressor.ratio.setValueAtTime(4, ctx.currentTime)
        compressor.attack.setValueAtTime(0.004, ctx.currentTime)
        compressor.release.setValueAtTime(0.14, ctx.currentTime)
        compressor.connect(masterGain)
        masterInput = compressor
      }
    } catch {
      masterInput = masterGain
    }

    masterGain.connect(ctx.destination)

    // Voice-call friendly music bus conditioning:
    // 1. Warm low-pass filter rolling off harsh frequencies > ~2.35kHz
    // 2. Subtle vocal-presence pocket (-2.5dB around 1.4kHz) so Discord speech cuts through cleanly
    // 3. Gentle low-shelf warmth (+2.2dB below 170Hz)
    let musicInput: AudioNode = musicDuckGain
    try {
      const lowpass = ctx.createBiquadFilter()
      lowpass.type = 'lowpass'
      lowpass.frequency.setValueAtTime(2350, ctx.currentTime)
      lowpass.Q.setValueAtTime(0.7, ctx.currentTime)

      const voiceDip = ctx.createBiquadFilter()
      voiceDip.type = 'peaking'
      voiceDip.frequency.setValueAtTime(1400, ctx.currentTime)
      voiceDip.Q.setValueAtTime(0.85, ctx.currentTime)
      voiceDip.gain.setValueAtTime(-2.5, ctx.currentTime)

      const warmShelf = ctx.createBiquadFilter()
      warmShelf.type = 'lowshelf'
      warmShelf.frequency.setValueAtTime(170, ctx.currentTime)
      warmShelf.gain.setValueAtTime(2.2, ctx.currentTime)

      lowpass.connect(voiceDip)
      voiceDip.connect(warmShelf)
      warmShelf.connect(musicDuckGain)
      musicInput = lowpass
    } catch {
      musicInput = musicDuckGain
    }

    musicDuckGain.connect(musicBusGain)
    musicBusGain.connect(masterInput)

    // SFX bus with optional subtle mahogany courtroom reverb send
    const sfxInput = ctx.createGain()
    sfxInput.gain.setValueAtTime(1, ctx.currentTime)
    sfxInput.connect(sfxBusGain)
    sfxBusGain.connect(masterInput)

    try {
      if (typeof ctx.createConvolver === 'function') {
        const roomBuffer = createRoomImpulseBuffer(ctx)

        const musicReverbSend = ctx.createGain()
        musicReverbSend.gain.setValueAtTime(0.24, ctx.currentTime)
        const musicConvolver = ctx.createConvolver()
        musicConvolver.buffer = roomBuffer
        musicDuckGain.connect(musicReverbSend)
        musicReverbSend.connect(musicConvolver)
        musicConvolver.connect(musicBusGain)

        const sfxReverbSend = ctx.createGain()
        sfxReverbSend.gain.setValueAtTime(0.18, ctx.currentTime)
        const sfxConvolver = ctx.createConvolver()
        sfxConvolver.buffer = roomBuffer
        sfxInput.connect(sfxReverbSend)
        sfxReverbSend.connect(sfxConvolver)
        sfxConvolver.connect(sfxBusGain)
      }
    } catch {
      // Fall back cleanly to dry routing if convolver is unavailable
    }

    const voiceBusGain = ctx.createGain()
    voiceBusGain.connect(masterInput)

    const noiseBuffer = createNoiseBuffer(ctx)

    engine = {
      ctx,
      masterGain,
      musicBusGain,
      musicDuckGain,
      musicInput,
      sfxBusGain,
      sfxInput,
      voiceBusGain,
      noiseBuffer,
    }

    applyBusGains(engine, true)
    return engine
  } catch {
    engine = null
    return null
  }
}

function applyBusGains(eng: EngineNodes, immediate = false): void {
  try {
    const now = eng.ctx.currentTime
    const targetMaster = settings.enabled ? settings.volume : 0
    const targetMusic = settings.enabled && settings.music ? MUSIC_BUS_SCALE : 0
    const targetSfx = settings.enabled && settings.sfx ? SFX_BUS_SCALE : 0
    const targetVoice = settings.enabled && settings.voice ? VOICE_BUS_SCALE : 0

    if (immediate) {
      eng.masterGain.gain.setValueAtTime(targetMaster, now)
      eng.musicBusGain.gain.setValueAtTime(targetMusic, now)
      eng.sfxBusGain.gain.setValueAtTime(targetSfx, now)
      eng.voiceBusGain.gain.setValueAtTime(targetVoice, now)
    } else {
      const tau = 0.03
      eng.masterGain.gain.setTargetAtTime(targetMaster, now, tau)
      eng.musicBusGain.gain.setTargetAtTime(targetMusic, now, tau)
      eng.sfxBusGain.gain.setTargetAtTime(targetSfx, now, tau)
      eng.voiceBusGain.gain.setTargetAtTime(targetVoice, now, tau)
    }
  } catch {
    // Ignore audio param errors in restricted environments
  }
}

function duckMusic(eng: EngineNodes, depth: number, holdSec: number, releaseSec: number): void {
  try {
    const now = eng.ctx.currentTime
    const param = eng.musicDuckGain.gain
    param.cancelScheduledValues(now)
    param.setValueAtTime(Math.max(0.05, param.value), now)
    param.linearRampToValueAtTime(depth, now + 0.03)
    param.setValueAtTime(depth, now + 0.03 + holdSec)
    param.linearRampToValueAtTime(1, now + 0.03 + holdSec + releaseSec)
  } catch {
    // Ignore
  }
}

function handleUserGestureUnlock(): void {
  unlockAudio()
}

function attachUnlockListeners(): void {
  if (unlockListenersAttached || typeof window === 'undefined') return
  unlockListenersAttached = true
  try {
    window.addEventListener('pointerdown', handleUserGestureUnlock, { passive: true })
    window.addEventListener('keydown', handleUserGestureUnlock, { passive: true })
    window.addEventListener('click', handleUserGestureUnlock, { passive: true })
  } catch {
    unlockListenersAttached = false
  }
}

function detachUnlockListeners(): void {
  if (!unlockListenersAttached || typeof window === 'undefined') return
  unlockListenersAttached = false
  try {
    window.removeEventListener('pointerdown', handleUserGestureUnlock)
    window.removeEventListener('keydown', handleUserGestureUnlock)
    window.removeEventListener('click', handleUserGestureUnlock)
  } catch {
    // Ignore
  }
}

function scheduleCleanup(fn: () => void, delayMs: number): void {
  if (typeof window === 'undefined') {
    fn()
    return
  }
  const id = window.setTimeout(() => {
    cleanupTimers.delete(id)
    fn()
  }, delayMs)
  cleanupTimers.add(id)
}

// ============================================================================
// Musical Helpers & Voice Synthesizers
// ============================================================================

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function safeTime(ctx: AudioContext, t: number): number {
  return Math.max(ctx.currentTime + 0.002, t)
}

function routeWithPan(ctx: AudioContext, dest: AudioNode, pan: number): AudioNode {
  if (Math.abs(pan) < 0.01 || typeof ctx.createStereoPanner !== 'function') {
    return dest
  }
  try {
    const panner = ctx.createStereoPanner()
    panner.pan.setValueAtTime(Math.max(-0.8, Math.min(0.8, pan)), ctx.currentTime)
    panner.connect(dest)
    return panner
  } catch {
    return dest
  }
}

function synthUprightBass(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midi: number,
  dur: number,
  vel: number
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const freq = midiToFreq(midi)

  const oscFund = ctx.createOscillator()
  oscFund.type = 'sine'
  oscFund.frequency.setValueAtTime(freq * 1.008, t0)
  oscFund.frequency.exponentialRampToValueAtTime(freq, t0 + 0.025)

  const oscBody = ctx.createOscillator()
  oscBody.type = 'triangle'
  oscBody.frequency.setValueAtTime(freq, t0)

  const bodyMix = ctx.createGain()
  bodyMix.gain.setValueAtTime(0.28, t0)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(1100, freq * 4.4), t0)
  filter.frequency.exponentialRampToValueAtTime(Math.max(130, freq * 1.45), t0 + 0.11)
  filter.Q.setValueAtTime(1.1, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.42)
  const mid = Math.max(0.016, Math.min(0.18, dur * 0.55))
  const end = Math.max(mid + 0.012, dur)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.008)
  amp.gain.exponentialRampToValueAtTime(peak * 0.45, t0 + mid)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + end)

  oscFund.connect(filter)
  oscBody.connect(bodyMix)
  bodyMix.connect(filter)
  filter.connect(amp)
  amp.connect(dest)

  oscFund.start(t0)
  oscBody.start(t0)
  oscFund.stop(t0 + end + 0.03)
  oscBody.stop(t0 + end + 0.03)

  // Tiny wooden finger-pluck transient
  const click = ctx.createBufferSource()
  click.buffer = eng.noiseBuffer
  const clickFilter = ctx.createBiquadFilter()
  clickFilter.type = 'bandpass'
  clickFilter.frequency.setValueAtTime(620, t0)
  clickFilter.Q.setValueAtTime(2.0, t0)
  const clickAmp = ctx.createGain()
  clickAmp.gain.setValueAtTime(0.0001, t0)
  clickAmp.gain.linearRampToValueAtTime(vel * 0.045, t0 + 0.002)
  clickAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.016)
  click.connect(clickFilter)
  clickFilter.connect(clickAmp)
  clickAmp.connect(dest)
  click.start(t0, Math.random() * 0.8, 0.025)
}

function synthRhodesChord(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midis: readonly number[],
  dur: number,
  vel: number,
  pan = 0
): void {
  const { ctx } = eng
  const out = routeWithPan(ctx, dest, pan)
  const perNoteGain = (vel * 0.24) / Math.sqrt(Math.max(1, midis.length))

  for (let i = 0; i < midis.length; i++) {
    const t0 = safeTime(ctx, time + i * 0.011)
    const freq = midiToFreq(midis[i])

    // Warm Rhodes body
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, t0)

    // Subtle warm detuned twin
    const oscWarm = ctx.createOscillator()
    oscWarm.type = 'triangle'
    oscWarm.frequency.setValueAtTime(freq, t0)
    oscWarm.detune.setValueAtTime(3.2, t0)

    const warmMix = ctx.createGain()
    warmMix.gain.setValueAtTime(0.16, t0)

    // Soft electric-piano bell tine harmonic that decays quickly
    const tine = ctx.createOscillator()
    tine.type = 'sine'
    tine.frequency.setValueAtTime(freq * 2, t0)
    const tineAmp = ctx.createGain()
    tineAmp.gain.setValueAtTime(0.0001, t0)
    tineAmp.gain.linearRampToValueAtTime(perNoteGain * 0.28, t0 + 0.005)
    tineAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(0.16, dur * 0.45))

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(perNoteGain, t0 + 0.012)
    amp.gain.exponentialRampToValueAtTime(perNoteGain * 0.55, t0 + Math.min(0.28, dur * 0.5))
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    osc.connect(amp)
    oscWarm.connect(warmMix)
    warmMix.connect(amp)
    tine.connect(tineAmp)
    tineAmp.connect(out)
    amp.connect(out)

    osc.start(t0)
    oscWarm.start(t0)
    tine.start(t0)
    osc.stop(t0 + dur + 0.04)
    oscWarm.stop(t0 + dur + 0.04)
    tine.stop(t0 + Math.min(0.2, dur) + 0.02)
  }
}

function synthCourtPiano(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midis: readonly number[],
  dur: number,
  vel: number,
  pan = 0,
  crisp = 1
): void {
  const { ctx } = eng
  const out = routeWithPan(ctx, dest, pan)
  const perNote = (vel * 0.25) / Math.sqrt(Math.max(1, midis.length))

  for (let i = 0; i < midis.length; i++) {
    const t0 = safeTime(ctx, time + i * 0.005)
    const freq = midiToFreq(midis[i])

    const tri = ctx.createOscillator()
    tri.type = 'triangle'
    tri.frequency.setValueAtTime(freq, t0)

    const saw = ctx.createOscillator()
    saw.type = 'sawtooth'
    saw.frequency.setValueAtTime(freq, t0)
    saw.detune.setValueAtTime(-2.5, t0)

    const sawMix = ctx.createGain()
    sawMix.gain.setValueAtTime(0.22 * crisp, t0)

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    const startCut = Math.min(2400, freq * (3.6 + crisp * 1.4))
    const endCut = Math.min(1400, Math.max(380, freq * 1.7))
    filter.frequency.setValueAtTime(startCut, t0)
    filter.frequency.exponentialRampToValueAtTime(endCut, t0 + Math.min(0.14, dur * 0.65))
    filter.Q.setValueAtTime(0.9, t0)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(perNote, t0 + 0.005)
    amp.gain.exponentialRampToValueAtTime(perNote * 0.38, t0 + Math.min(0.14, dur * 0.5))
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    tri.connect(filter)
    saw.connect(sawMix)
    sawMix.connect(filter)
    filter.connect(amp)
    amp.connect(out)

    tri.start(t0)
    saw.start(t0)
    tri.stop(t0 + dur + 0.03)
    saw.stop(t0 + dur + 0.03)
  }
}

function synthBassPulse(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midi: number,
  dur: number,
  vel: number,
  bite = 1
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const freq = midiToFreq(midi)

  const tri = ctx.createOscillator()
  tri.type = 'triangle'
  tri.frequency.setValueAtTime(freq, t0)

  const saw = ctx.createOscillator()
  saw.type = 'sawtooth'
  saw.frequency.setValueAtTime(freq, t0)
  const sawMix = ctx.createGain()
  sawMix.gain.setValueAtTime(0.32 * bite, t0)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(1300, freq * (4.5 + bite * 1.5)), t0)
  filter.frequency.exponentialRampToValueAtTime(Math.max(150, freq * 1.6), t0 + 0.085)
  filter.Q.setValueAtTime(1.4, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.36)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.005)
  amp.gain.exponentialRampToValueAtTime(peak * 0.5, t0 + dur * 0.55)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  tri.connect(filter)
  saw.connect(sawMix)
  sawMix.connect(filter)
  filter.connect(amp)
  amp.connect(dest)

  tri.start(t0)
  saw.start(t0)
  tri.stop(t0 + dur + 0.025)
  saw.stop(t0 + dur + 0.025)
}

function synthPizzicato(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midi: number,
  dur: number,
  vel: number,
  pan = 0
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const freq = midiToFreq(midi)
  const out = routeWithPan(ctx, dest, pan)

  const tri = ctx.createOscillator()
  tri.type = 'triangle'
  tri.frequency.setValueAtTime(freq * 1.006, t0)
  tri.frequency.exponentialRampToValueAtTime(freq, t0 + 0.018)

  const saw = ctx.createOscillator()
  saw.type = 'sawtooth'
  saw.frequency.setValueAtTime(freq, t0)
  const sawMix = ctx.createGain()
  sawMix.gain.setValueAtTime(0.24, t0)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(2200, freq * 3.8), t0)
  filter.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.35), t0 + 0.07)
  filter.Q.setValueAtTime(2.0, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.25)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.003)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  tri.connect(filter)
  saw.connect(sawMix)
  sawMix.connect(filter)
  filter.connect(amp)
  amp.connect(out)

  tri.start(t0)
  saw.start(t0)
  tri.stop(t0 + dur + 0.025)
  saw.stop(t0 + dur + 0.025)
}

function synthMotifNote(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midi: number,
  dur: number,
  vel: number,
  pan = 0
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const freq = midiToFreq(midi)
  const out = routeWithPan(ctx, dest, pan)

  const tri = ctx.createOscillator()
  tri.type = 'triangle'
  tri.frequency.setValueAtTime(freq, t0)

  const sq = ctx.createOscillator()
  sq.type = 'square'
  sq.frequency.setValueAtTime(freq, t0)
  sq.detune.setValueAtTime(2.0, t0)
  const sqMix = ctx.createGain()
  sqMix.gain.setValueAtTime(0.14, t0)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(2100, freq * 3.2), t0)
  filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.6), t0 + Math.min(0.16, dur))
  filter.Q.setValueAtTime(1.1, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.19)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.008)
  amp.gain.exponentialRampToValueAtTime(peak * 0.55, t0 + dur * 0.55)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  tri.connect(filter)
  sq.connect(sqMix)
  sqMix.connect(filter)
  filter.connect(amp)
  amp.connect(out)

  tri.start(t0)
  sq.start(t0)
  tri.stop(t0 + dur + 0.03)
  sq.stop(t0 + dur + 0.03)
}

function synthWarmPad(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midis: readonly number[],
  dur: number,
  vel: number
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const perNote = (vel * 0.22) / Math.sqrt(Math.max(1, midis.length))
  const attack = Math.min(0.55, dur * 0.3)
  const releaseStart = t0 + Math.max(attack + 0.05, dur * 0.65)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(980, t0)
  filter.Q.setValueAtTime(0.7, t0)
  filter.connect(dest)

  for (let i = 0; i < midis.length; i++) {
    const freq = midiToFreq(midis[i])
    const pan = ((i % 2 === 0 ? -1 : 1) * 0.18)
    const out = routeWithPan(ctx, filter, pan)

    const oscA = ctx.createOscillator()
    oscA.type = 'triangle'
    oscA.frequency.setValueAtTime(freq, t0)
    oscA.detune.setValueAtTime(-4.5, t0)

    const oscB = ctx.createOscillator()
    oscB.type = 'sine'
    oscB.frequency.setValueAtTime(freq, t0)
    oscB.detune.setValueAtTime(4.5, t0)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(perNote, t0 + attack)
    amp.gain.setValueAtTime(perNote * 0.9, releaseStart)
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    oscA.connect(amp)
    oscB.connect(amp)
    amp.connect(out)

    oscA.start(t0)
    oscB.start(t0)
    oscA.stop(t0 + dur + 0.05)
    oscB.stop(t0 + dur + 0.05)
  }
}

function synthBrushHat(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  vel: number,
  open = false
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const dur = open ? 0.11 : 0.042

  const src = ctx.createBufferSource()
  src.buffer = eng.noiseBuffer

  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(open ? 2900 : 3200, t0)
  bp.Q.setValueAtTime(1.4, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.16)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.003)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  src.connect(bp)
  bp.connect(amp)
  amp.connect(dest)

  src.start(t0, Math.random() * 0.9, dur + 0.02)
}

function synthBrushSnare(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  vel: number
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const dur = 0.085

  const src = ctx.createBufferSource()
  src.buffer = eng.noiseBuffer

  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(1450, t0)
  bp.Q.setValueAtTime(1.1, t0)

  const nAmp = ctx.createGain()
  nAmp.gain.setValueAtTime(0.0001, t0)
  nAmp.gain.linearRampToValueAtTime(vel * 0.18, t0 + 0.003)
  nAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  src.connect(bp)
  bp.connect(nAmp)
  nAmp.connect(dest)
  src.start(t0, Math.random() * 0.9, dur + 0.02)

  // Soft woody drum shell tap
  const tone = ctx.createOscillator()
  tone.type = 'triangle'
  tone.frequency.setValueAtTime(205, t0)
  tone.frequency.exponentialRampToValueAtTime(132, t0 + 0.04)

  const tAmp = ctx.createGain()
  tAmp.gain.setValueAtTime(0.0001, t0)
  tAmp.gain.linearRampToValueAtTime(vel * 0.12, t0 + 0.002)
  tAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05)

  tone.connect(tAmp)
  tAmp.connect(dest)
  tone.start(t0)
  tone.stop(t0 + 0.06)
}

function synthSoftKick(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  vel: number,
  startHz = 112,
  endHz = 44
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const dur = 0.15

  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(startHz, t0)
  osc.frequency.exponentialRampToValueAtTime(endHz, t0 + 0.065)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.42)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.005)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  osc.connect(amp)
  amp.connect(dest)
  osc.start(t0)
  osc.stop(t0 + dur + 0.02)
}

function synthClockWood(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  vel: number,
  high: boolean
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const baseHz = high ? 1080 : 860

  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(baseHz * 1.04, t0)
  osc.frequency.exponentialRampToValueAtTime(baseHz * 0.96, t0 + 0.022)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.16)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.002)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.032)

  osc.connect(amp)
  amp.connect(dest)
  osc.start(t0)
  osc.stop(t0 + 0.04)
}

function synthVibraphone(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  midi: number,
  dur: number,
  vel: number,
  pan = 0
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)
  const freq = midiToFreq(midi)
  const out = routeWithPan(ctx, dest, pan)

  const fund = ctx.createOscillator()
  fund.type = 'sine'
  fund.frequency.setValueAtTime(freq, t0)

  // Metallic 4th-harmonic bar shimmer (very soft, fades quickly)
  const over = ctx.createOscillator()
  over.type = 'sine'
  over.frequency.setValueAtTime(freq * 4, t0)
  const overAmp = ctx.createGain()
  overAmp.gain.setValueAtTime(0.0001, t0)
  overAmp.gain.linearRampToValueAtTime(vel * 0.045, t0 + 0.003)
  overAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.min(0.11, dur * 0.35))

  // Gentle motor tremolo LFO
  const lfo = ctx.createOscillator()
  lfo.type = 'sine'
  lfo.frequency.setValueAtTime(5.2, t0)
  const lfoDepth = ctx.createGain()
  lfoDepth.gain.setValueAtTime(vel * 0.035, t0)

  const amp = ctx.createGain()
  const peak = Math.max(0.001, vel * 0.24)
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(peak, t0 + 0.006)
  amp.gain.exponentialRampToValueAtTime(peak * 0.52, t0 + Math.min(0.28, dur * 0.5))
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  lfo.connect(lfoDepth)
  lfoDepth.connect(amp.gain)
  fund.connect(amp)
  amp.connect(out)
  over.connect(overAmp)
  overAmp.connect(out)

  fund.start(t0)
  over.start(t0)
  lfo.start(t0)
  fund.stop(t0 + dur + 0.04)
  over.stop(t0 + Math.min(0.14, dur) + 0.02)
  lfo.stop(t0 + dur + 0.04)
}

function synthRimClick(
  eng: EngineNodes,
  dest: AudioNode,
  time: number,
  vel: number,
  pitch = 1
): void {
  const { ctx } = eng
  const t0 = safeTime(ctx, time)

  const wood = ctx.createOscillator()
  wood.type = 'triangle'
  wood.frequency.setValueAtTime(780 * pitch, t0)
  wood.frequency.exponentialRampToValueAtTime(420 * pitch, t0 + 0.018)

  const wAmp = ctx.createGain()
  wAmp.gain.setValueAtTime(0.0001, t0)
  wAmp.gain.linearRampToValueAtTime(vel * 0.17, t0 + 0.0015)
  wAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028)

  wood.connect(wAmp)
  wAmp.connect(dest)
  wood.start(t0)
  wood.stop(t0 + 0.035)

  const click = ctx.createBufferSource()
  click.buffer = eng.noiseBuffer
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(1950 * pitch, t0)
  bp.Q.setValueAtTime(2.6, t0)
  const cAmp = ctx.createGain()
  cAmp.gain.setValueAtTime(0.0001, t0)
  cAmp.gain.linearRampToValueAtTime(vel * 0.11, t0 + 0.001)
  cAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.014)

  click.connect(bp)
  bp.connect(cAmp)
  cAmp.connect(dest)
  click.start(t0, Math.random() * 0.8, 0.02)
}

// ============================================================================
// 19 Procedural Courtroom Soundtracks (Per-Stage & Per-Round Variations)
// ============================================================================

type TrackScheduler = (
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
) => void

type TrackDef = {
  id: string
  title: string
  bpm: number
  schedule: TrackScheduler
}

// 1. LOBBY (~84 BPM, D Dorian / D minor courtroom lounge jazz)
const LOBBY_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [38, 3.6], // D2
  4: [41, 3.6], // F2
  8: [45, 3.6], // A2
  12: [48, 2.0], // C3
  14: [47, 1.8], // B2 pickup
  16: [43, 3.6], // G2
  20: [47, 3.6], // B2
  24: [50, 3.6], // D3
  28: [41, 3.6], // F2
  32: [38, 3.6], // D2
  36: [45, 3.6], // A2
  40: [46, 3.6], // Bb2
  44: [41, 2.0], // F2
  46: [40, 1.8], // E2 pickup
  48: [40, 3.6], // E2
  52: [43, 3.6], // G2
  56: [45, 3.6], // A2
  60: [49, 2.0], // C#3
  62: [45, 1.8], // A2 turnaround
}

const LOBBY_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[53, 57, 60, 64], 5.5, 0.78], // Dm9
  6: [[53, 57, 60, 64], 4.5, 0.56],
  12: [[53, 57, 60, 62], 3.2, 0.5],
  16: [[53, 57, 59, 64], 5.5, 0.74], // G13
  22: [[53, 57, 59, 64], 5.2, 0.54],
  30: [[53, 57, 59, 62], 2.0, 0.45],
  32: [[53, 57, 60, 64], 6.5, 0.76], // Dm9
  40: [[53, 57, 58, 62], 5.2, 0.72], // Bbmaj7
  46: [[53, 57, 58, 62], 2.0, 0.48],
  48: [[55, 58, 62, 64], 6.5, 0.72], // Em7b5
  56: [[55, 58, 61, 64], 5.2, 0.74], // A7b9
  62: [[55, 58, 61, 64], 2.0, 0.46],
}

const LOBBY_SPARKLE: Readonly<Record<number, number>> = {
  10: 69, // A4
  14: 67, // G4
  18: 64, // E4
  26: 62, // D4
  38: 69, // A4
  44: 65, // F4
  54: 64, // E4
  58: 61, // C#4
  62: 62, // D4
}

function scheduleLobbyStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  // Subtle jazz swing feel on off-beat subdivisions
  const swing = step % 4 === 2 ? stepSec * 0.22 : step % 2 === 1 ? stepSec * 0.1 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = LOBBY_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.85 : 0.72)
  }

  const chord = LOBBY_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, t, chord[0], chord[1] * stepSec, chord[2], -0.14)
  }

  const sparkle = LOBBY_SPARKLE[step]
  if (sparkle !== undefined) {
    synthRhodesChord(eng, dest, t, [sparkle], 2.6 * stepSec, 0.32, 0.22)
  }

  // Ultra-subtle brushed hi-hat swing pattern
  if (inBar === 0 || inBar === 8) {
    synthBrushHat(eng, dest, t, 0.22, false)
  } else if (inBar === 4 || inBar === 12) {
    synthBrushHat(eng, dest, t, 0.28, true)
    synthBrushSnare(eng, dest, t, 0.14)
  } else if (inBar === 6 || inBar === 14) {
    synthBrushHat(eng, dest, t, 0.18, false)
  }
}

// 2. DEBATE (~114 BPM, C minor Ace-Attorney-inspired cross-examination groove)
const DEBATE_BASS: Readonly<Record<number, readonly [number, number]>> = {
  // Bar 1: Cm
  0: [36, 1.8], 3: [36, 0.9], 4: [48, 1.5], 6: [43, 1.6],
  8: [36, 1.8], 10: [39, 1.5], 12: [43, 1.6], 14: [46, 1.4],
  // Bar 2: Abmaj7 -> Fm7
  16: [44, 1.8], 19: [44, 0.9], 20: [51, 1.5], 22: [48, 1.6],
  24: [41, 1.8], 27: [41, 0.9], 28: [48, 1.5], 30: [44, 1.5],
  // Bar 3: Fm7 -> G7
  32: [41, 1.8], 35: [41, 0.9], 36: [44, 1.5], 38: [48, 1.6],
  40: [43, 1.8], 43: [43, 0.9], 44: [50, 1.5], 46: [47, 1.5],
  // Bar 4: Cm -> G7/B
  48: [36, 1.8], 51: [36, 0.9], 52: [43, 1.5], 54: [48, 1.6],
  56: [47, 1.8], 58: [43, 1.5], 60: [41, 1.5], 62: [43, 1.5],
}

const DEBATE_BAR_CHORDS: readonly (readonly [readonly number[], readonly number[]])[] = [
  [[48, 51, 55, 60], [48, 51, 55, 60]], // Bar 1: Cm / Cm
  [[51, 55, 56, 60], [51, 53, 56, 60]], // Bar 2: Abmaj7 / Fm7
  [[53, 56, 60, 63], [50, 53, 55, 59]], // Bar 3: Fm7 / G7
  [[48, 51, 55, 60], [50, 53, 55, 59]], // Bar 4: Cm / G7
]

const DEBATE_MOTIF: Readonly<Record<number, readonly [number, number]>> = {
  0: [67, 2.8], 6: [63, 1.6], 8: [65, 2.6], 12: [67, 2.4],
  16: [68, 2.8], 22: [67, 1.6], 24: [65, 2.6], 28: [63, 2.4],
  32: [65, 2.8], 36: [63, 2.2], 40: [62, 2.8], 44: [67, 2.4],
  48: [63, 2.4], 52: [62, 2.4], 56: [60, 2.6], 60: [59, 2.8],
}

function scheduleDebateStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const bar = Math.floor(step / 16)
  const inBar = step % 16

  const bass = DEBATE_BASS[step]
  if (bass) {
    synthBassPulse(eng, dest, time, bass[0], bass[1] * stepSec, inBar % 4 === 0 ? 0.85 : 0.68, 0.9)
  }

  // Rhythmic courtroom piano/harpsichord stabs
  const chordPair = DEBATE_BAR_CHORDS[bar]
  const chord = inBar < 8 ? chordPair[0] : chordPair[1]
  if (inBar === 0 || inBar === 8) {
    synthCourtPiano(eng, dest, time, chord, 2.4 * stepSec, 0.72, -0.15, 1.05)
  } else if (inBar === 6 || inBar === 12) {
    synthCourtPiano(eng, dest, time, chord, 1.6 * stepSec, 0.56, -0.15, 0.95)
  } else if (inBar === 14) {
    synthCourtPiano(eng, dest, time, chord, 1.2 * stepSec, 0.42, -0.15, 0.85)
  }

  // Understated cross-examination melodic line
  const motif = DEBATE_MOTIF[step]
  if (motif) {
    synthMotifNote(eng, dest, time, motif[0], motif[1] * stepSec, 0.48, 0.18)
  }

  // Tight muted courtroom percussion pulse
  if (inBar === 0 || inBar === 8) {
    synthSoftKick(eng, dest, time, 0.62)
  } else if (inBar === 6 || (inBar === 10 && bar % 2 === 1)) {
    synthSoftKick(eng, dest, time, 0.36)
  }

  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.52)
  }

  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.3 : 0.2, false)
  }
}

// 3. INTERROGATION (~124 BPM, E minor noir investigative tension)
const INTERROGATION_BASS: Readonly<Record<number, readonly [number, number]>> = {
  // Bar 1: Em chromatic noir walk
  0: [40, 3.2], 4: [43, 3.2], 8: [47, 3.2], 12: [46, 1.8], 14: [47, 1.6],
  // Bar 2: Em/B -> Am6 descending tension
  16: [47, 3.2], 20: [45, 3.2], 24: [43, 3.2], 28: [42, 3.2],
  // Bar 3: Cmaj7 -> B7
  32: [36, 3.2], 36: [40, 3.2], 40: [43, 3.2], 44: [42, 1.8], 46: [39, 1.6],
  // Bar 4: Em -> B7
  48: [40, 3.2], 52: [43, 3.2], 56: [45, 3.2], 60: [47, 1.8], 62: [39, 1.6],
}

const INTERROGATION_PIZZ: Readonly<Record<number, readonly [number, number]>> = {
  // Syncopated sneaking pizzicato strings
  0: [64, -0.22], 3: [67, 0.18], 6: [71, -0.18], 10: [70, 0.22], 12: [71, -0.15], 14: [67, 0.2],
  16: [64, -0.22], 19: [69, 0.2], 22: [72, -0.2], 26: [71, 0.22], 28: [69, -0.16], 30: [66, 0.18],
  32: [67, -0.22], 35: [64, 0.2], 38: [67, -0.18], 40: [66, 0.22], 43: [63, -0.2], 46: [66, 0.18],
  48: [64, -0.22], 51: [67, 0.2], 54: [69, -0.18], 56: [71, 0.22], 60: [66, -0.18], 62: [63, 0.2],
}

const INTERROGATION_STABS: Readonly<Record<number, readonly number[]>> = {
  6: [52, 55, 59, 62], // Em7
  14: [52, 55, 59, 62],
  22: [52, 54, 57, 60], // Am6
  38: [52, 55, 59, 60], // Cmaj7
  44: [51, 54, 57, 59], // B7
  54: [52, 55, 59], // Em
  60: [51, 54, 57, 60], // B7b9
}

function scheduleInterrogationStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16

  const bass = INTERROGATION_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, time, bass[0], bass[1] * stepSec, inBar === 0 ? 0.88 : 0.74)
  }

  const pizz = INTERROGATION_PIZZ[step]
  if (pizz) {
    synthPizzicato(eng, dest, time, pizz[0], 1.7 * stepSec, inBar % 4 === 0 ? 0.8 : 0.66, pizz[1])
  }

  const stab = INTERROGATION_STABS[step]
  if (stab) {
    synthRhodesChord(eng, dest, time, stab, 2.1 * stepSec, 0.5, -0.12)
  }

  // Detective brush snare groove
  if (inBar === 0 || inBar === 10) {
    synthSoftKick(eng, dest, time, inBar === 0 ? 0.56 : 0.4)
  } else if (inBar === 6) {
    synthSoftKick(eng, dest, time, 0.34)
  }

  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.58)
  } else if (inBar === 7 || inBar === 15) {
    synthBrushSnare(eng, dest, time, 0.22)
  }

  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.32 : 0.2, inBar === 14)
  }
}

// 4. TWIST (~138 BPM, F minor "Cornered / Reviravolta!" high drama)
// Driving eighth-note octave bass (32 eighth-note entries across 4 bars)
const TWIST_BASS_EIGHTHS: readonly number[] = [
  // Bar 1: Fm
  41, 53, 41, 53, 41, 53, 39, 41,
  // Bar 2: Dbmaj7
  37, 49, 37, 49, 37, 49, 39, 41,
  // Bar 3: Bbm7 -> Eb7
  46, 41, 46, 44, 39, 51, 39, 43,
  // Bar 4: C7sus4 -> C7
  36, 48, 36, 48, 36, 40, 43, 46,
]

// Urgent 16th-note arpeggiated upper motif (64 steps across 4 bars)
const TWIST_ARP: readonly number[] = [
  // Bar 1: Fm
  65, 68, 72, 68, 65, 68, 72, 75, 72, 68, 65, 68, 72, 68, 67, 68,
  // Bar 2: Dbmaj7
  61, 65, 68, 72, 68, 65, 68, 72, 73, 72, 68, 65, 68, 72, 68, 65,
  // Bar 3: Bbm7 -> Eb7
  65, 68, 70, 73, 70, 68, 65, 68, 67, 70, 73, 75, 73, 70, 67, 70,
  // Bar 4: C7sus4 -> C7
  65, 67, 70, 72, 70, 67, 65, 67, 64, 67, 70, 72, 70, 67, 64, 67,
]

const TWIST_HITS: Readonly<Record<number, readonly [readonly number[], number]>> = {
  // Bar 1: Fm
  0: [[53, 56, 60], 2.5],
  6: [[53, 56, 60], 2.0],
  12: [[53, 56, 60], 2.2],
  // Bar 2: Dbmaj7
  16: [[53, 56, 60, 61], 2.5],
  22: [[53, 56, 60, 61], 2.0],
  28: [[53, 56, 60, 61], 2.2],
  // Bar 3: Bbm7 -> Eb7
  32: [[53, 56, 58, 61], 2.4],
  38: [[53, 56, 58, 61], 1.8],
  40: [[55, 58, 61, 63], 2.4],
  46: [[55, 58, 61, 63], 1.8],
  // Bar 4: C7sus4 -> C7
  48: [[53, 55, 58, 60], 2.4],
  54: [[53, 55, 58, 60], 1.8],
  56: [[52, 55, 58, 60], 2.4],
  60: [[52, 55, 58, 60], 1.6],
  62: [[52, 55, 58, 60], 1.6],
}

function scheduleTwistStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16

  // Driving eighth-note bass pulse
  if (step % 2 === 0) {
    const bassMidi = TWIST_BASS_EIGHTHS[step >> 1]
    const accented = inBar === 0 || inBar === 6 || inBar === 8 || inBar === 12
    synthBassPulse(eng, dest, time, bassMidi, 1.75 * stepSec, accented ? 0.9 : 0.72, 1.25)
  }

  // Dramatic minor chord hits
  const hit = TWIST_HITS[step]
  if (hit) {
    synthCourtPiano(eng, dest, time, hit[0], hit[1] * stepSec, 0.84, -0.18, 1.35)
  }

  // Urgent 16th-note arpeggiated upper motif
  const arpMidi = TWIST_ARP[step]
  const arpAccent = inBar % 4 === 0 ? 0.62 : inBar % 2 === 0 ? 0.46 : 0.36
  const arpPan = ((step % 4) - 1.5) * 0.14
  synthPizzicato(eng, dest, time, arpMidi, 1.15 * stepSec, arpAccent, arpPan)

  // Subtle tense sustained pad anchor on bar 1 & bar 3
  if (step === 0) {
    synthWarmPad(eng, dest, time, [53, 56, 60], 16 * stepSec, 0.34)
  } else if (step === 32) {
    synthWarmPad(eng, dest, time, [53, 56, 58], 8 * stepSec, 0.34)
  } else if (step === 48) {
    synthWarmPad(eng, dest, time, [52, 55, 58], 14 * stepSec, 0.38)
  }

  // High-drama courtroom percussion
  if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 10) {
    synthSoftKick(eng, dest, time, inBar === 0 || inBar === 8 ? 0.78 : 0.54, 122, 46)
  }

  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.68)
  } else if (step === 62 || step === 63) {
    synthBrushSnare(eng, dest, time, step === 63 ? 0.65 : 0.42)
  }

  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.36 : 0.24, inBar === 14)
  }
}

// 5. DELIBERATION (~72 BPM, D minor low suspense heartbeat + dark pad + clockwork tick)
const DELIBERATION_PADS: Readonly<Record<number, readonly [readonly number[], number]>> = {
  0: [[50, 53, 57, 64], 31], // Dm(add9) for 2 bars
  32: [[46, 50, 53, 57], 15.5], // Bbmaj7 for 1 bar
  48: [[45, 50, 52, 55], 7.8], // A7sus4
  56: [[45, 49, 52, 55], 7.8], // A7
}

const DELIBERATION_DROPS: Readonly<Record<number, number>> = {
  12: 69, // A4
  28: 65, // F4
  44: 62, // D4
  60: 61, // C#4
}

function scheduleDeliberationStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16

  // Soft heartbeat low-tom / sub-bass pulse ("lub-dub")
  if (inBar === 0) {
    synthSoftKick(eng, dest, time, 0.72, 64, 38)
  } else if (inBar === 3) {
    synthSoftKick(eng, dest, time, 0.48, 76, 44)
  } else if (inBar === 8) {
    synthSoftKick(eng, dest, time, 0.6, 62, 38)
  } else if (inBar === 11) {
    synthSoftKick(eng, dest, time, 0.38, 72, 43)
  }

  // Sparse atmospheric minor pad chords
  const pad = DELIBERATION_PADS[step]
  if (pad) {
    synthWarmPad(eng, dest, time, pad[0], pad[1] * stepSec, 0.66)
  }

  // Gentle clockwork tick while the jury decides
  if (inBar % 4 === 0) {
    const high = inBar === 0 || inBar === 8
    synthClockWood(eng, dest, time, high ? 0.56 : 0.4, high)
  }

  // Occasional sparse noir Rhodes chime note
  const drop = DELIBERATION_DROPS[step]
  if (drop !== undefined) {
    synthRhodesChord(eng, dest, time, [drop], 6 * stepSec, 0.34, step % 32 < 16 ? -0.22 : 0.22)
  }
}

// --- LOBBY TRACK 2: Bossa do Fórum (96 BPM, Brazilian courtroom bossa nova in C major7 / A minor7) ---
const BOSSA_LOBBY_BASS: Readonly<Record<number, readonly [number, number]>> = {
  // Bar 1: Cmaj7
  0: [36, 3.2], 6: [43, 1.8], 8: [36, 3.2], 14: [43, 1.8],
  // Bar 2: Am7
  16: [45, 3.2], 22: [40, 1.8], 24: [45, 3.2], 30: [43, 1.8],
  // Bar 3: Dm7
  32: [38, 3.2], 38: [45, 1.8], 40: [38, 3.2], 46: [41, 1.8],
  // Bar 4: G13 -> G7b9
  48: [43, 3.2], 54: [38, 1.8], 56: [43, 3.2], 62: [41, 1.8],
}

const BOSSA_LOBBY_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[52, 55, 59, 62], 3.8, 0.72], // Cmaj9
  6: [[52, 55, 59, 62], 2.2, 0.56],
  12: [[52, 55, 59, 62], 2.8, 0.52],
  16: [[52, 55, 57, 60], 3.8, 0.72], // Am7
  22: [[52, 55, 57, 60], 2.2, 0.54],
  26: [[52, 55, 57, 60], 2.8, 0.5],
  32: [[53, 57, 60, 64], 3.8, 0.74], // Dm9
  38: [[53, 57, 60, 64], 2.2, 0.56],
  44: [[53, 57, 60, 64], 2.8, 0.52],
  48: [[53, 57, 59, 64], 3.8, 0.74], // G13
  54: [[53, 57, 59, 64], 2.2, 0.56],
  58: [[53, 56, 59, 62], 3.2, 0.6], // G7b9
}

const BOSSA_LOBBY_VIBE: Readonly<Record<number, readonly [number, number]>> = {
  4: [67, 2.4], 10: [71, 2.8], 14: [69, 1.8],
  20: [67, 2.6], 26: [64, 3.2],
  36: [69, 2.4], 42: [72, 2.8], 46: [71, 1.8],
  52: [69, 2.4], 58: [67, 2.4], 62: [64, 2.0],
}

function scheduleLobbyBossaStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16
  const bass = BOSSA_LOBBY_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, time, bass[0], bass[1] * stepSec, inBar === 0 || inBar === 8 ? 0.84 : 0.66)
  }
  const chord = BOSSA_LOBBY_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, time, chord[0], chord[1] * stepSec, chord[2], -0.15)
  }
  const vibe = BOSSA_LOBBY_VIBE[step]
  if (vibe) {
    synthVibraphone(eng, dest, time, vibe[0], vibe[1] * stepSec, 0.52, 0.2)
  }
  // Classic 2-bar bossa nova rim clave (0, 6, 12 | 18, 24, 30)
  const in2Bars = step % 32
  if (in2Bars === 0 || in2Bars === 6 || in2Bars === 12 || in2Bars === 18 || in2Bars === 24 || in2Bars === 30) {
    synthRimClick(eng, dest, time, in2Bars === 0 || in2Bars === 18 ? 0.65 : 0.48, 1.04)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.22 : 0.14, false)
  }
  if (inBar === 0 || inBar === 8) {
    synthSoftKick(eng, dest, time, 0.36, 92, 46)
  }
}

// --- LOBBY TRACK 3: Toga & Gravata (94 BPM, G minor cool midnight lounge strut) ---
const STRUT_BASS: Readonly<Record<number, readonly [number, number]>> = {
  // Bar 1: Gm7
  0: [43, 2.2], 3: [43, 1.0], 6: [46, 1.8], 8: [50, 2.4], 12: [48, 1.8], 14: [46, 1.8],
  // Bar 2: Cm7
  16: [36, 2.2], 19: [36, 1.0], 22: [39, 1.8], 24: [43, 2.4], 28: [41, 1.8], 30: [39, 1.8],
  // Bar 3: Ebmaj7 -> D7#9
  32: [39, 2.2], 35: [39, 1.0], 38: [43, 1.8], 40: [38, 2.4], 44: [42, 1.8], 46: [45, 1.8],
  // Bar 4: Gm7 -> D7
  48: [43, 2.2], 51: [46, 1.0], 54: [50, 1.8], 56: [38, 2.4], 60: [45, 1.8], 62: [42, 1.8],
}

const STRUT_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[55, 58, 62, 65], 2.4, 0.72], // Gm7
  6: [[55, 58, 62, 65], 2.0, 0.56],
  12: [[55, 58, 62, 65], 2.0, 0.52],
  16: [[51, 55, 58, 62], 2.4, 0.7], // Cm9
  22: [[51, 55, 58, 62], 2.0, 0.54],
  28: [[51, 55, 58, 60], 2.0, 0.5],
  32: [[51, 55, 58, 62], 2.4, 0.7], // Ebmaj7
  40: [[50, 54, 57, 60], 2.6, 0.74], // D7
  46: [[50, 54, 57, 60], 1.6, 0.52],
  48: [[55, 58, 62, 65], 2.4, 0.72], // Gm7
  56: [[50, 54, 57, 61], 2.8, 0.72], // D7
}

const STRUT_VIBE: Readonly<Record<number, readonly [number, number]>> = {
  2: [70, 2.2], 8: [74, 2.6], 14: [72, 1.8],
  18: [67, 2.2], 24: [70, 2.6], 30: [67, 1.8],
  34: [70, 2.4], 42: [69, 2.6], 46: [66, 1.8],
  50: [67, 2.6], 58: [66, 2.4], 62: [69, 1.8],
}

function scheduleLobbyStrutStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const swing = step % 2 === 1 ? stepSec * 0.14 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = STRUT_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.86 : 0.72)
  }
  const chord = STRUT_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, t, chord[0], chord[1] * stepSec, chord[2], -0.16)
  }
  const vibe = STRUT_VIBE[step]
  if (vibe) {
    synthVibraphone(eng, dest, t, vibe[0], vibe[1] * stepSec, 0.48, 0.22)
  }
  if (inBar === 0 || inBar === 10) {
    synthSoftKick(eng, dest, t, inBar === 0 ? 0.52 : 0.36)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, t, 0.42)
  } else if (inBar === 14) {
    synthRimClick(eng, dest, t, 0.34, 0.92)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, t, inBar % 4 === 2 ? 0.26 : 0.16, inBar === 14)
  }
}

// --- PREP TRACK 1: Dossiê Confidencial (92 BPM, F minor noir case reading) ---
const PREP_DOSSIE_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [41, 3.6], 6: [48, 1.8], 8: [44, 3.4], 14: [43, 1.8],
  16: [37, 3.6], 22: [44, 1.8], 24: [41, 3.4], 30: [39, 1.8],
  32: [46, 3.6], 38: [41, 1.8], 40: [39, 3.4], 46: [43, 1.8],
  48: [36, 3.6], 54: [43, 1.8], 56: [36, 3.4], 62: [40, 1.8],
}

const PREP_DOSSIE_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[53, 56, 60, 63], 6.0, 0.72], // Fm7
  10: [[53, 56, 60, 63], 3.2, 0.5],
  16: [[53, 56, 60, 61], 6.0, 0.7], // Dbmaj7
  26: [[53, 56, 60, 61], 3.2, 0.48],
  32: [[53, 56, 58, 61], 5.5, 0.7], // Bbm7
  40: [[55, 58, 61, 63], 5.5, 0.68], // Eb7
  48: [[52, 55, 58, 60], 6.5, 0.72], // C7
  58: [[52, 55, 58, 61], 3.4, 0.56], // C7b9
}

const PREP_DOSSIE_VIBE: Readonly<Record<number, readonly [number, number]>> = {
  4: [68, 3.2], 12: [67, 2.4],
  20: [65, 3.2], 28: [68, 2.4],
  36: [70, 3.2], 44: [67, 2.6],
  52: [64, 3.2], 60: [67, 2.6],
}

function schedulePrepDossieStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16
  const bass = PREP_DOSSIE_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, time, bass[0], bass[1] * stepSec, inBar === 0 ? 0.82 : 0.66)
  }
  const chord = PREP_DOSSIE_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, time, chord[0], chord[1] * stepSec, chord[2], -0.18)
  }
  const vibe = PREP_DOSSIE_VIBE[step]
  if (vibe) {
    synthVibraphone(eng, dest, time, vibe[0], vibe[1] * stepSec, 0.54, 0.24)
  }
  if (inBar === 0) {
    synthSoftKick(eng, dest, time, 0.42, 86, 42)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.28)
  }
  if (inBar === 6 || inBar === 14) {
    synthRimClick(eng, dest, time, 0.28, 0.9)
  }
  if (inBar % 4 === 2) {
    synthBrushHat(eng, dest, time, 0.2, false)
  }
}

// --- PREP TRACK 2: Bossa nos Autos (100 BPM, D major7 sunny Brazilian courtroom prep) ---
const PREP_BOSSA_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [38, 3.2], 6: [45, 1.8], 8: [38, 3.2], 14: [45, 1.8],
  16: [47, 3.2], 22: [42, 1.8], 24: [47, 3.2], 30: [45, 1.8],
  32: [40, 3.2], 38: [47, 1.8], 40: [40, 3.2], 46: [43, 1.8],
  48: [45, 3.2], 54: [40, 1.8], 56: [45, 3.2], 62: [43, 1.8],
}

const PREP_BOSSA_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[54, 57, 61, 64], 3.8, 0.72], // Dmaj9
  6: [[54, 57, 61, 64], 2.2, 0.56],
  12: [[54, 57, 61, 64], 2.8, 0.5],
  16: [[54, 57, 59, 62], 3.8, 0.72], // Bm7
  22: [[54, 57, 59, 62], 2.2, 0.54],
  26: [[54, 57, 59, 62], 2.8, 0.5],
  32: [[55, 59, 62, 66], 3.8, 0.74], // Em9
  38: [[55, 59, 62, 66], 2.2, 0.56],
  44: [[55, 59, 62, 66], 2.8, 0.52],
  48: [[55, 59, 61, 66], 3.8, 0.74], // A13
  54: [[55, 58, 61, 64], 2.6, 0.58], // A7b9
  60: [[55, 58, 61, 64], 2.4, 0.52],
}

const PREP_BOSSA_VIBE: Readonly<Record<number, readonly [number, number]>> = {
  2: [69, 2.2], 8: [73, 2.8], 14: [71, 1.8],
  18: [69, 2.4], 24: [66, 2.8], 30: [67, 1.8],
  34: [71, 2.4], 40: [74, 2.8], 46: [73, 1.8],
  50: [71, 2.4], 56: [69, 2.6], 62: [66, 1.8],
}

function schedulePrepBossaStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16
  const bass = PREP_BOSSA_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, time, bass[0], bass[1] * stepSec, inBar === 0 || inBar === 8 ? 0.82 : 0.66)
  }
  const chord = PREP_BOSSA_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, time, chord[0], chord[1] * stepSec, chord[2], -0.14)
  }
  const vibe = PREP_BOSSA_VIBE[step]
  if (vibe) {
    synthVibraphone(eng, dest, time, vibe[0], vibe[1] * stepSec, 0.52, 0.22)
  }
  const in2Bars = step % 32
  if (in2Bars === 0 || in2Bars === 6 || in2Bars === 12 || in2Bars === 18 || in2Bars === 24 || in2Bars === 30) {
    synthRimClick(eng, dest, time, in2Bars === 0 || in2Bars === 18 ? 0.64 : 0.46, 1.1)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.24 : 0.14, false)
  }
  if (inBar === 0 || inBar === 8) {
    synthSoftKick(eng, dest, time, 0.36, 94, 48)
  }
}

// --- PREP TRACK 3: Tribunal da Madrugada (96 BPM, A minor cool late-night groove) ---
const PREP_MADRUGADA_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [45, 2.8], 4: [48, 2.2], 8: [52, 2.8], 12: [50, 1.8], 14: [48, 1.8],
  16: [41, 2.8], 20: [45, 2.2], 24: [48, 2.8], 28: [47, 1.8], 30: [45, 1.8],
  32: [38, 2.8], 36: [41, 2.2], 40: [45, 2.8], 44: [43, 1.8], 46: [41, 1.8],
  48: [40, 2.8], 52: [44, 2.2], 56: [47, 2.8], 60: [44, 1.8], 62: [40, 1.8],
}

const PREP_MADRUGADA_CHORDS: Readonly<Record<number, readonly [readonly number[], number, number]>> = {
  0: [[57, 60, 64, 67], 4.2, 0.72], // Am7
  8: [[57, 60, 64, 69], 3.4, 0.56],
  16: [[53, 57, 60, 64], 4.2, 0.72], // Fmaj7
  24: [[53, 57, 60, 64], 3.4, 0.54],
  32: [[53, 57, 60, 62], 4.2, 0.72], // Dm7
  40: [[53, 57, 60, 62], 3.4, 0.54],
  48: [[52, 56, 59, 62], 4.2, 0.74], // E7
  56: [[52, 56, 59, 65], 3.8, 0.58], // E7b9
}

const PREP_MADRUGADA_LEAD: Readonly<Record<number, readonly [number, number]>> = {
  6: [72, 2.2], 10: [71, 2.0], 14: [69, 2.2],
  22: [69, 2.4], 26: [67, 2.0], 30: [64, 2.2],
  38: [69, 2.4], 42: [65, 2.2],
  52: [68, 2.6], 58: [71, 2.6],
}

function schedulePrepMadrugadaStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const swing = step % 2 === 1 ? stepSec * 0.14 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = PREP_MADRUGADA_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.84 : 0.7)
  }
  const chord = PREP_MADRUGADA_CHORDS[step]
  if (chord) {
    synthRhodesChord(eng, dest, t, chord[0], chord[1] * stepSec, chord[2], -0.14)
  }
  const lead = PREP_MADRUGADA_LEAD[step]
  if (lead) {
    synthVibraphone(eng, dest, t, lead[0], lead[1] * stepSec, 0.48, 0.22)
  }
  if (inBar === 0 || inBar === 10) {
    synthSoftKick(eng, dest, t, inBar === 0 ? 0.48 : 0.34)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, t, 0.38)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, t, inBar % 4 === 2 ? 0.24 : 0.16, inBar === 14)
  }
}

// --- PREP TRACK 4: Hora da Merda (104 BPM, E minor cheeky mischievous pizzicato caper) ---
const PREP_CAPER_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [40, 2.2], 4: [47, 2.0], 8: [40, 2.2], 12: [43, 1.8], 14: [46, 1.6],
  16: [45, 2.2], 20: [40, 2.0], 24: [45, 2.2], 28: [43, 1.8], 30: [42, 1.6],
  32: [36, 2.2], 36: [43, 2.0], 40: [35, 2.2], 44: [42, 1.8], 46: [39, 1.6],
  48: [40, 2.2], 52: [43, 2.0], 56: [47, 2.2], 60: [42, 1.8], 62: [39, 1.6],
}

const PREP_CAPER_PIZZ: Readonly<Record<number, readonly [number, number]>> = {
  0: [64, -0.2], 2: [67, 0.16], 4: [71, -0.16], 6: [70, 0.2], 8: [71, -0.2], 12: [67, 0.18],
  16: [69, -0.2], 18: [72, 0.16], 20: [71, -0.16], 22: [69, 0.2], 24: [67, -0.2], 28: [64, 0.18],
  32: [67, -0.2], 34: [64, 0.16], 36: [67, -0.16], 40: [66, 0.2], 42: [63, -0.18], 46: [66, 0.18],
  48: [64, -0.2], 50: [67, 0.16], 54: [71, -0.16], 58: [66, 0.2], 60: [63, -0.18], 62: [64, 0.18],
}

function schedulePrepCaperStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const swing = step % 2 === 1 ? stepSec * 0.12 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = PREP_CAPER_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.84 : 0.7)
  }
  const pizz = PREP_CAPER_PIZZ[step]
  if (pizz) {
    synthPizzicato(eng, dest, t, pizz[0], 1.5 * stepSec, inBar % 4 === 0 ? 0.72 : 0.56, pizz[1])
  }
  if (step === 0 || step === 16 || step === 32 || step === 48) {
    const chords: readonly (readonly number[])[] = [
      [52, 55, 59],
      [52, 57, 60],
      [48, 52, 55],
      [52, 55, 59],
    ]
    synthRhodesChord(eng, dest, t, chords[step >> 4], 4.2 * stepSec, 0.44, -0.14)
  }
  if (inBar === 4 || inBar === 12) {
    synthRimClick(eng, dest, t, 0.46, 0.96)
  } else if (inBar === 14) {
    synthRimClick(eng, dest, t, 0.3, 1.15)
  }
  if (inBar % 4 === 2) {
    synthBrushHat(eng, dest, t, 0.2, false)
  }
}

// --- PROSECUTION TRACK 2: Recibos na Mesa (118 BPM, G minor prosecutorial march) ---
const PROS_RECIBOS_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [43, 1.7], 2: [55, 1.3], 4: [43, 1.7], 6: [53, 1.4], 8: [43, 1.7], 10: [50, 1.4], 12: [46, 1.7], 14: [48, 1.4],
  16: [39, 1.7], 18: [51, 1.3], 20: [39, 1.7], 22: [48, 1.4], 24: [36, 1.7], 26: [48, 1.4], 28: [43, 1.7], 30: [41, 1.4],
  32: [36, 1.7], 34: [48, 1.3], 36: [39, 1.7], 38: [43, 1.4], 40: [38, 1.7], 42: [50, 1.4], 44: [45, 1.7], 46: [42, 1.4],
  48: [43, 1.7], 50: [50, 1.3], 52: [46, 1.7], 54: [43, 1.4], 56: [38, 1.7], 58: [42, 1.4], 60: [45, 1.7], 62: [50, 1.4],
}

const PROS_RECIBOS_CHORDS: readonly (readonly [readonly number[], readonly number[]])[] = [
  [[55, 58, 62], [55, 58, 62]], // Gm / Gm
  [[51, 55, 58, 62], [48, 51, 55, 58]], // Ebmaj7 / Cm7
  [[48, 51, 55, 60], [50, 54, 57, 60]], // Cm / D7
  [[55, 58, 62], [50, 54, 57, 60]], // Gm / D7
]

const PROS_RECIBOS_MOTIF: Readonly<Record<number, readonly [number, number]>> = {
  0: [74, 2.2], 4: [70, 1.8], 8: [72, 2.2], 12: [74, 2.4],
  16: [75, 2.6], 22: [74, 1.6], 24: [72, 2.4], 28: [70, 2.2],
  32: [72, 2.4], 36: [70, 2.0], 40: [69, 2.6], 44: [74, 2.4],
  48: [70, 2.2], 52: [69, 2.2], 56: [66, 2.6], 60: [69, 2.6],
}

function scheduleProsRecibosStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const bar = Math.floor(step / 16)
  const inBar = step % 16
  const bass = PROS_RECIBOS_BASS[step]
  if (bass) {
    synthBassPulse(eng, dest, time, bass[0], bass[1] * stepSec, inBar % 4 === 0 ? 0.86 : 0.68, 1.05)
  }
  const pair = PROS_RECIBOS_CHORDS[bar]
  const chord = inBar < 8 ? pair[0] : pair[1]
  if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 12) {
    synthCourtPiano(eng, dest, time, chord, 1.8 * stepSec, inBar === 0 || inBar === 8 ? 0.72 : 0.54, -0.16, 1.15)
  }
  const motif = PROS_RECIBOS_MOTIF[step]
  if (motif) {
    synthMotifNote(eng, dest, time, motif[0], motif[1] * stepSec, 0.46, 0.18)
  }
  if (inBar === 0 || inBar === 8) {
    synthSoftKick(eng, dest, time, 0.66)
  } else if (inBar === 10) {
    synthSoftKick(eng, dest, time, 0.4)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.56)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.3 : 0.2, false)
  }
}

// --- DEFENDANT TRACK 1: Suando Frio (106 BPM, A minor quirky nervous witness tiptoe) ---
const DEF_SUANDO_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [45, 1.8], 4: [48, 1.6], 6: [47, 1.4], 8: [45, 1.8], 12: [40, 1.8], 14: [44, 1.4],
  16: [45, 1.8], 20: [52, 1.6], 24: [50, 1.8], 28: [48, 1.6], 30: [47, 1.4],
  32: [38, 1.8], 36: [41, 1.6], 40: [45, 1.8], 44: [41, 1.8], 46: [40, 1.4],
  48: [40, 1.8], 52: [44, 1.6], 56: [47, 1.8], 60: [44, 1.6], 62: [40, 1.6],
}

const DEF_SUANDO_PIZZ: Readonly<Record<number, readonly [number, number]>> = {
  0: [69, -0.22], 3: [72, 0.18], 6: [71, -0.18], 8: [69, 0.2], 10: [68, -0.16], 12: [69, 0.18],
  16: [69, -0.22], 19: [72, 0.18], 22: [76, -0.18], 26: [74, 0.2], 28: [72, -0.16], 30: [71, 0.18],
  32: [69, -0.22], 35: [65, 0.18], 38: [69, -0.18], 42: [72, 0.2], 44: [69, -0.16],
  48: [68, -0.22], 51: [71, 0.18], 54: [76, -0.18], 58: [71, 0.2], 60: [68, -0.18], 62: [64, 0.18],
}

const DEF_SUANDO_STABS: Readonly<Record<number, readonly number[]>> = {
  4: [57, 60, 64], // Am
  12: [56, 59, 64], // E
  20: [57, 60, 64], // Am
  28: [57, 60, 64],
  36: [53, 57, 62], // Dm
  44: [53, 57, 62],
  52: [52, 56, 59, 62], // E7
  60: [52, 56, 59, 65], // E7b9
}

function scheduleDefendantSuandoStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const swing = step % 2 === 1 ? stepSec * 0.16 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = DEF_SUANDO_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.86 : 0.72)
  }
  const pizz = DEF_SUANDO_PIZZ[step]
  if (pizz) {
    synthPizzicato(eng, dest, t, pizz[0], 1.5 * stepSec, 0.7, pizz[1])
  }
  const stab = DEF_SUANDO_STABS[step]
  if (stab) {
    synthRhodesChord(eng, dest, t, stab, 1.8 * stepSec, 0.56, -0.14)
  }
  if (inBar === 0 || inBar === 8) {
    synthSoftKick(eng, dest, t, 0.44, 102, 46)
  }
  if (inBar === 4 || inBar === 12) {
    synthRimClick(eng, dest, t, 0.56, inBar === 4 ? 1.05 : 0.92)
  } else if (inBar === 14) {
    synthBrushSnare(eng, dest, t, 0.26)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, t, inBar % 4 === 2 ? 0.26 : 0.16, false)
  }
}

// --- DEFENDANT TRACK 2: Desculpa Esfarrapada (110 BPM, D minor cheeky swinging noir) ---
const DEF_DESCULPA_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [38, 2.0], 4: [41, 1.8], 8: [45, 2.0], 12: [44, 1.6], 14: [45, 1.6],
  16: [43, 2.0], 20: [46, 1.8], 24: [50, 2.0], 28: [46, 1.6], 30: [43, 1.6],
  32: [46, 2.0], 36: [41, 1.8], 40: [45, 2.0], 44: [40, 1.6], 46: [37, 1.6],
  48: [38, 2.0], 52: [45, 1.8], 56: [45, 2.0], 60: [49, 1.6], 62: [45, 1.6],
}

const DEF_DESCULPA_VIBE: Readonly<Record<number, readonly [number, number]>> = {
  0: [62, 2.2], 3: [65, 1.6], 6: [69, 2.2], 10: [68, 1.6], 12: [69, 2.0],
  16: [70, 2.2], 20: [67, 1.8], 24: [65, 2.2], 28: [62, 2.0],
  32: [65, 2.2], 36: [69, 1.8], 40: [67, 2.2], 44: [64, 1.8], 46: [61, 1.6],
  48: [62, 2.4], 54: [69, 1.8], 58: [67, 1.8], 62: [64, 1.8],
}

function scheduleDefendantDesculpaStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const swing = step % 2 === 1 ? stepSec * 0.18 : 0
  const t = time + swing
  const inBar = step % 16

  const bass = DEF_DESCULPA_BASS[step]
  if (bass) {
    synthUprightBass(eng, dest, t, bass[0], bass[1] * stepSec, inBar === 0 ? 0.86 : 0.72)
  }
  const vibe = DEF_DESCULPA_VIBE[step]
  if (vibe) {
    synthVibraphone(eng, dest, t, vibe[0], vibe[1] * stepSec, 0.56, step % 8 < 4 ? -0.18 : 0.18)
  }
  if (inBar === 6 || inBar === 14) {
    const chords: readonly (readonly number[])[] = [
      [53, 57, 60, 62],
      [55, 58, 62, 65],
      [53, 57, 58, 62],
      [55, 58, 61, 64],
    ]
    synthCourtPiano(eng, dest, t, chords[step >> 4], 1.5 * stepSec, 0.48, -0.15, 0.85)
  }
  if (inBar === 0 || inBar === 10) {
    synthSoftKick(eng, dest, t, 0.44)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, t, 0.48)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, t, inBar % 4 === 2 ? 0.28 : 0.18, inBar === 12)
  }
}

// --- DEFENSE TRACK 1: Defendendo o Indefensável (120 BPM, D minor -> F major heroic Objection groove) ---
const ADV_HERO_BASS: Readonly<Record<number, readonly [number, number]>> = {
  // Bar 1: Bbmaj7 -> C
  0: [46, 1.8], 3: [46, 0.9], 4: [53, 1.5], 6: [46, 1.5],
  8: [48, 1.8], 11: [48, 0.9], 12: [55, 1.5], 14: [48, 1.5],
  // Bar 2: Dm7 -> F
  16: [38, 1.8], 19: [38, 0.9], 20: [45, 1.5], 22: [50, 1.5],
  24: [41, 1.8], 27: [41, 0.9], 28: [48, 1.5], 30: [45, 1.5],
  // Bar 3: Gm7 -> C7
  32: [43, 1.8], 35: [43, 0.9], 36: [50, 1.5], 38: [46, 1.5],
  40: [48, 1.8], 43: [48, 0.9], 44: [52, 1.5], 46: [48, 1.5],
  // Bar 4: Dm7 -> A7
  48: [38, 1.8], 51: [38, 0.9], 52: [45, 1.5], 54: [50, 1.5],
  56: [45, 1.8], 58: [43, 1.4], 60: [41, 1.4], 62: [40, 1.4],
}

const ADV_HERO_CHORDS: readonly (readonly [readonly number[], readonly number[]])[] = [
  [[53, 57, 58, 62], [55, 60, 64]], // Bbmaj7 / C
  [[53, 57, 60, 62], [53, 57, 60, 65]], // Dm7 / F
  [[55, 58, 62, 65], [55, 58, 60, 64]], // Gm7 / C7
  [[53, 57, 60, 62], [52, 55, 57, 61]], // Dm7 / A7
]

const ADV_HERO_MOTIF: Readonly<Record<number, readonly [number, number]>> = {
  0: [69, 2.2], 4: [70, 1.8], 6: [72, 1.8], 8: [74, 2.6], 12: [72, 2.2],
  16: [69, 2.4], 20: [65, 1.8], 24: [69, 2.6], 28: [72, 2.4],
  32: [74, 2.4], 36: [72, 1.8], 40: [70, 2.4], 44: [69, 2.4],
  48: [65, 2.4], 52: [67, 1.8], 56: [69, 2.8], 60: [67, 2.2],
}

function scheduleDefenseHeroStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const bar = Math.floor(step / 16)
  const inBar = step % 16

  const bass = ADV_HERO_BASS[step]
  if (bass) {
    synthBassPulse(eng, dest, time, bass[0], bass[1] * stepSec, inBar % 4 === 0 ? 0.84 : 0.68, 0.92)
  }
  const pair = ADV_HERO_CHORDS[bar]
  const chord = inBar < 8 ? pair[0] : pair[1]
  if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 14) {
    synthCourtPiano(eng, dest, time, chord, 2.0 * stepSec, inBar === 0 || inBar === 8 ? 0.7 : 0.52, -0.15, 1.0)
  }
  const motif = ADV_HERO_MOTIF[step]
  if (motif) {
    synthMotifNote(eng, dest, time, motif[0], motif[1] * stepSec, 0.56, 0.2)
  }
  if (inBar === 0 || inBar === 6 || inBar === 8) {
    synthSoftKick(eng, dest, time, inBar === 6 ? 0.42 : 0.64)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.54)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.3 : 0.18, inBar === 14)
  }
}

// --- DEFENSE TRACK 2: Tese Absurda (122 BPM, A minor -> C major bold theatrical spin-doctor fanfare) ---
const ADV_TESE_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [41, 1.8], 3: [41, 0.9], 4: [48, 1.5], 6: [41, 1.5],
  8: [43, 1.8], 11: [43, 0.9], 12: [50, 1.5], 14: [43, 1.5],
  16: [45, 1.8], 19: [45, 0.9], 20: [52, 1.5], 22: [48, 1.5],
  24: [36, 1.8], 27: [36, 0.9], 28: [43, 1.5], 30: [40, 1.5],
  32: [38, 1.8], 35: [38, 0.9], 36: [45, 1.5], 38: [41, 1.5],
  40: [43, 1.8], 43: [43, 0.9], 44: [47, 1.5], 46: [43, 1.5],
  48: [48, 1.8], 51: [48, 0.9], 52: [43, 1.5], 54: [45, 1.5],
  56: [40, 1.8], 58: [44, 1.4], 60: [47, 1.4], 62: [44, 1.4],
}

const ADV_TESE_CHORDS: readonly (readonly [readonly number[], readonly number[]])[] = [
  [[53, 57, 60, 64], [55, 59, 62, 67]], // Fmaj7 / G
  [[52, 57, 60, 64], [52, 55, 60, 64]], // Am / C
  [[53, 57, 60, 62], [55, 59, 62, 65]], // Dm7 / G7
  [[52, 55, 60, 64], [52, 56, 59, 64]], // C / E
]

const ADV_TESE_MOTIF: Readonly<Record<number, readonly [number, number]>> = {
  0: [72, 2.2], 4: [74, 1.8], 8: [76, 2.6], 12: [74, 2.2],
  16: [72, 2.2], 20: [69, 1.8], 24: [72, 2.6], 28: [76, 2.2],
  32: [74, 2.4], 36: [72, 1.8], 40: [71, 2.4], 44: [74, 2.2],
  48: [76, 2.4], 52: [72, 1.8], 56: [71, 2.8], 60: [68, 2.4],
}

function scheduleDefenseTeseStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const bar = Math.floor(step / 16)
  const inBar = step % 16

  const bass = ADV_TESE_BASS[step]
  if (bass) {
    synthBassPulse(eng, dest, time, bass[0], bass[1] * stepSec, inBar % 4 === 0 ? 0.84 : 0.68, 0.96)
  }
  const pair = ADV_TESE_CHORDS[bar]
  const chord = inBar < 8 ? pair[0] : pair[1]
  if (inBar === 0 || inBar === 8 || inBar === 12) {
    synthCourtPiano(eng, dest, time, chord, 2.0 * stepSec, inBar === 12 ? 0.54 : 0.7, -0.14, 1.05)
  }
  const motif = ADV_TESE_MOTIF[step]
  if (motif) {
    synthMotifNote(eng, dest, time, motif[0], motif[1] * stepSec, 0.54, 0.18)
  }
  if (inBar % 4 === 2) {
    synthVibraphone(eng, dest, time, chord[chord.length - 1] + 12, 1.4 * stepSec, 0.28, -0.22)
  }
  if (inBar === 0 || inBar === 8 || inBar === 10) {
    synthSoftKick(eng, dest, time, inBar === 10 ? 0.38 : 0.64)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.54)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.3 : 0.2, false)
  }
}

// --- INTERROGATION TRACK 2: Fogo Cruzado (126 BPM, B minor brisk detective grill) ---
const INT_FOGO_BASS: Readonly<Record<number, readonly [number, number]>> = {
  0: [47, 2.2], 4: [42, 2.0], 8: [47, 2.2], 12: [49, 1.6], 14: [50, 1.6],
  16: [43, 2.2], 20: [47, 2.0], 24: [42, 2.2], 28: [45, 1.6], 30: [42, 1.6],
  32: [40, 2.2], 36: [43, 2.0], 40: [47, 2.2], 44: [45, 1.6], 46: [43, 1.6],
  48: [42, 2.2], 52: [46, 2.0], 56: [49, 2.2], 60: [46, 1.6], 62: [42, 1.6],
}

const INT_FOGO_PIZZ: Readonly<Record<number, readonly [number, number]>> = {
  0: [71, -0.2], 3: [74, 0.2], 6: [73, -0.18], 10: [71, 0.2], 14: [69, -0.18],
  16: [71, -0.2], 19: [67, 0.2], 22: [71, -0.18], 26: [69, 0.2], 30: [66, -0.18],
  32: [67, -0.2], 35: [71, 0.2], 38: [74, -0.18], 42: [71, 0.2], 46: [67, -0.18],
  48: [66, -0.2], 51: [70, 0.2], 54: [73, -0.18], 58: [70, 0.2], 62: [66, -0.18],
}

function scheduleInterrogationFogoStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16
  const bass = INT_FOGO_BASS[step]
  if (bass) {
    synthBassPulse(eng, dest, time, bass[0], bass[1] * stepSec, inBar === 0 ? 0.84 : 0.7, 0.9)
  }
  const pizz = INT_FOGO_PIZZ[step]
  if (pizz) {
    synthPizzicato(eng, dest, time, pizz[0], 1.5 * stepSec, 0.68, pizz[1])
  }
  if (inBar === 6 || inBar === 12) {
    const chords: readonly (readonly number[])[] = [
      [54, 57, 59, 62], // Bm7
      [55, 59, 62, 66], // Gmaj7
      [52, 55, 59, 62], // Em7
      [54, 58, 61, 64], // F#7
    ]
    synthCourtPiano(eng, dest, time, chords[step >> 4], 1.8 * stepSec, 0.56, -0.16, 1.0)
  }
  if (inBar === 0 || inBar === 6 || inBar === 10) {
    synthSoftKick(eng, dest, time, inBar === 0 ? 0.6 : 0.38)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.56)
  } else if (inBar === 14) {
    synthRimClick(eng, dest, time, 0.44, 1.08)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.32 : 0.2, inBar === 14)
  }
}

// --- TWIST TRACK 2: Reviravolta Fatal! (142 BPM, D minor relentless courtroom pursuit) ---
const TWIST_FATAL_BASS: readonly number[] = [
  // Bar 1: Dm
  38, 50, 38, 50, 38, 50, 36, 38,
  // Bar 2: Bbmaj7
  34, 46, 34, 46, 34, 46, 36, 38,
  // Bar 3: Gm7 -> C7
  43, 38, 43, 41, 36, 48, 36, 40,
  // Bar 4: A7sus4 -> A7
  33, 45, 33, 45, 33, 37, 40, 43,
]

const TWIST_FATAL_ARP: readonly number[] = [
  62, 65, 69, 65, 62, 65, 69, 72, 69, 65, 62, 65, 69, 65, 64, 65,
  58, 62, 65, 69, 65, 62, 65, 69, 70, 69, 65, 62, 65, 69, 65, 62,
  62, 65, 67, 70, 67, 65, 62, 65, 64, 67, 70, 72, 70, 67, 64, 67,
  62, 64, 67, 69, 67, 64, 62, 64, 61, 64, 67, 69, 67, 64, 61, 64,
]

const TWIST_FATAL_LEAD: Readonly<Record<number, readonly [number, number]>> = {
  0: [74, 3.2], 6: [72, 1.8], 8: [74, 2.4], 12: [77, 2.6],
  16: [76, 2.8], 22: [74, 1.8], 24: [72, 2.6], 28: [69, 2.4],
  32: [70, 2.8], 38: [69, 1.8], 40: [67, 2.6], 44: [72, 2.4],
  48: [69, 2.8], 54: [67, 1.8], 56: [69, 2.4], 60: [73, 2.6],
}

function scheduleTwistFatalStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16

  if (step % 2 === 0) {
    const bassMidi = TWIST_FATAL_BASS[step >> 1]
    const accented = inBar === 0 || inBar === 6 || inBar === 8 || inBar === 12
    synthBassPulse(eng, dest, time, bassMidi, 1.7 * stepSec, accented ? 0.9 : 0.72, 1.3)
  }
  const arpMidi = TWIST_FATAL_ARP[step]
  synthPizzicato(eng, dest, time, arpMidi, 1.1 * stepSec, inBar % 4 === 0 ? 0.56 : 0.36, ((step % 4) - 1.5) * 0.14)

  const lead = TWIST_FATAL_LEAD[step]
  if (lead) {
    synthMotifNote(eng, dest, time, lead[0], lead[1] * stepSec, 0.52, -0.14)
  }
  if (step === 0) {
    synthWarmPad(eng, dest, time, [50, 53, 57], 16 * stepSec, 0.34)
  } else if (step === 32) {
    synthWarmPad(eng, dest, time, [50, 53, 55], 8 * stepSec, 0.34)
  } else if (step === 48) {
    synthWarmPad(eng, dest, time, [49, 52, 55], 14 * stepSec, 0.38)
  }
  if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 10) {
    synthSoftKick(eng, dest, time, inBar === 0 || inBar === 8 ? 0.78 : 0.54, 126, 46)
  }
  if (inBar === 4 || inBar === 12) {
    synthBrushSnare(eng, dest, time, 0.68)
  } else if (step === 62 || step === 63) {
    synthBrushSnare(eng, dest, time, step === 63 ? 0.66 : 0.44)
  }
  if (inBar % 2 === 0) {
    synthBrushHat(eng, dest, time, inBar % 4 === 2 ? 0.36 : 0.24, inBar === 14)
  }
}

// --- DELIBERATION TRACK 2: O Peso da Balança (76 BPM, E minor tense vibraphone & heartbeat) ---
const DELIB_BALANCA_PADS: Readonly<Record<number, readonly [readonly number[], number]>> = {
  0: [[52, 55, 59, 66], 31], // Em(add9)
  32: [[48, 52, 55, 59], 15.5], // Cmaj7
  48: [[47, 52, 54, 57], 7.8], // B7sus4
  56: [[47, 51, 54, 57], 7.8], // B7
}

const DELIB_BALANCA_VIBE: Readonly<Record<number, number>> = {
  6: 71, 14: 67, 22: 66, 30: 64,
  38: 72, 46: 71, 54: 66, 60: 63,
}

function scheduleDelibBalancaStep(
  eng: EngineNodes,
  dest: AudioNode,
  step: number,
  time: number,
  stepSec: number
): void {
  const inBar = step % 16
  if (inBar === 0) {
    synthSoftKick(eng, dest, time, 0.72, 66, 38)
  } else if (inBar === 3) {
    synthSoftKick(eng, dest, time, 0.46, 78, 44)
  } else if (inBar === 8) {
    synthSoftKick(eng, dest, time, 0.58, 64, 38)
  } else if (inBar === 11) {
    synthSoftKick(eng, dest, time, 0.36, 74, 42)
  }
  const pad = DELIB_BALANCA_PADS[step]
  if (pad) {
    synthWarmPad(eng, dest, time, pad[0], pad[1] * stepSec, 0.64)
  }
  if (inBar % 4 === 0) {
    const high = inBar === 0 || inBar === 8
    synthClockWood(eng, dest, time, high ? 0.52 : 0.36, high)
  }
  const vibe = DELIB_BALANCA_VIBE[step]
  if (vibe !== undefined) {
    synthVibraphone(eng, dest, time, vibe, 4.5 * stepSec, 0.42, step % 16 < 8 ? -0.2 : 0.2)
  }
}

const TRACKS_BY_MOOD: Record<Exclude<CourtMusicMood, 'off'>, readonly TrackDef[]> = {
  lobby: [
    { id: 'lobby_noir', title: 'Sala de Espera Noir', bpm: 84, schedule: scheduleLobbyStep },
    { id: 'lobby_bossa', title: 'Bossa do Fórum', bpm: 96, schedule: scheduleLobbyBossaStep },
    { id: 'lobby_strut', title: 'Toga & Gravata', bpm: 94, schedule: scheduleLobbyStrutStep },
  ],
  prep: [
    { id: 'prep_dossie', title: 'Dossiê Confidencial', bpm: 92, schedule: schedulePrepDossieStep },
    { id: 'prep_bossa', title: 'Bossa nos Autos', bpm: 100, schedule: schedulePrepBossaStep },
    { id: 'prep_madrugada', title: 'Tribunal da Madrugada', bpm: 96, schedule: schedulePrepMadrugadaStep },
    { id: 'prep_caper', title: 'Hora da Merda', bpm: 104, schedule: schedulePrepCaperStep },
  ],
  prosecution: [
    { id: 'pros_alegacao', title: 'Alegação Inicial', bpm: 114, schedule: scheduleDebateStep },
    { id: 'pros_recibos', title: 'Recibos na Mesa', bpm: 118, schedule: scheduleProsRecibosStep },
  ],
  defendant: [
    { id: 'def_suando', title: 'Suando Frio', bpm: 106, schedule: scheduleDefendantSuandoStep },
    { id: 'def_desculpa', title: 'Desculpa Esfarrapada', bpm: 110, schedule: scheduleDefendantDesculpaStep },
  ],
  defense: [
    { id: 'adv_indefensavel', title: 'Defendendo o Indefensável', bpm: 120, schedule: scheduleDefenseHeroStep },
    { id: 'adv_tese', title: 'Tese Absurda', bpm: 122, schedule: scheduleDefenseTeseStep },
  ],
  interrogation: [
    { id: 'int_cruzado', title: 'Interrogatório Cruzado', bpm: 124, schedule: scheduleInterrogationStep },
    { id: 'int_fogo', title: 'Fogo Cruzado', bpm: 126, schedule: scheduleInterrogationFogoStep },
  ],
  twist: [
    { id: 'tw_prova', title: 'Prova Anexada!', bpm: 138, schedule: scheduleTwistStep },
    { id: 'tw_fatal', title: 'Reviravolta Fatal!', bpm: 142, schedule: scheduleTwistFatalStep },
  ],
  deliberation: [
    { id: 'delib_urna', title: 'Urna Secreta', bpm: 72, schedule: scheduleDeliberationStep },
    { id: 'delib_balanca', title: 'O Peso da Balança', bpm: 76, schedule: scheduleDelibBalancaStep },
  ],
}

function resolveTrack(mood: CourtMusicMood, variant: number, offset: number): CourtTrackInfo | null {
  if (mood === 'off') return null
  const list = TRACKS_BY_MOOD[mood]
  const raw = mood === 'lobby' ? lobbySeed + variant + offset : variant + offset
  const index = ((raw % list.length) + list.length) % list.length
  const def = list[index]
  return {
    id: def.id,
    title: def.title,
    mood,
    index,
    total: list.length,
  }
}

function notifyTrack(): void {
  const current = getCurrentTrack()
  for (const listener of trackListeners) {
    try {
      listener(current)
    } catch {
      // Never let a subscriber error break audio state
    }
  }
}

function scheduleMoodStep(
  eng: EngineNodes,
  loop: ActiveMusicLoop,
  step: number,
  time: number,
  stepSec: number
): void {
  const def = TRACKS_BY_MOOD[loop.mood][loop.trackIndex]
  if (def) {
    def.schedule(eng, loop.gain, step, time, stepSec)
  }
}

// ============================================================================
// Music Loop Lifecycle & Smooth Crossfading
// ============================================================================

function stopActiveLoop(fadeSec = CROSSFADE_OUT_SEC): void {
  if (!activeLoop) return
  const loop = activeLoop
  activeLoop = null

  if (loop.timerId !== null && typeof window !== 'undefined') {
    window.clearInterval(loop.timerId)
    loop.timerId = null
  }

  const eng = engine
  if (!eng || eng.ctx.state === 'closed') {
    try {
      loop.gain.disconnect()
    } catch {
      // Ignore
    }
    return
  }

  try {
    const now = eng.ctx.currentTime
    const param = loop.gain.gain
    const current = Math.max(0.0001, param.value)
    param.cancelScheduledValues(now)
    param.setValueAtTime(current, now)
    param.exponentialRampToValueAtTime(0.0001, now + fadeSec)
    param.linearRampToValueAtTime(0, now + fadeSec + 0.02)

    fadingGains.add(loop.gain)
    scheduleCleanup(() => {
      fadingGains.delete(loop.gain)
      try {
        loop.gain.disconnect()
      } catch {
        // Ignore
      }
    }, Math.ceil((fadeSec + 0.12) * 1000))
  } catch {
    try {
      loop.gain.disconnect()
    } catch {
      // Ignore
    }
  }
}

function startMoodLoop(
  eng: EngineNodes,
  mood: Exclude<CourtMusicMood, 'off'>,
  trackIndex: number
): void {
  const def = TRACKS_BY_MOOD[mood][trackIndex]
  if (!def) return
  if (activeLoop && activeLoop.mood === mood && activeLoop.trackIndex === trackIndex) return

  // Smoothly crossfade out any previous mood/track loop
  if (activeLoop) {
    stopActiveLoop(CROSSFADE_OUT_SEC)
  }

  try {
    const now = eng.ctx.currentTime
    const loopGain = eng.ctx.createGain()
    loopGain.gain.setValueAtTime(0.0001, now)
    loopGain.gain.exponentialRampToValueAtTime(1, now + CROSSFADE_IN_SEC)
    loopGain.connect(eng.musicInput)

    const stepSec = 60 / def.bpm / 4

    const loop: ActiveMusicLoop = {
      mood,
      trackIndex,
      trackId: def.id,
      gain: loopGain,
      step: 0,
      nextStepTime: now + 0.04,
      timerId: null,
    }

    const tickScheduler = (): void => {
      if (activeLoop !== loop) return
      const currentEng = engine
      if (!currentEng || currentEng.ctx.state !== 'running') return
      if (!settings.enabled || !settings.music) {
        stopActiveLoop(0.2)
        return
      }

      const cur = currentEng.ctx.currentTime
      // Guard against catch-up bursts after tab throttling / backgrounding
      if (loop.nextStepTime < cur - 0.15) {
        loop.nextStepTime = cur + 0.04
      }

      while (loop.nextStepTime < cur + SCHEDULE_AHEAD_SEC) {
        try {
          scheduleMoodStep(currentEng, loop, loop.step, loop.nextStepTime, stepSec)
        } catch {
          // Never let a single voice scheduling error break the sequencer
        }
        loop.nextStepTime += stepSec
        loop.step = (loop.step + 1) % 64
      }
    }

    activeLoop = loop
    tickScheduler()

    if (typeof window !== 'undefined') {
      loop.timerId = window.setInterval(tickScheduler, LOOKAHEAD_MS)
    }
  } catch {
    // Graceful no-op if audio graph fails
  }
}

function syncMusicPlayback(): void {
  const track = resolveTrack(desiredMood, desiredVariant, manualOffset)
  if (!track || !settings.enabled || !settings.music) {
    stopActiveLoop(CROSSFADE_OUT_SEC)
    return
  }

  const eng = ensureEngine()
  if (!eng) return

  if (eng.ctx.state === 'running') {
    detachUnlockListeners()
    applyBusGains(eng)
    startMoodLoop(eng, track.mood, track.index)
  } else {
    attachUnlockListeners()
  }
}

// ============================================================================
// 9 Crisp Procedural Courtroom Sound Effects (SFX Bus)
// ============================================================================

function playGavelStrike(
  eng: EngineNodes,
  time: number,
  velocity = 1,
  pitchScale = 1
): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // 1. Resonant woody triangle pitch sweep (210Hz -> 78Hz)
  const woodBody = ctx.createOscillator()
  woodBody.type = 'triangle'
  woodBody.frequency.setValueAtTime(212 * pitchScale, t0)
  woodBody.frequency.exponentialRampToValueAtTime(78 * pitchScale, t0 + 0.052)

  const bodyFilter = ctx.createBiquadFilter()
  bodyFilter.type = 'lowpass'
  bodyFilter.frequency.setValueAtTime(880, t0)
  bodyFilter.Q.setValueAtTime(1.4, t0)

  const bodyAmp = ctx.createGain()
  bodyAmp.gain.setValueAtTime(0.0001, t0)
  bodyAmp.gain.linearRampToValueAtTime(0.75 * velocity, t0 + 0.003)
  bodyAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14)

  woodBody.connect(bodyFilter)
  bodyFilter.connect(bodyAmp)
  bodyAmp.connect(sfxInput)
  woodBody.start(t0)
  woodBody.stop(t0 + 0.16)

  // 2. Hardwood block knock harmonic (435Hz -> 195Hz)
  const woodKnock = ctx.createOscillator()
  woodKnock.type = 'sine'
  woodKnock.frequency.setValueAtTime(435 * pitchScale, t0)
  woodKnock.frequency.exponentialRampToValueAtTime(195 * pitchScale, t0 + 0.032)

  const knockAmp = ctx.createGain()
  knockAmp.gain.setValueAtTime(0.0001, t0)
  knockAmp.gain.linearRampToValueAtTime(0.45 * velocity, t0 + 0.002)
  knockAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.068)

  woodKnock.connect(knockAmp)
  knockAmp.connect(sfxInput)
  woodKnock.start(t0)
  woodKnock.stop(t0 + 0.08)

  // 3. Crisp wood-clack noise transient
  const clack = ctx.createBufferSource()
  clack.buffer = eng.noiseBuffer

  const clackBp = ctx.createBiquadFilter()
  clackBp.type = 'bandpass'
  clackBp.frequency.setValueAtTime(1650 * pitchScale, t0)
  clackBp.Q.setValueAtTime(2.1, t0)

  const clackHp = ctx.createBiquadFilter()
  clackHp.type = 'highpass'
  clackHp.frequency.setValueAtTime(420, t0)

  const clackAmp = ctx.createGain()
  clackAmp.gain.setValueAtTime(0.0001, t0)
  clackAmp.gain.linearRampToValueAtTime(0.65 * velocity, t0 + 0.0015)
  clackAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028)

  clack.connect(clackBp)
  clackBp.connect(clackHp)
  clackHp.connect(clackAmp)
  clackAmp.connect(sfxInput)
  clack.start(t0, Math.random() * 0.7, 0.04)

  // 4. Brief warm mahogany desk/room body resonance
  const roomTone = ctx.createOscillator()
  roomTone.type = 'sine'
  roomTone.frequency.setValueAtTime(112 * pitchScale, t0)
  roomTone.frequency.exponentialRampToValueAtTime(86 * pitchScale, t0 + 0.16)

  const roomAmp = ctx.createGain()
  roomAmp.gain.setValueAtTime(0.0001, t0)
  roomAmp.gain.linearRampToValueAtTime(0.24 * velocity, t0 + 0.008)
  roomAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22)

  roomTone.connect(roomAmp)
  roomAmp.connect(sfxInput)
  roomTone.start(t0)
  roomTone.stop(t0 + 0.24)
}

function playPaperSfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // Crisp wax-seal crack / folder edge click
  const crack = ctx.createBufferSource()
  crack.buffer = eng.noiseBuffer
  const crackBp = ctx.createBiquadFilter()
  crackBp.type = 'bandpass'
  crackBp.frequency.setValueAtTime(2900, t0)
  crackBp.Q.setValueAtTime(2.0, t0)
  const crackAmp = ctx.createGain()
  crackAmp.gain.setValueAtTime(0.0001, t0)
  crackAmp.gain.linearRampToValueAtTime(0.32, t0 + 0.002)
  crackAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.018)
  crack.connect(crackBp)
  crackBp.connect(crackAmp)
  crackAmp.connect(sfxInput)
  crack.start(t0, Math.random() * 0.7, 0.03)

  // Legal dossier paper slide / rustle swoosh
  const rustle = ctx.createBufferSource()
  rustle.buffer = eng.noiseBuffer
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(1700, t0 + 0.01)
  bp.frequency.exponentialRampToValueAtTime(3200, t0 + 0.065)
  bp.frequency.exponentialRampToValueAtTime(1450, t0 + 0.155)
  bp.Q.setValueAtTime(1.3, t0 + 0.01)

  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t0 + 0.008)
  amp.gain.linearRampToValueAtTime(0.34, t0 + 0.038)
  amp.gain.exponentialRampToValueAtTime(0.14, t0 + 0.095)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.165)

  rustle.connect(bp)
  bp.connect(amp)
  amp.connect(sfxInput)
  rustle.start(t0 + 0.008, Math.random() * 0.7, 0.18)
}

function playBrassChord(
  eng: EngineNodes,
  time: number,
  midis: readonly number[],
  dur: number,
  vel: number,
  startCut = 2100,
  endCut = 620
): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)
  const perVoice = (vel * 0.42) / Math.sqrt(Math.max(1, midis.length))

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(startCut, t0)
  filter.frequency.exponentialRampToValueAtTime(endCut, t0 + Math.min(0.45, dur * 0.75))
  filter.Q.setValueAtTime(1.2, t0)
  filter.connect(sfxInput)

  for (let i = 0; i < midis.length; i++) {
    const freq = midiToFreq(midis[i])
    const pan = ((i % 2 === 0 ? -1 : 1) * 0.2)
    const out = routeWithPan(ctx, filter, pan)

    const sawA = ctx.createOscillator()
    sawA.type = 'sawtooth'
    sawA.frequency.setValueAtTime(freq, t0)
    sawA.detune.setValueAtTime(-5.5, t0)

    const sawB = ctx.createOscillator()
    sawB.type = 'sawtooth'
    sawB.frequency.setValueAtTime(freq, t0)
    sawB.detune.setValueAtTime(5.5, t0)

    const tri = ctx.createOscillator()
    tri.type = 'triangle'
    tri.frequency.setValueAtTime(freq, t0)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(perVoice, t0 + 0.016)
    amp.gain.exponentialRampToValueAtTime(perVoice * 0.65, t0 + Math.min(0.22, dur * 0.45))
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    sawA.connect(amp)
    sawB.connect(amp)
    tri.connect(amp)
    amp.connect(out)

    sawA.start(t0)
    sawB.start(t0)
    tri.start(t0)
    sawA.stop(t0 + dur + 0.04)
    sawB.stop(t0 + dur + 0.04)
    tri.stop(t0 + dur + 0.04)
  }
}

function playTwistStingSfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // Gently duck background music so the courtroom shock sting hits dramatically
  duckMusic(eng, 0.42, 0.85, 0.55)

  // Hit 1 ("DUN-"): Low dramatic F power chord + sub punch
  playBrassChord(eng, t0, [29, 36, 41, 44, 48], 0.24, 0.82, 2300, 720)
  synthSoftKick(eng, sfxInput, t0, 0.85, 118, 42)

  // Hit 2 ("-DUN!"): Darker diminished/tension courtroom slam + shimmering tail
  const t2 = t0 + 0.225
  playBrassChord(eng, t2, [29, 36, 41, 47, 50, 56], 1.15, 0.92, 2500, 540)
  synthSoftKick(eng, sfxInput, t2, 0.95, 128, 39)
  playGavelStrike(eng, t2, 0.42, 0.9)

  // Shimmering high-register tension string tail (C5 + Db5 close minor 2nd)
  const shimmerMidis = [72, 73]
  for (let i = 0; i < shimmerMidis.length; i++) {
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(midiToFreq(shimmerMidis[i]), t2)

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(2200, t2)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t2)
    amp.gain.linearRampToValueAtTime(0.11, t2 + 0.06)
    amp.gain.exponentialRampToValueAtTime(0.0001, t2 + 1.25)

    osc.connect(lp)
    lp.connect(amp)
    amp.connect(sfxInput)
    osc.start(t2)
    osc.stop(t2 + 1.3)
  }
}

function playReadySfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const notes: readonly [number, number, number][] = [
    [62, 0, 0.24], // D4
    [69, 0.085, 0.34], // A4
  ]

  for (const [midi, offset, dur] of notes) {
    const t0 = safeTime(ctx, time + offset)
    const freq = midiToFreq(midi)

    const tri = ctx.createOscillator()
    tri.type = 'triangle'
    tri.frequency.setValueAtTime(freq, t0)

    const bell = ctx.createOscillator()
    bell.type = 'sine'
    bell.frequency.setValueAtTime(freq * 2, t0)
    const bellAmp = ctx.createGain()
    bellAmp.gain.setValueAtTime(0.0001, t0)
    bellAmp.gain.linearRampToValueAtTime(0.14, t0 + 0.005)
    bellAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(0.32, t0 + 0.008)
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

    tri.connect(amp)
    amp.connect(sfxInput)
    bell.connect(bellAmp)
    bellAmp.connect(sfxInput)

    tri.start(t0)
    bell.start(t0)
    tri.stop(t0 + dur + 0.03)
    bell.stop(t0 + 0.16)
  }
}

function playVoteSfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // Solemn wooden ballot-box stamp thud
  const thud = ctx.createOscillator()
  thud.type = 'triangle'
  thud.frequency.setValueAtTime(168, t0)
  thud.frequency.exponentialRampToValueAtTime(64, t0 + 0.055)
  const thudAmp = ctx.createGain()
  thudAmp.gain.setValueAtTime(0.0001, t0)
  thudAmp.gain.linearRampToValueAtTime(0.55, t0 + 0.003)
  thudAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11)
  thud.connect(thudAmp)
  thudAmp.connect(sfxInput)
  thud.start(t0)
  thud.stop(t0 + 0.13)

  // Crisp ink-stamp / card-drop transient
  const click = ctx.createBufferSource()
  click.buffer = eng.noiseBuffer
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(1350, t0)
  bp.Q.setValueAtTime(1.8, t0)
  const cAmp = ctx.createGain()
  cAmp.gain.setValueAtTime(0.0001, t0)
  cAmp.gain.linearRampToValueAtTime(0.32, t0 + 0.002)
  cAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022)
  click.connect(bp)
  bp.connect(cAmp)
  cAmp.connect(sfxInput)
  click.start(t0, Math.random() * 0.7, 0.03)

  // Subtle solemn seal chime (E4 + B4)
  const sealTime = t0 + 0.045
  for (const [midi, gain] of [[64, 0.2], [71, 0.13]] as const) {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(midiToFreq(midi), sealTime)
    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, sealTime)
    amp.gain.linearRampToValueAtTime(gain, sealTime + 0.008)
    amp.gain.exponentialRampToValueAtTime(0.0001, sealTime + 0.36)
    osc.connect(amp)
    amp.connect(sfxInput)
    osc.start(sealTime)
    osc.stop(sealTime + 0.39)
  }
}

function playVerdictGuiltySfx(eng: EngineNodes, time: number): void {
  const t0 = safeTime(eng.ctx, time)

  // Authoritative triple gavel slam
  playGavelStrike(eng, t0, 0.92, 1.0)
  playGavelStrike(eng, t0 + 0.175, 0.86, 1.03)
  playGavelStrike(eng, t0 + 0.35, 1.0, 0.96)

  // Dramatic descending minor courtroom brass progression (Fm -> C7/E -> heavy low Fm)
  playBrassChord(eng, t0 + 0.5, [41, 48, 53, 56, 60], 0.34, 0.78, 2100, 900)
  playBrassChord(eng, t0 + 0.82, [40, 46, 52, 55, 58], 0.34, 0.76, 1900, 800)
  playBrassChord(eng, t0 + 1.14, [29, 36, 41, 44, 48, 53, 56], 1.45, 0.9, 2000, 480)
  synthSoftKick(eng, eng.sfxInput, t0 + 1.14, 0.85, 96, 36)
}

function playVerdictInnocentSfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // Joyful cheeky ascending major fanfare arpeggio (C4 -> E4 -> G4 -> C5)
  const arp: readonly number[] = [60, 64, 67, 72]
  for (let i = 0; i < arp.length; i++) {
    const nt = t0 + i * 0.082
    const freq = midiToFreq(arp[i])

    const tri = ctx.createOscillator()
    tri.type = 'triangle'
    tri.frequency.setValueAtTime(freq, nt)

    const saw = ctx.createOscillator()
    saw.type = 'sawtooth'
    saw.frequency.setValueAtTime(freq, nt)
    const sawMix = ctx.createGain()
    sawMix.gain.setValueAtTime(0.18, nt)

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(2400, nt)

    const amp = ctx.createGain()
    amp.gain.setValueAtTime(0.0001, nt)
    amp.gain.linearRampToValueAtTime(0.32, nt + 0.008)
    amp.gain.exponentialRampToValueAtTime(0.0001, nt + 0.28)

    tri.connect(lp)
    saw.connect(sawMix)
    sawMix.connect(lp)
    lp.connect(amp)
    amp.connect(sfxInput)

    tri.start(nt)
    saw.start(nt)
    tri.stop(nt + 0.3)
    saw.stop(nt + 0.3)
  }

  // Celebratory triumphant Cmaj9 courtroom fanfare chord
  playBrassChord(eng, t0 + 0.35, [48, 55, 60, 64, 67, 74, 76], 1.15, 0.82, 2600, 1100)

  // Cheeky sparkle grace chime (G5)
  const chimeTime = t0 + 0.47
  const chime = ctx.createOscillator()
  chime.type = 'sine'
  chime.frequency.setValueAtTime(midiToFreq(79), chimeTime)
  const chimeAmp = ctx.createGain()
  chimeAmp.gain.setValueAtTime(0.0001, chimeTime)
  chimeAmp.gain.linearRampToValueAtTime(0.22, chimeTime + 0.006)
  chimeAmp.gain.exponentialRampToValueAtTime(0.0001, chimeTime + 0.65)
  chime.connect(chimeAmp)
  chimeAmp.connect(sfxInput)
  chime.start(chimeTime)
  chime.stop(chimeTime + 0.68)
}

function playTickSfx(eng: EngineNodes, time: number): void {
  const { ctx, sfxInput } = eng
  const t0 = safeTime(ctx, time)

  // Subtle low-volume woodblock clock tick for final 10s countdown
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(1040, t0)
  osc.frequency.exponentialRampToValueAtTime(930, t0 + 0.018)

  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t0)
  amp.gain.linearRampToValueAtTime(0.24, t0 + 0.002)
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.036)

  osc.connect(amp)
  amp.connect(sfxInput)
  osc.start(t0)
  osc.stop(t0 + 0.045)

  // Tiny crisp wood tap
  const tap = ctx.createBufferSource()
  tap.buffer = eng.noiseBuffer
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(1850, t0)
  bp.Q.setValueAtTime(2.6, t0)
  const tapAmp = ctx.createGain()
  tapAmp.gain.setValueAtTime(0.0001, t0)
  tapAmp.gain.linearRampToValueAtTime(0.12, t0 + 0.0015)
  tapAmp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.012)
  tap.connect(bp)
  bp.connect(tapAmp)
  tapAmp.connect(sfxInput)
  tap.start(t0, Math.random() * 0.7, 0.02)
}

function triggerSfxNow(eng: EngineNodes, sfx: CourtSfx): void {
  const nowMs = Date.now()
  const prev = lastSfxAt.get(sfx) ?? 0
  if (nowMs - prev < SFX_MIN_GAP_MS) return
  lastSfxAt.set(sfx, nowMs)

  try {
    const t0 = eng.ctx.currentTime + 0.005
    switch (sfx) {
      case 'gavel':
        playGavelStrike(eng, t0, 1.0, 1.0)
        break
      case 'gavel_triple':
        playGavelStrike(eng, t0, 0.92, 1.0)
        playGavelStrike(eng, t0 + 0.175, 0.86, 1.03)
        playGavelStrike(eng, t0 + 0.35, 1.0, 0.97)
        break
      case 'paper':
        playPaperSfx(eng, t0)
        break
      case 'twist_sting':
        playTwistStingSfx(eng, t0)
        break
      case 'ready':
        playReadySfx(eng, t0)
        break
      case 'vote':
        playVoteSfx(eng, t0)
        break
      case 'verdict_guilty':
        playVerdictGuiltySfx(eng, t0)
        break
      case 'verdict_innocent':
        playVerdictInnocentSfx(eng, t0)
        break
      case 'tick':
        playTickSfx(eng, t0)
        break
    }
  } catch {
    // Graceful no-op in restricted audio environments
  }
}

// ============================================================================
// Public Exported API
// ============================================================================

export function getAudioSettings(): AudioSettings {
  return { ...settings }
}

export function updateAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
  const next: AudioSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : settings.enabled,
    music: typeof patch.music === 'boolean' ? patch.music : settings.music,
    sfx: typeof patch.sfx === 'boolean' ? patch.sfx : settings.sfx,
    voice: typeof patch.voice === 'boolean' ? patch.voice : settings.voice,
    volume: typeof patch.volume === 'number' ? clampVolume(patch.volume) : settings.volume,
  }

  settings = next
  saveSettings(next)

  if (engine && engine.ctx.state !== 'closed') {
    applyBusGains(engine)
    if (!next.enabled || !next.voice) {
      stopVoiceover(engine.ctx)
    }
  }

  if (!next.enabled || !next.music) {
    stopActiveLoop(0.24)
  } else if (desiredMood !== 'off') {
    unlockAudio()
  }

  notifySettings()
  return { ...settings }
}

export function subscribeAudioSettings(listener: (settings: AudioSettings) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function unlockAudio(): void {
  const eng = ensureEngine()
  if (!eng) return

  if (eng.ctx.state === 'running') {
    detachUnlockListeners()
    applyBusGains(eng)
    syncMusicPlayback()
    if (!voicesPreloaded && settings.enabled && settings.voice) {
      voicesPreloaded = true
      void loadVoiceNames()
      preloadVoiceovers(eng.ctx, ALL_VOICE_URLS)
    }
    return
  }

  attachUnlockListeners()
  try {
    const resumePromise = eng.ctx.resume()
    if (resumePromise && typeof resumePromise.then === 'function') {
      resumePromise.then(
        () => {
          if (engine && engine.ctx.state === 'running') {
            detachUnlockListeners()
            applyBusGains(engine)
            syncMusicPlayback()
            if (!voicesPreloaded && settings.enabled && settings.voice) {
              voicesPreloaded = true
              void loadVoiceNames()
              preloadVoiceovers(engine.ctx, ALL_VOICE_URLS)
            }
          }
        },
        () => {
          // Autoplay still blocked until a real user gesture; stay quiet
        }
      )
    }
  } catch {
    // Ignore restricted resume calls
  }
}

export function getCurrentTrack(): CourtTrackInfo | null {
  return resolveTrack(desiredMood, desiredVariant, manualOffset)
}

export function subscribeCurrentTrack(listener: (track: CourtTrackInfo | null) => void): () => void {
  trackListeners.add(listener)
  return () => {
    trackListeners.delete(listener)
  }
}

export function setCourtMusic(mood: CourtMusicMood, variant = 0): void {
  const nextVariant = Number.isFinite(variant) ? Math.trunc(variant) : 0
  const changed = mood !== desiredMood || nextVariant !== desiredVariant
  if (changed) {
    manualOffset = 0
  }
  desiredMood = mood
  desiredVariant = nextVariant
  notifyTrack()

  const track = resolveTrack(desiredMood, desiredVariant, manualOffset)
  if (!track) {
    stopActiveLoop(CROSSFADE_OUT_SEC)
    return
  }

  if (!settings.enabled || !settings.music) {
    stopActiveLoop(0.24)
    return
  }

  const eng = ensureEngine()
  if (!eng) return

  if (eng.ctx.state === 'running') {
    applyBusGains(eng)
    startMoodLoop(eng, track.mood, track.index)
  } else {
    attachUnlockListeners()
    unlockAudio()
  }
}

export function nextCourtTrack(): CourtTrackInfo | null {
  if (desiredMood === 'off') return null
  manualOffset += 1
  notifyTrack()
  const track = resolveTrack(desiredMood, desiredVariant, manualOffset)
  if (track && settings.enabled && settings.music) {
    const eng = ensureEngine()
    if (eng && eng.ctx.state === 'running') {
      applyBusGains(eng)
      startMoodLoop(eng, track.mood, track.index)
    } else {
      unlockAudio()
    }
  }
  return track
}

export function playCourtSfx(sfx: CourtSfx): void {
  if (!settings.enabled || !settings.sfx) return

  const eng = ensureEngine()
  if (!eng) return

  applyBusGains(eng)

  if (eng.ctx.state === 'running') {
    triggerSfxNow(eng, sfx)
    return
  }

  // If called directly inside a user's first click/tap gesture, ctx.resume() resolves
  // almost immediately (< 250ms), so we play the SFX right away; if called from a
  // background WebSocket event before any gesture, we avoid firing stale SFX later.
  attachUnlockListeners()
  const requestedAt = Date.now()
  try {
    const resumePromise = eng.ctx.resume()
    if (resumePromise && typeof resumePromise.then === 'function') {
      resumePromise.then(
        () => {
          if (!engine || engine.ctx.state !== 'running') return
          detachUnlockListeners()
          applyBusGains(engine)
          syncMusicPlayback()
          if (settings.enabled && settings.sfx && Date.now() - requestedAt < GESTURE_SFX_WINDOW_MS) {
            triggerSfxNow(engine, sfx)
          }
        },
        () => {
          // Still waiting for user gesture
        }
      )
    }
  } catch {
    // Graceful no-op
  }
}

export function stopCourtAudio(): void {
  desiredMood = 'off'
  desiredVariant = 0
  manualOffset = 0
  lobbySeed = (lobbySeed + 1) % TRACKS_BY_MOOD.lobby.length
  if (engine) {
    stopVoiceover(engine.ctx)
  }
  notifyTrack()
  stopActiveLoop(0.24)
  detachUnlockListeners()
}

export function playCourtVoice(cue: CourtVoiceCue, playerName?: string | null): void {
  if (!settings.enabled || !settings.voice) return
  const eng = ensureEngine()
  if (!eng) return

  const start = () => {
    if (!settings.enabled || !settings.voice || eng.ctx.state !== 'running') return
    const fire = () => {
      if (!settings.enabled || !settings.voice || eng.ctx.state !== 'running') return
      const urls: string[] = [VOICE_CLIPS[cue]]
      if (cue === 'defendant') {
        const nameUrl = resolveVoiceNameUrl(playerName)
        if (nameUrl) urls.push(nameUrl)
      }
      playVoiceoverSequence(eng.ctx, eng.voiceBusGain, urls, {
        gapSec: 0.08,
        onDuck: dur => duckMusic(eng, 0.28, Math.max(0.4, dur), 0.22),
      })
    }
    if (cue === 'defendant' && playerName) {
      void loadVoiceNames().then(fire)
    } else {
      fire()
    }
  }

  if (eng.ctx.state === 'suspended') {
    eng.ctx.resume().then(start).catch(() => {})
    return
  }
  start()
}
