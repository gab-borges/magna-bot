import assert from 'node:assert/strict'

// The offline demo has no map key. Supply one only in this browser and
// intercept all requests locally, including after a player reconnects.
export async function mockStreets(page) {
  await page.routeWebSocket('**/api/ws', client => {
    const server = client.connectToServer()
    server.onMessage(message => {
      const data = JSON.parse(message)
      if (data.type === 'state') data.mapKey = 'fixture'
      client.send(JSON.stringify(data))
    })
  })
  await page.route('**/api/map/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="ivory"/></svg>',
  }))
}

export async function checkBoard(page) {
  const original = page.viewportSize()
  for (const [width, height] of [[2156, 1080], [960, 420], [840, 360], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const fits = await page.evaluate(() => {
      const root = document.documentElement
      const button = document.querySelector('.board .primary').getBoundingClientRect()
      const map = document.querySelector('.atlas').getBoundingClientRect()
      return root.scrollHeight <= innerHeight && root.scrollWidth <= innerWidth &&
        button.bottom <= innerHeight && map.height >= 100 && map.width > 0
    })
    assert.ok(fits, 'Board overflow at ' + width + 'x' + height)
  }
  await page.setViewportSize(original)
}

export async function refinePoint(page) {
  const map = page.locator('.atlas')
  const before = await map.boundingBox()
  await page.getByRole('button', { name: 'Ampliar mapa' }).click()
  const after = await map.boundingBox()
  assert.ok(after.width * after.height > before.width * before.height)
  await map.click()
  await page.getByRole('button', { name: 'Refinar ponto' }).click()
  const tile = page.locator('img.leaflet-tile-loaded[src*="/16/"]').first()
  await tile.waitFor()
  assert.equal(await tile.evaluate(el => el.naturalWidth), 256)
  await map.click({ position: { x: 120, y: 120 } })
  const coords = await page.locator('.location small').innerText()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Ampliar mapa' }).waitFor()
  assert.equal(await page.locator('.location small').innerText(), coords)
  await page.locator('.atlas-pin').waitFor()
}
