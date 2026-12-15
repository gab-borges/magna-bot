// Render real round fragments with synthetic messages, without connecting to Discord.
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({
  root: import.meta.dirname,
  configFile: false, server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true },
})
try {
  const { default: QuemChat } = await server.ssrLoadModule('/src/QuemChat.tsx')
  const people = new Map([['a', { id: 'a', name: 'Ana' }], ['b', { id: 'b', name: 'Bia' }]])
  const render = round => renderToStaticMarkup(createElement(QuemChat, { people, round, onZoom() {} }))
  const quote = { quote: 'eu estava no mudo?', level: 'normal' }
  const context = lines => ({ level: 1, levels: 2, lines })
  const hidden = render({ ...quote, topic: '#geral', year: 2021, context: context([
    { offset: -2, who: 'b', text: '@Caio já chegou?', media: [{ kind: 'image', src: '/api/media/file', spoiler: true }] },
    { offset: -1, who: null, text: 'bom dia' },
  ]) })
  assert.equal(hidden.match(/Alguém da WG/g).length, 2)
  assert.doesNotMatch(hidden, /Ana|geral|2021|<time|qd-story|Ampliar/)
  assert.match(hidden, /qd-mention">@Caio/)
  assert.match(hidden, /Spoiler/)

  const at = new Date(2021, 7, 2, 15, 30).getTime() / 1000
  const revealed = render({ ...quote, topic: '#geral', at, author: 'a', context: context([
    { offset: -2, who: 'b', text: 'entrei na call', at: at - 20 },
    { offset: -1, who: 'b', text: 'e aí?', at: at - 10 },
    { offset: 1, who: 'b', text: 'sim!', at: at + 10 },
    { offset: 2, who: 'b', text: '\uE0000\uE001', emoji: [{ name: 'haha', src: '/api/media/haha' }], at: at + 86400 },
  ]) })
  assert.equal(revealed.match(/qd-line joined/g).length, 1)
  assert.equal(revealed.match(/class="qd-date"/g).length, 2)
  assert.match(revealed, /geral.*entrei na call.*e aí\?.*qd-message revealed.*Ana.*15:30.*eu estava no mudo\?.*sim!.*qd-jumbo.*:haha:/)
  const manual = render({ ...quote, author: 'a', gap: 'logo depois', story: [{ who: 'a', text: 'agora foi' }] })
  assert.doesNotMatch(manual, /<time|qd-context-meter/)
  assert.match(manual, /eu estava no mudo\?.*logo depois.*agora foi/)
  console.log('OK: anonymous messages, reveal, grouping, date changes, media and manual stories.')
} finally {
  await server.close()
}
