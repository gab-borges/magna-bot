import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'

export default function Stepper({ name, value, min, max, step = 1, onChange, unit = '' }: {
  name: string; value: number; min: number; max: number; step?: number; unit?: string
  onChange: (n: number) => void
}) {
  const [input, setInput] = useState<string | null>(null)
  function finish() {
    if (input) onChange(Math.min(max, Math.max(min, +input)))
    setInput(null)
  }
  return <div className="stepper">
    <button type="button" disabled={value <= min} aria-label={'Diminuir ' + name}
      onClick={() => onChange(Math.max(min, value - step))}><Minus /></button>
    <label>
      <input aria-label={name} inputMode="numeric" value={input ?? value} maxLength={String(max).length}
        style={{ width: (unit ? 3 : String(max).length) + 'ch' }}
        onFocus={e => e.target.select()} onChange={e => {
          const text = e.target.value
          if (!/^\d*$/.test(text)) return
          setInput(text)
          if (+text >= min && +text <= max) onChange(+text)
        }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
        onBlur={finish} />
      {unit}
    </label>
    <button type="button" disabled={value >= max} aria-label={'Aumentar ' + name}
      onClick={() => onChange(Math.min(max, value + step))}><Plus /></button>
  </div>
}
