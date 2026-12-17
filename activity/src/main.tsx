import { createRoot } from 'react-dom/client'
import App from './App'
import { loadAtlas } from './atlas'
import { markReceived } from './engine/clock'
import type { Action, State } from './types'

type Config = { mode: 'browser' | 'discord' | 'demo'; clientId: string; countries: string[] }
type Credentials = Record<string, string>
const root = createRoot(document.getElementById('root')!)
let invite: (() => Promise<void>) | undefined

function status(message: string, retry = false) {
  root.render(<div className="app phase-status">
    <main className="splash">
      <h1><img className="games-cover" src="/magna-games.webp" alt="Magna Games" /></h1>
      <p role="status">{message}</p>
      {retry && <button className="primary" onClick={() => location.reload()}>Tentar novamente</button>}
    </main>
  </div>)
}

class StepError extends Error {
  constructor(readonly stage: string, readonly detail: string) { super(`${stage}: ${detail}`) }
}

// Labels a failed login step so the error screen says where it stopped.
// The detail is the SDK's own error text, which carries no credentials.
async function step<T>(stage: string, promise: Promise<T>): Promise<T> {
  try {
    return await promise
  } catch (error) {
    const detail = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
    throw new StepError(stage, detail.slice(0, 160))
  }
}

async function authorize(config: Config): Promise<Credentials | undefined> {
  if (config.mode === 'demo') {
    const id = sessionStorage.demoId ??= crypto.randomUUID()
    return { id, name: new URLSearchParams(location.search).get('nome') || 'Visitante ' + id.slice(0, 4) }
  }
  if (config.mode === 'browser') {
    if (location.hash.length > 1) {
      const ticket = location.hash.slice(1)
      history.replaceState(null, '', location.pathname)
      sessionStorage.removeItem('session')
      return { ticket }
    }
    if (sessionStorage.session) return { resume: sessionStorage.session }
    status('Entre na call e use /timeguessr_web no Discord para receber seu link pessoal.')
    return
  }
  if (window.parent === window && !window.opener) {
    status('Abra esta atividade em uma call do Discord.')
    return
  }
  const { DiscordSDK } = await import('@discord/embedded-app-sdk')
  const sdk = new DiscordSDK(config.clientId)
  await step('conexão com o Discord',
    Promise.race([sdk.ready(), new Promise((_, reject) => window.setTimeout(() => reject(Error('timeout')), 15000))]))
  const { code } = await step('autorização', sdk.commands.authorize({
    client_id: config.clientId, response_type: 'code', scope: ['identify'], prompt: 'none',
  }))
  const response = await step('troca do código', fetch('/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
  }))
  if (!response.ok) throw new StepError('troca do código', `HTTP ${response.status}`)
  const { accessToken } = await response.json()
  await step('autenticação', sdk.commands.authenticate({ access_token: accessToken }))
  if (sdk.guildId) invite = async () => { await sdk.commands.openInviteDialog() }
  return { instanceId: sdk.instanceId, accessToken }
}

function play(config: Config, credentials: Credentials) {
  let state: State | undefined
  let error = ''
  let connected = false
  let socket: WebSocket
  let retries = 0
  let denied = false
  // The median of the last pings drives the latency shown to everyone and the round clock.
  const samples: number[] = []
  let latency: number | null = null
  const send = (action: Action) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(action))
  }
  const ping = () => {
    if (connected) send({ type: 'ping', t: performance.now(), ...(latency === null ? {} : { rtt: latency }) })
  }
  window.setInterval(ping, 2000)
  function render() {
    if (state) root.render(<App {...{ state, send, invite, error, connected, latency, countries: config.countries }} />)
  }
  function connect() {
    const url = new URL('/api/ws', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(url)
    socket.onopen = () => socket.send(JSON.stringify(credentials))
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      switch (message.type) {
        case 'denied':
          denied = true
          if (config.mode === 'browser') sessionStorage.removeItem('session')
          status(message.message, config.mode === 'discord')
          return
        case 'session':
          sessionStorage.session = message.token
          credentials = { resume: message.token }
          return
        case 'state':
          // Warm up the map during the lobby. The map itself offers a retry on failure.
          if (message.phase !== 'menu' && !message.spy && !message.tribunal && !message.codenames && !message.quem && (!state || state.phase === 'menu')) {
            void loadAtlas().catch(() => {})
          }
          if (!connected) window.setTimeout(ping)
          connected = true
          retries = 0
          error = ''
          markReceived(message)
          state = message
          break
        case 'pong': {
          samples.push(performance.now() - message.t)
          if (samples.length > 5) samples.shift()
          latency = Math.round([...samples].sort((a, b) => a - b)[samples.length >> 1])
          break
        }
        case 'error':
          error = message.message
      }
      render()
    }
    socket.onclose = () => {
      if (denied) return
      connected = false
      if (++retries > 7) {
        status('Conexão interrompida. Verifique sua rede e tente de novo.', true)
        return
      }
      if (state) render()
      else status('Reconectando à sala…')
      window.setTimeout(connect, Math.min(8000, 500 * 2 ** retries))
    }
  }
  connect()
}

async function start() {
  status('Entrando na sala…')
  const response = await fetch('/api/config')
  if (!response.ok) throw Error()
  const config: Config = await response.json()
  const credentials = await authorize(config)
  if (credentials) play(config, credentials)
}

start().catch((error) => status('Não foi possível entrar na sala. Verifique o acesso e tente de novo.'
  + (error instanceof StepError ? ` (Falhou na etapa: ${error.message})` : ''), true))
