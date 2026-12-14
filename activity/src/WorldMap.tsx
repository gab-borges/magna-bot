import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { Minus, Plus, Scan } from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import './map.css'
import atlasUrl from './atlas.geojson?url'
import type { MapProps, Point } from './types'

type Atlas = GeoJSON.FeatureCollection & {
  labels: [number, string, number, number, 'country' | 'city'][]
}

const bounds = L.latLngBounds([-90, -180], [90, 180])
const land = ['#eae5cd', '#f4ebd6', '#d7e4c6', '#dfebda', '#f5e6c8', '#e2e7cc', '#f4f0df']
let atlas: Promise<Atlas> | undefined

export function loadAtlas(): Promise<Atlas> {
  return atlas ??= fetch(atlasUrl).then(response => {
    if (!response.ok) throw Error()
    return response.json()
  }).catch(error => {
    atlas = undefined
    throw error
  })
}

// Labels are sorted by importance. Leave room for the most prominent places
// before adding smaller towns or countries nearby.
function drawLabels(map: L.Map, labels: Atlas['labels'], group: L.LayerGroup) {
  group.clearLayers()
  const viewport = map.getBounds().pad(0.1)
  const boxes: L.Bounds[] = []
  const zoom = map.getZoom()
  for (const [rank, name, lat, lng, kind] of labels) {
    if (rank > zoom + 1.85) break
    if (!viewport.contains([lat, lng])) continue
    const city = kind === 'city'
    if (!city && zoom > rank + 4) continue

    const pos = map.latLngToContainerPoint([lat, lng])
    const left = city ? -4 : -name.length * 4
    const right = city ? 12 + name.length * 6.5 : -left
    const box = L.bounds(pos.add([left, -8]), pos.add([right, 8]))
    if (boxes.some(other => other.intersects(box))) continue
    boxes.push(box)

    const text = document.createElement('span')
    text.textContent = name
    const icon = L.divIcon({ className: 'atlas-' + kind, html: text, iconSize: [0, 0] })
    L.marker([lat, lng], { icon, keyboard: false, interactive: false, zIndexOffset: -2000 })
      .addTo(group)
  }
}

function addAtlas(map: L.Map, data: Atlas) {
  L.geoJSON(data, {
    interactive: false, pane: 'tilePane',
    style(feature) {
      const { color, lake } = feature!.properties
      return {
        fillColor: lake ? '#aed7e6' : land[color - 1] ?? land[0],
        fillOpacity: 1, color: '#8a9e9a', opacity: 0.9, weight: lake ? 0.4 : 0.8,
      }
    },
  }).addTo(map)
  const group = L.layerGroup().addTo(map)
  const render = () => drawLabels(map, data.labels, group)
  map.on('moveend', render)
  render()
}

function frame(map: L.Map, { answer, pins }: MapProps) {
  if (answer) {
    const points = [answer, ...(pins ?? [])]
    map.fitBounds(L.latLngBounds(points), {
      paddingTopLeft: [24, 40], paddingBottomRight: [48, 14], maxZoom: 6, animate: false,
    })
  } else {
    map.fitBounds([[-60, -180], [84, 180]], { animate: false })
  }
}

function marker(point: Point, color: string, name: string, active = false) {
  const pin = document.createElement('span')
  pin.style.backgroundColor = color
  const icon = L.divIcon({ html: pin, className: 'atlas-pin', iconSize: [22, 22], iconAnchor: [11, 25] })
  const marker = L.marker(point, { icon, title: name, interactive: !active, keyboard: !active })
  if (active) return marker
  const label = document.createElement('span')
  label.textContent = name
  return marker.bindTooltip(label, { direction: 'top', offset: [0, -24] })
}

// Split the path at the date line so two Pacific pins don't cross the whole map.
function route(from: Point, to: Point): Point[][] {
  if (Math.abs(from.lng - to.lng) <= 180) return [[from, to]]
  const edge = Math.sign(from.lng) * 180
  const delta = to.lng + 2 * edge - from.lng
  const lat = delta ? from.lat + (to.lat - from.lat) * (edge - from.lng) / delta : from.lat
  return [[from, { lat, lng: edge }], [{ lat, lng: -edge }, to]]
}

export default function WorldMap(props: MapProps) {
  const { point, onSelect, answer, pins } = props
  const container = useRef<HTMLDivElement>(null)
  const ref = useRef<L.Map | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const map = L.map(container.current!, {
      crs: L.CRS.EPSG4326, zoomControl: false, attributionControl: false,
      maxBounds: bounds, maxBoundsViscosity: 1, minZoom: -1.5, maxZoom: 9,
      zoomSnap: 0.25, preferCanvas: true, doubleClickZoom: false,
    })
    ref.current = map
    frame(map, props)
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(container.current!)
    loadAtlas().then(data => {
      if (ref.current === map) addAtlas(map, data)
    }).catch(() => {
      if (ref.current === map) setFailed(true)
    })
    return () => {
      observer.disconnect()
      map.remove()
      ref.current = null
    }
  }, [retry, !!answer])

  useEffect(() => {
    const map = ref.current!
    if (!onSelect || answer) return
    const select = (latlng: L.LatLng) => {
      if (bounds.contains(latlng)) onSelect({ lat: latlng.lat, lng: latlng.lng })
    }
    const click = (event: L.LeafletMouseEvent) => {
      map.getContainer().classList.remove('atlas-keyboard')
      select(event.latlng)
    }
    const enter = (event: L.LeafletKeyboardEvent) => {
      map.getContainer().classList.add('atlas-keyboard')
      if (event.originalEvent.key === 'Enter') select(map.getCenter())
    }
    map.on('click', click).on('keydown', enter)
    return () => { map.off('click', click).off('keydown', enter) }
  }, [onSelect, answer, retry])

  useEffect(() => {
    const group = L.layerGroup().addTo(ref.current!)
    if (answer) {
      for (const pin of pins ?? []) {
        L.polyline(route(pin, answer), {
          color: pin.color, weight: 2, dashArray: '5 5', interactive: false,
        }).addTo(group)
        marker(pin, pin.color, pin.name).addTo(group)
      }
      marker(answer, '#ff8752', 'Local da foto').setZIndexOffset(1000).addTo(group)
    } else if (point) {
      marker(point, '#196de6', 'Seu palpite', true).addTo(group)
      if (!ref.current!.getBounds().contains(point)) ref.current!.panTo(point)
    }
    return () => { group.remove() }
  }, [point, answer, pins, retry])

  return (
    <div className="world-map">
      <div ref={container} className={onSelect ? 'atlas selectable' : 'atlas'}
           role="region" aria-label={onSelect ? 'Mapa. Clique ou use as setas e Enter para marcar.' : 'Mapa da resposta'} />
      <div className="atlas-tools">
        <button type="button" aria-label="Aproximar" onClick={() => ref.current?.zoomIn()}><Plus /></button>
        <button type="button" aria-label="Afastar" onClick={() => ref.current?.zoomOut()}><Minus /></button>
        <button type="button" aria-label="Reenquadrar mapa" onClick={() => frame(ref.current!, props)}><Scan /></button>
      </div>
      {failed && <button type="button" className="atlas-retry" onClick={() => {
        setFailed(false)
        setRetry(retry + 1)
      }}>Falha ao abrir o mapa. Tentar de novo</button>}
    </div>
  )
}
