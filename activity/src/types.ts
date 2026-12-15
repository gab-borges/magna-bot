export type Point = { lat: number; lng: number }
export type Pin = Point & { name: string; color: string }
export type Settings = { mode: 'aleatorio' | 'diario'; location: 'map' | 'country'; seconds: number; rounds: number }
export type Guess = { year: number; point?: Point; country?: string }
export type Player = {
  id: string; name: string; avatar: string | null; online: boolean
  score: number; guessed: boolean
  latency: number | null // round trip in ms, measured by that player's client
  result?: { guess: Guess; points: number; km: number | null; correctCountry: boolean }
}
export type Spy = {
  mode: 'similar' | 'blank'; rounds: number; order: string[]; turn: number
  word?: string | null
  voted?: string[]; myVote?: string | null
  result?: {
    agent: string; common: string; alternate: string | null
    totals: Record<string, number>; caught: boolean; tie: boolean
  }
}
export type TribunalRole = 'prosecutor' | 'defendant' | 'defense' | 'jury' | 'spectator'
export type TribunalStage =
  | 'prep'
  | 'prosecution'
  | 'defendant'
  | 'defense'
  | 'interrogation'
  | 'twist_prosecution'
  | 'twist_defense'

export type TribunalCards = {
  evidence: [string, string]
  confession: string
  thesis: string
  phrase: string
}

export type TribunalSecret =
  | { role: 'prosecutor'; evidence: [string, string] }
  | { role: 'defendant'; confession: string }
  | { role: 'defense'; thesis: string; phrase: string }
  | { role: 'jury' }
  | { role: 'spectator' }

export type TribunalVerdict = {
  guilty: number
  innocent: number
  convicted: boolean
  tie: boolean
  sentence: string
  winners: string[]
}

export type TribunalHistoryItem = {
  caseNumber: number
  title: string
  category: string
  defendantRole: string
  charge: string
  accusation: string
  roles: { prosecutor: string; defendant: string; defense: string }
  verdict: TribunalVerdict
  twist?: string | null
}

export type Tribunal = {
  rounds: number
  twists: boolean
  timed: boolean
  stage: TribunalStage | null
  stageSeconds: number
  speaker: string | null
  case?: {
    number: number
    id: string
    title: string
    category: string
    defendantRole: string
    charge: string
    accusation: string
  }
  roles?: { prosecutor: string; defendant: string; defense: string; jury: string[] }
  ready?: string[]
  secret?: TribunalSecret
  twist?: string | null
  revealedCards?: TribunalCards
  voted?: string[]
  myVote?: 'guilty' | 'innocent' | null
  verdict?: TribunalVerdict
  history: TribunalHistoryItem[]
}
export type State = {
  spy?: Spy
  tribunal?: Tribunal
  type: 'state'; me: string; host: string
  phase: 'menu' | 'lobby' | 'loading' | 'playing' | 'clues' | 'vote' | 'trial' | 'verdict_vote' | 'reveal' | 'final'
  settings: Settings; players: Player[]
  mapKey?: string | null
  round: number; roundId: string; photo: string | null
  next: string | null // the next round's photo, to download in advance
  remaining: number // milliseconds at receipt
  waiting?: { ready: number; total: number } // the clock starts once every photo loads
  mine?: Guess
  answer?: { year: number; country: string; point: Point; description: string }
  error?: string
}
export type Action =
  | { type: 'openMenu' }
  | { type: 'selectGame'; game: 'timeguessr' | 'infiltrado' | 'tribunal' }
  | { type: 'spySettings'; mode: Spy['mode']; rounds: number }
  | { type: 'clue'; speaker: string; roundId: string }
  | { type: 'vote'; target: string; roundId: string }
  | { type: 'tribunalSettings'; rounds: number; twists: boolean; timed: boolean }
  | { type: 'tribunalReady'; roundId: string }
  | { type: 'tribunalSwapCase'; roundId: string }
  | { type: 'tribunalAdvance'; roundId: string; stage: TribunalStage }
  | { type: 'tribunalVote'; roundId: string; verdict: 'guilty' | 'innocent' }
  | { type: 'tribunalCloseVote'; roundId: string }
  | { type: 'configure'; settings: Settings }
  | { type: 'start' | 'stop' | 'next' | 'rematch'; roundId?: string }
  | { type: 'guess'; guess: Guess; roundId: string }
  | { type: 'ready'; roundId: string }
  | { type: 'ping'; t: number; rtt?: number }
export type MapProps = {
  mapKey?: string | null
  point?: Point; onSelect?: (point: Point) => void
  answer?: Point; pins?: Pin[]
}
export type AppProps = {
  invite?: () => Promise<void>
  state: State; send: (action: Action) => void
  error: string; connected: boolean; countries: string[]
  latency: number | null // this client's round trip to the server, in ms
}
