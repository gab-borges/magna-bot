import L from 'leaflet'
import atlasUrl from './atlas.geojson?url'

type Atlas = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, { lake?: boolean; color?: number }> & {
  labels: [number, string, number, number, 'country' | 'city'][]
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
  const labels = data.labels.map(([rank, name, lat, lng, kind]) =>
    ({ rank, name, city: kind === 'city', ...project(lng, lat) }))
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

// The data is ordered by importance. Reserve space for larger places first.
function labels(ctx: CanvasRenderingContext2D, data: Prepared, zoom: number,
                scale: number, origin: L.Point, width: number, height: number) {
  const occupied: { x: number; y: number; end: number }[] = []
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.lineWidth = 3.2
  ctx.strokeStyle = '#f2e7cee0'
  ctx.fillStyle = '#0f2033'
  ctx.textBaseline = 'middle'
  for (const label of data.labels) {
    const { rank, name, city } = label
    if (rank > zoom + 1) break
    if (!city && zoom > rank + 4) continue
    const x = Math.round(label.x * scale - origin.x)
    const y = Math.round(label.y * scale - origin.y)
    if (x < 0 || y < 0 || x > width || y > height) continue
    const text = city ? name : name.toUpperCase()
    ctx.font = city ? '600 11.5px system-ui, sans-serif' : '700 10px system-ui, sans-serif'
    const length = ctx.measureText(text).width
    const start = city ? x + 6 : x - length / 2
    const left = city ? x - 4 : start
    const end = start + length + 6
    if (occupied.some(box => Math.abs(box.y - y) < 18 && left < box.end && end > box.x)) continue
    occupied.push({ x: left, y, end })
    if (city) {
      ctx.beginPath()
      ctx.arc(x, y, 2.2, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fill()
    }
    ctx.strokeText(text, start, y)
    ctx.fillText(text, start, y)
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
