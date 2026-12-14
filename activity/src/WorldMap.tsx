import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { Crosshair, LoaderCircle, Minus, Plus, Scan } from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import './map.css'
import { addAtlas, loadAtlas } from './atlas'
import { Streets } from './Streets'
import type { MapProps, Point } from './types'

const bounds = L.latLngBounds([-85.05113, -180], [85.05113, 180])
const overview = L.latLngBounds([-54, -180], [76, 180])
const streetZoom = 8

function frame(map: L.Map, { answer, pins }: MapProps) {
  if (answer) {
    const points = [answer, ...(pins ?? [])]
    map.fitBounds(L.latLngBounds(points), {
      paddingTopLeft: [28, 65], paddingBottomRight: [56, 22], maxZoom: 7, animate: false,
    })
  } else {
    map.fitBounds(overview, { animate: false })
  }
}

type PinKind = 'player' | 'guess' | 'answer'

function marker(point: Point, color: string, name: string, kind: PinKind = 'player') {
  const active = kind === 'guess'
  const answer = kind === 'answer'
  const size = answer ? 26 : 22
  const pin = document.createElement('span')
  pin.style.backgroundColor = color
  const className = kind === 'player' ? 'atlas-pin' : `atlas-pin atlas-pin-${kind}`
  const icon = L.divIcon({
    html: pin,
    className,
    iconSize: [size, size],
    iconAnchor: [size / 2, answer ? 30 : 25],
  })
  const marker = L.marker(point, { icon, title: name, interactive: !active, keyboard: !active, autoPanOnFocus: false })
  if (active) return marker
  const label = document.createElement('span')
  label.textContent = name
  return marker.bindTooltip(label, { direction: 'top', offset: [0, answer ? -28 : -24] })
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
  const { point, onSelect, answer, pins, mapKey } = props
  const focus = answer ?? point
  const streets = useRef<Streets | null>(null)
  const [detail, setDetail] = useState(false)
  const [tiles, setTiles] = useState<'loading' | 'error' | 'ready'>('ready')
  const container = useRef<HTMLDivElement>(null)
  const ref = useRef<L.Map | null>(null)
  const latest = useRef(props)
  const autoFrame = useRef(true)
  useEffect(() => { latest.current = props }, [props])
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const map = L.map(container.current!, {
      zoomControl: false, attributionControl: false,
      maxBounds: bounds, maxBoundsViscosity: 1, minZoom: -2, maxZoom: mapKey ? 19 : 10, fadeAnimation: false,
      zoomSnap: 0.125, doubleClickZoom: false, zoomAnimation: false,
      wheelDebounceTime: 16, wheelPxPerZoomLevel: 115, trackResize: false,
    })
    ref.current = map
    map.on('dragstart zoomstart', () => { autoFrame.current = false })
    // Follow the window until the player takes control of the view. Zoomed
    // regions stay in place when switching between photo and map.
    const resize = () => {
      const fit = autoFrame.current || (!answer && map.getZoom() === map.getMinZoom())
      map.setMinZoom(-2)
      if (map.getZoom() !== undefined) map.invalidateSize()
      map.setMinZoom(map.getBoundsZoom(overview))
      if (fit) {
        frame(map, latest.current)
        autoFrame.current = true
      } else if (latest.current.point) {
        map.panInside(latest.current.point, {
          paddingTopLeft: [30, 64], paddingBottomRight: [55, 30], animate: false,
        })
      }
    }
    autoFrame.current = true
    setDetail(false)
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container.current!)
    if (mapKey) {
      const layer = new Streets('/api/map/' + mapKey + '/{z}/{x}/{y}.png', {
        minZoom: streetZoom, maxZoom: 19, noWrap: true, keepBuffer: 1,
        updateWhenIdle: false, updateInterval: 150,
      })
      streets.current = layer
      layer.on('loading', () => setTiles('loading'))
      layer.on('tileerror', () => setTiles('error'))
      layer.on('load', () => setTiles(status => status === 'error' ? status : 'ready'))
      map.on('zoom', () => setDetail(Math.round(map.getZoom()) >= streetZoom))
      layer.addTo(map)
    }
    loadAtlas().then(data => {
      if (ref.current === map) addAtlas(map, data)
    }).catch(() => {
      if (ref.current === map) setFailed(true)
    })
    return () => {
      observer.disconnect()
      streets.current = null
      map.remove()
      ref.current = null
    }
  }, [retry, !!answer, mapKey])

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
      if (event.originalEvent.key.startsWith('Arrow')) map.getContainer().classList.add('atlas-keyboard')
      if (event.originalEvent.key === 'Enter') select(map.getCenter())
    }
    map.on('click', click).on('keydown', enter)
    return () => { map.off('click', click).off('keydown', enter) }
  }, [onSelect, answer, retry, mapKey])

  useEffect(() => {
    const group = L.layerGroup().addTo(ref.current!)
    if (answer) {
      for (const pin of pins ?? []) {
        const path = route(pin, answer)
        L.polyline(path, {
          color: '#F5E6C4', weight: 4.25, opacity: 0.42, dashArray: '6 5', lineCap: 'round', interactive: false,
        }).addTo(group)
        L.polyline(path, {
          color: pin.color, weight: 2.25, opacity: 0.92, dashArray: '6 5', lineCap: 'round', interactive: false,
        }).addTo(group)
        marker(pin, pin.color, pin.name).addTo(group)
      }
      marker(answer, '#C33A34', 'Local da foto', 'answer').setZIndexOffset(1000).addTo(group)
    } else if (point) {
      marker(point, '#4D74E6', 'Seu palpite', 'guess').addTo(group)
      if (!ref.current!.getBounds().contains(point)) ref.current!.panTo(point)
    }
    return () => { group.remove() }
  }, [point, answer, pins, retry, mapKey])

  return (
    <div className="world-map">
      <div ref={container} className={onSelect ? 'atlas selectable' : 'atlas'}
           role="region" aria-label={onSelect ? 'Mapa. Clique ou use as setas e Enter para marcar.' : 'Mapa da resposta'} />
      {mapKey && focus && <button type="button" className="map-focus"
        onClick={() => {
          const map = ref.current!
          map.setView(focus, Math.max(map.getZoom(), 16), { animate: false })
        }}><Crosshair /> {answer ? 'Ver local' : 'Refinar ponto'}</button>}
      {detail && <>
        <a className="map-credit" href="https://www.openstreetmap.org/copyright"
          target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
        {tiles === 'loading' && <span className="map-loading" role="status" aria-label="Carregando ruas"><LoaderCircle /></span>}
        {tiles === 'error' && <button className="map-loading" type="button" onClick={() => {
          setTiles('loading')
          streets.current?.redraw()
        }}>Recarregar ruas</button>}
      </>}
      <div className="atlas-tools">
        <button type="button" aria-label="Aproximar" onClick={() => ref.current?.zoomIn()}><Plus /></button>
        <button type="button" aria-label="Afastar" onClick={() => ref.current?.zoomOut()}><Minus /></button>
        <button type="button" aria-label="Reenquadrar mapa" title="Reenquadrar mapa" onClick={() => {
          frame(ref.current!, props)
          autoFrame.current = true
        }}><Scan /></button>
      </div>
      {failed && <button type="button" className="atlas-retry" onClick={() => {
        setFailed(false)
        setRetry(retry + 1)
      }}>Falha ao abrir o mapa. Tentar de novo</button>}
    </div>
  )
}
