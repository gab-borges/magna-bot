import L from 'leaflet'

// Keep the last visible tiles scaled under the new ones during zoom. A normal
// non-animated Leaflet view reset clears every tile, even within one zoom level.
export class Streets extends L.TileLayer {
  getEvents() {
    const events = super.getEvents!()
    delete events.viewprereset
    return events
  }

  protected createTile(coords: L.Coords, done: L.DoneCallback) {
    const image = new Image()
    image.alt = ''
    image.referrerPolicy = 'origin'
    image.onload = () => done(undefined, image)
    image.onerror = () => done(new Error('Falha ao abrir ruas'), image)
    const url = this.getTileUrl(coords)
    // Don't request intermediate zoom levels on a fast scroll or pinch.
    window.setTimeout(() => {
      if (image.isConnected && coords.z === this._tileZoom) image.src = url
    }, 100)
    return image
  }
}
