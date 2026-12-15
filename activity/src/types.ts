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
export type State = {
  spy?: Spy
  type: 'state'; me: string; host: string
  phase: 'menu' | 'lobby' | 'loading' | 'playing' | 'clues' | 'vote' | 'reveal' | 'final'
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
  | { type: 'selectGame'; game: 'timeguessr' | 'infiltrado' }
  | { type: 'spySettings'; mode: Spy['mode']; rounds: number }
  | { type: 'clue'; speaker: string; roundId: string }
  | { type: 'vote'; target: string; roundId: string }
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
