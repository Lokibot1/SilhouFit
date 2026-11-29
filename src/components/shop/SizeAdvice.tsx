import type { ReactNode } from 'react'
import type { FitWarning } from '../../utils/arFit'
import { AlertIcon, CheckIcon } from '../form/icons'

interface SizeAdviceProps {
  /** The size that suits the user's measurements, or null when none does. */
  recommended: string | null
  selected: string | undefined
  warning: FitWarning | null
  /** Every size of the piece is too tight for the user's measurements. */
  noMatch: boolean
}

const LINE = 'font-kral-mono min-h-6 text-base text-kral-fg tabular-nums'
const ease = (cm: number) => `${cm > 0 ? '+' : ''}${cm.toFixed(1)} cm`
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0])

interface FitWarningLineProps {
  warning: FitWarning | null
  selected: string | undefined
  recommended: string | null
  id?: string
  className?: string
  /** Shown in the same line while there is no warning. */
  fallback?: ReactNode
}

/** The live-region line that says the chosen size may be too tight or too large, and offers the recommended size. Empty without a warning. */
export function FitWarningLine({ warning, selected, recommended, id, className = '', fallback }: FitWarningLineProps) {
  const where = warning?.regions ?? []
  const retry = recommended && warning ? ` Try ${recommended}, the size recommended for you.` : ''
  return (
    <p id={id} role="status" aria-live="polite" className={`${LINE} flex items-start gap-2 ${className}`}>
      {!warning && fallback}
      {warning && (
        <>
          <AlertIcon size={16} className="mt-1 shrink-0 text-kral-red-ink" />
          <span className="font-bold">
            {warning.kind === 'tight'
              ? `Size ${selected} may be too tight at the ${list(where)} (${where[0]} ${ease(warning.easeCm)}).${retry}`
              : `Size ${selected} may be too large for you (${where[0]} ${ease(warning.easeCm)} of room).${retry}`}
          </span>
        </>
      )}
    </p>
  )
}

/** The size recommendation for the user's measurements, and a warning when the chosen size may be too tight or too large. A bordered box, so it stands out from the size chips; the border turns red while there is a warning. */
export function SizeAdvice({ recommended, selected, warning, noMatch }: SizeAdviceProps) {
  return (
    <div className={`mt-3 border-2 p-3 transition-colors duration-200 ${warning || noMatch ? 'border-kral-red-ink' : 'border-kral-fg'}`}>
      <p className={`${LINE} flex items-start gap-2`}>
        {noMatch ? (
          <>
            <AlertIcon size={16} className="mt-1 shrink-0 text-kral-red-ink" />
            <span className="font-bold">Every size of this piece is likely too tight for your measurements. Check your measurements or the size guide.</span>
          </>
        ) : recommended ? (
          <>
            <CheckIcon size={16} className="mt-1 shrink-0" />
            <span>
              Recommended for your measurements: <strong className="text-lg font-extrabold">{recommended}</strong>
            </span>
          </>
        ) : (
          "We can't recommend a size from your saved measurements yet. Add your chest measurement to get one."
        )}
      </p>
      <FitWarningLine warning={warning} selected={selected} recommended={recommended} />
    </div>
  )
}
