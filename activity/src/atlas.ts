import L from 'leaflet'
import atlasUrl from './atlas.geojson?url'

type Kind = 'country' | 'capital' | 'city'

// [rank, name, lat, lng, kind, population class from 0 to 3]
type Atlas = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { lake?: boolean; color?: number }> & {
  labels: [number, string, number, number, Kind, number][]
}

const land = ['#d4c5a6', '#ddd0b3', '#c1ceae', '#cbd6b8', '#d8bf92', '#ccc7a8', '#d6cdb1']
const water = '#183b56'
const landStroke = '#5d6c65'
const lakeStroke = '#3f6372'

// Project once in the same coordinates as street tiles at zoom zero.
// Subsequent zooms only change the canvas transform.
function project(lng: number, lat: number) {
  return L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lng), 0)
}

function prepare(data: Atlas) {
  const shapes = data.features.flatMap(({ geometry, properties }) => {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    const lake = !!properties.lake
    const fill = lake ? water : land[(properties.color ?? 1) - 1] ?? land[0]
    return polygons.map(polygon => {
      const path = new Path2D()
      let left = 256, top = 256, right = 0, bottom = 0
      for (const ring of polygon) {
        for (const [index, [lng, lat]] of ring.entries()) {
          const { x, y } = project(lng, lat)
          left = Math.min(left, x)
          right = Math.max(right, x)
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
          if (index) path.lineTo(x, y)
          else path.moveTo(x, y)
        }
        path.closePath()
      }
      return { path, fill, lake, left, top, right, bottom }
    })
  })
  const labels = data.labels.map(([rank, name, lat, lng, kind, size]) =>
    ({ rank, name, kind, size, ...project(lng, lat) }))
  return { shapes, labels }
}

type Prepared = ReturnType<typeof prepare>
let atlas: Promise<Prepared> | undefined

export function loadAtlas() {
  return atlas ??= fetch(atlasUrl).then(response => {
    if (!response.ok) throw Error()
    return response.json()
  }).then(prepare).catch(error => {
    atlas = undefined
    throw error
  })
}

const halo = '#f2e7cee0'
const ink = '#0f2033'
const capitalInk = '#7a1712'
const capitalMark = '#b8281d'
const family = 'system-ui, sans-serif'
// Larger cities get a larger dot and type, so the big ones stand out.
const cities = [
  { weight: 500, size: 11, dot: 1.8, color: '#2b3a4a' },
  { weight: 600, size: 11.5, dot: 2.3, color: ink },
  { weight: 650, size: 12.5, dot: 2.9, color: ink },
  { weight: 700, size: 13.5, dot: 3.5, color: ink },
]
const capitals = [
  { weight: 700, size: 11.5, star: 4.5 },
  { weight: 700, size: 12, star: 5 },
  { weight: 700, size: 12.5, star: 5.5 },
  { weight: 750, size: 13.5, star: 6 },
]

type Box = { left: number; top: number; right: number; bottom: number }

function free(occupied: Box[], box: Box) {
  return !occupied.some(other => box.left < other.right && box.right > other.left &&
                                 box.top < other.bottom && box.bottom > other.top)
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath()
  for (let point = 0; point < 10; point++) {
    const length = point % 2 ? radius * .45 : radius
    const angle = -Math.PI / 2 + point * Math.PI / 5
    ctx.lineTo(x + length * Math.cos(angle), y + length * Math.sin(angle))
  }
  ctx.closePath()
}

type Label = Prepared['labels'][number]

// Capitals and the largest cities claim their space before other cities, the
// more populous ones first. Zoomed out, the large countries' names orient the
// player and go before them; closer in, every country name moves around the
// capitals instead. Each name tries a few positions before giving up.
function labels(ctx: CanvasRenderingContext2D, data: Prepared, zoom: number,
                scale: number, origin: L.Point, width: number, height: number) {
  const shown = data.labels.filter(label => label.rank <= zoom + 1)
  const first = (label: Label) => label.kind === 'capital' || label.size === 3
  const large = zoom < 3 ? 2 : 0
  const countries = shown.filter(label => label.kind === 'country')
  const important = shown.filter(first).sort((a, b) => a.rank - b.rank || b.size - a.size)
  const order = [
    ...countries.filter(label => label.rank <= large),
    ...important,
    ...countries.filter(label => label.rank > large),
    ...shown.filter(label => label.kind === 'city' && !first(label)),
  ]
  // Zoomed out, cities keep a distance from each other, so only the most
  // important place of each region shows. The distance fades as you zoom in.
  const gap = Math.max(0, 12 * (5.5 - zoom))
  const marks: { x: number; y: number }[] = []
  const occupied: Box[] = []
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.textBaseline = 'middle'
  for (const { rank, name, kind, size, ...label } of order) {
    const country = kind === 'country'
    const capital = kind === 'capital'
    if (country && zoom > rank + 4) continue
    const x = Math.round(label.x * scale - origin.x)
    const y = Math.round(label.y * scale - origin.y)
    if (x < 0 || y < 0 || x > width || y > height) continue
    const text = country ? name.toUpperCase() : name
    const city = cities[size] ?? cities[0]
    const style = country ? { weight: 700, size: 10 } : capital ? capitals[size] ?? capitals[0] : city
    ctx.font = `${style.weight} ${style.size}px ${family}`
    const length = ctx.measureText(text).width
    const half = style.size / 2 + 3
    const mark = country ? 0 : capital ? capitals[size]?.star ?? 5 : city.dot
    const dot = { left: x - mark - 2, top: y - mark - 2, right: x + mark + 2, bottom: y + mark + 2 }
    if (!country && !free(occupied, dot)) continue
    if (!country && gap && marks.some(other => Math.hypot(other.x - x, other.y - y) < gap)) continue
    const around = mark + half + 1
    const spots: [number, number][] = country
      ? [0, -13, 13, -24, 24].map(shift => [x - length / 2, y + shift] as [number, number])
      : [[x + mark + 4, y], [x - mark - 4 - length, y],
         [x - length / 2, y - around], [x - length / 2, y + around]]
    const spot = spots.map(([left, middle]) =>
      ({ left: left - 3, top: middle - half, right: left + length + 3, bottom: middle + half }))
      .find(box => free(occupied, box))
    if (!spot) continue
    occupied.push(spot)
    if (!country) {
      occupied.push(dot)
      marks.push({ x, y })
    }
    ctx.strokeStyle = halo
    if (capital) {
      star(ctx, x, y, mark)
      ctx.lineWidth = 2.6
      ctx.stroke()
      ctx.fillStyle = capitalMark
      ctx.fill()
    } else if (!country) {
      ctx.beginPath()
      ctx.arc(x, y, mark, 0, Math.PI * 2)
      ctx.lineWidth = 2.4
      ctx.stroke()
      ctx.fillStyle = city.color
      ctx.fill()
    }
    ctx.lineWidth = capital ? 3.6 : 3.2
    ctx.fillStyle = country ? ink : capital ? capitalInk : city.color
    const textX = spot.left + 3
    const textY = (spot.top + spot.bottom) / 2
    ctx.strokeText(text, textX, textY)
    ctx.fillText(text, textX, textY)
  }
}

export function addAtlas(map: L.Map, data: Prepared) {
  const canvas = L.DomUtil.create('canvas', 'atlas-land', map.getPanes().tilePane)
  const ctx = canvas.getContext('2d')!
  // Leaflet translates the pane on drag. Paint beyond the edges and only
  // replenish the buffer as we approach it, including during long drags.
  const pad = 112
  let painted: L.Bounds | undefined
  let zoom: number
  function render() {
    const view = map.getPixelBounds()
    if (!painted || zoom !== map.getZoom() || !painted.contains(view)) {
      zoom = map.getZoom()
      const origin = view.getTopLeft().subtract([pad, pad])
      painted = L.bounds(origin, view.getBottomRight().add([pad, pad]))
      const { x: width, y: height } = painted.getSize()
      const ratio = Math.min(devicePixelRatio, 2)
      canvas.width = width * ratio
      canvas.height = height * ratio
      canvas.style.width = width + 'px'
      canvas.style.height = height + 'px'
      const scale = 2 ** zoom
      ctx.scale(ratio, ratio)
      ctx.save()
      ctx.translate(-origin.x, -origin.y)
      ctx.scale(scale, scale)
      ctx.lineWidth = Math.min(1, 0.65 + zoom * .09) / scale
      ctx.lineJoin = 'round'
      for (const { path, fill, lake, left, top, right, bottom } of data.shapes) {
        if (right * scale < origin.x || left * scale > origin.x + width ||
            bottom * scale < origin.y || top * scale > origin.y + height ||
            Math.max(right - left, bottom - top) * scale < .8) continue
        ctx.fillStyle = fill
        ctx.strokeStyle = lake ? lakeStroke : landStroke
        ctx.fill(path, 'evenodd')
        ctx.stroke(path)
      }
      ctx.restore()
      labels(ctx, data, zoom, scale, origin, width, height)
    }
    L.DomUtil.setPosition(canvas, painted.getTopLeft().subtract(map.getPixelOrigin()))
  }
  map.on('move', render)
  render()
}
