import { useState } from 'react'
import type { Player } from './types'

export const colors = ['#4D7CE8', '#D1548E', '#1F9E84', '#9A66DF', '#D46B3E', '#2A95B8']

export default function Avatar({ player }: { player: Player }) {
  const [broken, setBroken] = useState(false)
  const color = colors[player.id.charCodeAt(player.id.length - 1) % colors.length]
  return <span className="avatar" aria-hidden style={{ backgroundColor: color }}>
    {player.avatar && !broken
      ? <img src={player.avatar} alt="" onError={() => setBroken(true)} />
      : Array.from(player.name)[0]?.toUpperCase()}
  </span>
}
