// Simulate the Discord parent frame, leaving the actual Embedded App SDK and
// React app unmodified. The network stays local. No Discord credentials required.
import assert from 'node:assert/strict'

export async function testEmbedded(browser, base = 'http://127.0.0.1:8787') {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const messages = []
  let exchange
  await page.route('**/api/config', route => route.fulfill({
    json: { mode: 'discord', clientId: '123', countries: ['Brasil'] },
  }))
  await page.route('**/api/token', route => {
    exchange = route.request().postDataJSON()
    return route.fulfill({ json: { accessToken: 'test-access' } })
  })
  // Inspect only the first frame. In this test the demo server supplies the lobby.
  page.on('websocket', ws => {
    ws.on('framesent', frame => messages.push(JSON.parse(frame.payload)))
  })
  await page.route(base + '/call', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Call</title><body></body>',
  }))
  await page.goto(base + '/call')
  await page.evaluate(() => {
    window.calls = []
    const frame = document.createElement('iframe')
    window.addEventListener('message', event => {
      if (event.source !== frame.contentWindow || !Array.isArray(event.data)) return
      const [op, request] = event.data
      const { cmd, nonce, args } = request
      window.calls.push(op === 0 ? request.client_id : cmd)
      if (op === 0) {
        event.source.postMessage([1, { cmd: 'DISPATCH', evt: 'READY', nonce: null, data: {
          v: 1, config: { environment: 'test', api_endpoint: location.origin },
        }}], event.origin)
        return
      }
      let data
      if (cmd === 'AUTHORIZE' && args.client_id === '123' && args.scope.join() === 'identify') {
        data = { code: 'test-code' }
      } else if (cmd === 'AUTHENTICATE' && args.access_token === 'test-access') {
        data = {
          access_token: args.access_token, scopes: ['identify'], expires: '2030-01-01',
          application: { id: '123', name: 'Magna', description: '' },
          user: { id: '456', username: 'Teste', discriminator: '0', public_flags: 0 },
        }
      } else if (cmd === 'OPEN_INVITE_DIALOG') {
        data = {}
      } else return
      event.source.postMessage([1, { cmd, nonce, evt: null, data }], event.origin)
    })
    frame.src = '/?frame_id=f1&platform=desktop&instance_id=i-123-gc-45-67&guild_id=45&channel_id=67'
    frame.width = 960
    frame.height = 600
    document.body.appendChild(frame)
  })
  const menu = page.frameLocator('iframe').locator('.game-menu')
  await menu.getByRole('heading', { name: 'Magna Games' }).waitFor()
  for (const [width, height] of [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]) {
    await page.locator('iframe').evaluate((frame, size) => Object.assign(frame, size), {width, height})
    const fits = await menu.evaluate(async root => {
      await document.fonts.ready
      await Promise.all([...root.querySelectorAll('img')].map(img => img.decode().catch(error => { if (img.isConnected) throw error })))
      const games = [...root.querySelectorAll('.game-tile')]
      return document.documentElement.scrollWidth <= innerWidth && games.length === 5 &&
        games.every(game => {
          const box = game.getBoundingClientRect()
          return box.width > 0 && box.top >= 0 && box.bottom <= innerHeight &&
            game.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        })
    })
    assert.ok(fits, 'Game menu overflow at ' + width + 'x' + height)
  }
  await page.frameLocator('iframe').getByText('Convidar pelo Discord').click()
  await page.waitForFunction(() => window.calls.includes('OPEN_INVITE_DIALOG'))
  assert.deepEqual((await page.evaluate(() => window.calls)).slice(0, 3), ['123', 'AUTHORIZE', 'AUTHENTICATE'])
  assert.equal(exchange.code, 'test-code')
  assert.deepEqual(messages[0], { instanceId: 'i-123-gc-45-67', accessToken: 'test-access' })
  await page.close()
  console.log('OK: SDK handshake, authorize, token, authenticate and room inside simulated Discord frame.')
}
