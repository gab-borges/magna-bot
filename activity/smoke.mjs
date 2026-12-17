// With the local demo running, exercise two independent browsers and a reconnect.
import assert from 'node:assert/strict'
import { testInfiltrado } from './infiltrado-test.mjs'
import { testTribunal } from './tribunal-test.mjs'
import { testCodenames } from './codenames-test.mjs'
import { testQuemDisse } from './quemdisse-test.mjs'
import { testEmbedded } from './embedded-test.mjs'
import { checkBoard, mockStreets, refinePoint } from './board-test.mjs'
import { chromium } from 'playwright-core'

if (process.env.GITHUB_ACTIONS !== 'true' || !process.env.CHROMIUM) {
  throw new Error('Teste visual restrito ao GitHub Actions. Nenhum navegador foi iniciado.')
}
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM })
const errors = []
const pages = []
async function player(name, width, height) {
  const page = await browser.newPage({ viewport: { width, height } })
  pages.push([name, page])
  page.setDefaultTimeout(20000)
  page.on('response', r => { if (r.status() >= 400) console.error(r.status(), r.url()) })
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 100)) })
  await mockStreets(page)
  await page.goto('http://127.0.0.1:8787/?nome=' + name)
  await page.locator('main.game-menu, main.lobby').waitFor()
  return page
}
async function snapshot(page, name) {
  if (!process.env.PREVIEW_DIR) return
  await page.waitForTimeout(500)
  await page.screenshot({path: process.env.PREVIEW_DIR + '/' + name + '.png', fullPage: true})
}
async function pin(page) {
  await page.locator('.leaflet-container canvas').first().waitFor()
  await page.locator('.leaflet-container').click()
  await page.getByText('Confirmar palpite').click()
}
// The host's "Encerrar a partida?" dialog keeps both buttons inside it, with no horizontal scrolling.
async function checkStopDialog(page) {
  const original = page.viewportSize()
  await page.getByRole('button', {name: 'Encerrar partida', exact: true}).click()
  const dialog = page.locator('dialog[open]')
  await dialog.getByRole('button', {name: 'Encerrar', exact: true}).waitFor()
  for (const [width, height] of [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]) {
    await page.setViewportSize({width, height})
    const problem = await dialog.evaluate(el => {
      if (el.scrollWidth > el.clientWidth) return 'horizontal overflow (' + el.scrollWidth + ' > ' + el.clientWidth + ')'
      const box = el.getBoundingClientRect()
      for (const button of el.querySelectorAll('.actions button')) {
        const rect = button.getBoundingClientRect()
        if (rect.left < box.left - 1 || rect.right > box.right + 1) return 'button outside the dialog: ' + button.textContent
      }
      return null
    })
    assert.equal(problem, null, 'Stop dialog at ' + width + 'x' + height + ': ' + problem)
  }
  await page.setViewportSize(original)
  await dialog.getByRole('button', {name: 'Cancelar'}).click()
  await dialog.waitFor({state: 'detached'})
}
try {
  await testEmbedded(browser)
  const host = await player('Bia', 1280, 800)
  const guest = await player('Ana', 390, 844)
  await host.getByText('2 pessoas na sala').waitFor()
  await guest.getByText('Vote no próximo jogo').waitFor()
  await guest.locator('.menu-leader', { hasText: 'Bia' }).waitFor()
  await guest.getByRole('button', {name: 'TimeGuessr', exact: true}).click()
  await host.locator('.game-tile.timeguessr .tile-votes .avatar').waitFor()
  await host.locator('.game-tile.timeguessr .tile-art img[src="/timeguessr-banner.webp"]').evaluate(img => img.decode())
  await snapshot(host, 'menu')
  await snapshot(guest, 'menu-celular')
  await host.getByRole('button', {name: 'TimeGuessr', exact: true}).click()
  await guest.getByText('Seleção de fotos').waitFor()
  await host.locator('.tg-art[src="/timeguessr-banner.webp"]').evaluate(img => img.decode())
  await host.getByRole('button', { name: 'Opções' }).first().click()
  await host.getByRole('dialog', { name: 'Opções' }).locator('.opt-track strong').waitFor()
  await host.keyboard.press('Escape')
  await host.getByRole('dialog', { name: 'Opções' }).waitFor({ state: 'detached' })
  await host.getByText('Ana', {exact: true}).waitFor()
  await host.getByLabel('rodadas', {exact:true}).fill('1')
  await host.getByLabel('rodadas', {exact:true}).blur()
  await snapshot(host, 'sala')
  await host.getByText('Iniciar partida').click()
  await host.getByRole('button', {name:'Ampliar foto'}).click()
  await host.locator('.photo img').evaluate(el => el.decode())
  assert.ok(await host.locator('.photo img').evaluate(el => el.naturalWidth > 0))
  await host.locator('.tg-era-pill').waitFor()
  await host.locator('.tg-readiness').waitFor()
  await snapshot(host, 'partida')
  await snapshot(guest, 'celular')
  await pin(guest)
  await guest.getByText('Palpite confirmado').waitFor()
  await guest.reload()
  await guest.getByText('Palpite confirmado').waitFor()
  await checkBoard(host)
  await refinePoint(host)
  await host.getByText('Confirmar palpite').click()
  await host.getByText('Ver pódio').waitFor()
  await checkBoard(host)
  await snapshot(host, 'resposta')
  await checkStopDialog(host)
  await host.getByText('Ver pódio').click()
  await host.getByText(/Pronto \(1\/2\)/).waitFor()
  await guest.getByText('Ver pódio').click()
  await guest.getByText('Placar final').waitFor()
  await snapshot(host, 'podio')
  await host.getByText('Jogar de novo').click()
  await host.getByRole('button', {name:'País'}).click()
  await host.getByText('Desafio diário').click()
  await host.getByText('Iniciar partida').click()
  for (const p of [host, guest]) {
    await p.getByLabel('País', {exact:true}).fill('França')
    await p.getByLabel('ano', {exact:true}).fill('1889')
    await p.getByText('Confirmar palpite').click()
  }
  await host.getByText('Ver pódio').waitFor()
  if (!process.env.LIVE) assert.match(await host.locator('body').innerText(), /5\.000/)
  await host.getByText('Ver pódio').click()
  await guest.getByText('Ver pódio').click()
  await host.getByText('Jogar de novo').click()
  await testInfiltrado(host, guest, player)
  await testTribunal(host, guest, player)
  await testCodenames(host, guest, player)
  await testQuemDisse(host, guest, player)
  assert.deepEqual(errors, [])
  console.log('OK: TimeGuessr, Infiltrado, Tribunal da WG, Codenames, Quem disse isso? and Discord embedded menu.')
} catch (error) {
  // Page errors explain most mid-test timeouts; print them before the failure.
  if (errors.length) console.error('Page errors:', errors)
  for (const [name, page] of pages) {
    if (page.isClosed()) continue
    const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 220)).catch(() => '?')
    console.error('Screen of ' + name + ':', text)
  }
  throw error
} finally {
  await browser.close()
}
