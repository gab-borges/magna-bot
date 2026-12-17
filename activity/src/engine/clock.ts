// When each server state arrived. Clocks count down from arrival, not from when a
// screen happens to draw it, so a screen held behind a transition keeps the right time.
const arrivals = new WeakMap<object, number>()

export function markReceived(state: object) {
  arrivals.set(state, performance.now())
}

export function receivedAt(state: object): number {
  let at = arrivals.get(state)
  if (at === undefined) {
    at = performance.now()
    arrivals.set(state, at)
  }
  return at
}
