import { Link } from 'react-router-dom'
import type { Entered } from '../body-setup/measurements'
import { fitMatch, LEVELS, type Fit, type FitLevel, type FitPreference, type FitRegion, type FitWarning } from '../../utils/arFit'
import { AlertIcon, CheckIcon, PencilIcon } from '../form/icons'
import { FitWarningLine } from './SizeAdvice'

export const FIT_HEADING_ID = 'size-fit-heading'
export const FIT_WARNING_ID = 'size-fit-warning'

interface SizeFitCardProps {
  /** The size that suits the user's measurements, or null when none does. */
  recommended: string | null
  selected: string | undefined
  /** How the selected size (the recommended one when none is selected) fits; null when nothing is compared. */
  fit: Fit | null
  warning: FitWarning | null
  /** Every size of the piece is too tight for the user's measurements. */
  noMatch: boolean
  entered: Entered
  pref: FitPreference
  onPref: (pref: FitPreference) => void
}

const PREFS: { value: FitPreference; label: string }[] = [
  { value: 'snug', label: 'Snug' },
  { value: 'true', label: 'True to fit' },
  { value: 'baggy', label: 'Baggy' },
]
const REGIONS: { region: FitRegion; label: string }[] = [
  { region: 'chest', label: 'Chest' },
  { region: 'waist', label: 'Waist' },
  { region: 'hips', label: 'Hips' },
  { region: 'shoulders', label: 'Shoulders' },
  { region: 'sleeve', label: 'Sleeve' },
  { region: 'inseam', label: 'Inseam' },
]
const VERDICT: Record<FitLevel, string> = { 'too-tight': 'Tight', fitted: 'Snug', regular: 'Ideal', loose: 'Relaxed', oversized: 'Full' }
const OVERALL: Record<FitLevel, string> = {
  'too-tight': 'Tight in places',
  fitted: 'Close to the body',
  regular: 'Room to move',
  loose: 'Relaxed drape',
  oversized: 'Roomy, oversized',
}
const TEXT = 'font-kral-mono text-base text-kral-fg md:text-sm'
const BOX = 'mt-3 border p-3 transition-colors duration-200'
const LINK =
  'kral-focus font-kral-mono flex min-h-11 w-fit shrink-0 cursor-pointer items-center gap-1.5 text-base font-medium text-kral-fg underline decoration-1 underline-offset-4 hover:decoration-kral-red-ink md:min-h-7 md:pointer-coarse:min-h-11 md:text-sm'
const PREF_OPTION =
  'kral-focus font-kral-mono flex min-h-11 cursor-pointer items-center border border-transparent px-1.5 text-xs whitespace-nowrap text-kral-muted transition-colors duration-150 hover:text-kral-fg data-[checked=true]:border-kral-fg data-[checked=true]:bg-kral-fg/10 data-[checked=true]:font-medium data-[checked=true]:text-kral-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-kral-red-ink md:min-h-7 md:pointer-coarse:min-h-11'
// Below sm the bar takes its own full-width line under the label and value.
const ROW = 'grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-1 sm:grid-cols-[5.5rem_1fr_9rem]'
// Non-breaking spaces keep a number with its unit when the profile line wraps.
const NB = ' '
const cm = (n: number) => `${Number(n.toFixed(1))}${NB}cm`

function profileLine(entered: Entered) {
  const girth = entered.chest !== undefined ? ([entered.chest, 'chest'] as const) : entered.waist !== undefined ? ([entered.waist, 'waist'] as const) : null
  const parts = [
    entered.height !== undefined && cm(entered.height),
    entered.weight !== undefined && `${Number(entered.weight.toFixed(1))}${NB}kg`,
    girth && `${cm(girth[0])}${NB}${girth[1]}`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** The size recommendation as a compact card: the recommended size with its match, the user's measurements and fit preference, and how the shown size fits region by region. */
export function SizeFitCard({ recommended, selected, fit, warning, noMatch, entered, pref, onPref }: SizeFitCardProps) {
  const shown = selected ?? recommended
  const regions = REGIONS.filter(({ region }) => fit?.regions[region] && entered[region] !== undefined)
  const match = fit && regions.length > 0 ? fitMatch(fit, pref) : null
  const tight = fit?.overall === 'too-tight'
  const profile = profileLine(entered)
  return (
    <div className={`${BOX} ${warning || noMatch ? 'border-2 border-kral-red-ink' : 'border-kral-rule'}`}>
      <div className="flex items-start justify-between gap-x-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h3 id={FIT_HEADING_ID} className={`${TEXT} flex min-h-6 items-start gap-2 font-bold`}>
            {noMatch ? (
              <>
                <AlertIcon size={16} className="mt-1 shrink-0 text-kral-red-ink" />
                <span>Every size of this piece is likely too tight for your measurements. Check your measurements or the size guide.</span>
              </>
            ) : recommended ? (
              <>
                <CheckIcon size={16} className="mt-1 shrink-0" />
                <span>Recommended: Size {recommended}</span>
              </>
            ) : (
              <span>We can&apos;t recommend a size from your saved measurements yet. Add your chest measurement to get one.</span>
            )}
          </h3>
          {match !== null && (
            <span className={`font-kral-mono px-2 text-base font-bold uppercase tabular-nums md:text-xs md:leading-6 ${tight ? 'bg-kral-red-ink/15 text-kral-red-ink' : 'bg-success/15 text-success'}`}>{match}% match</span>
          )}
        </div>
        <Link to="/profile/measurements" aria-label="Edit measurements" className={LINK}>
          <PencilIcon size={16} />
          Edit
        </Link>
      </div>

      {fit && regions.length > 0 && shown && (
        <>
          <div className="mt-2 flex flex-col gap-1 border border-kral-rule px-3 py-1 min-[28rem]:flex-row min-[28rem]:items-center min-[28rem]:justify-between min-[28rem]:gap-2">
            {profile && <p className="font-kral-mono text-xs whitespace-nowrap text-kral-muted tabular-nums">{profile}</p>}
            <fieldset>
              <legend className="sr-only">Fit preference</legend>
              <div className="flex flex-nowrap items-center gap-0.5">
                {PREFS.map(({ value, label }) => (
                  <label key={value} className="relative">
                    <input type="radio" name="fit-preference" value={value} checked={pref === value} onChange={() => onPref(value)} className="peer sr-only" />
                    <span data-checked={pref === value} className={PREF_OPTION}>
                      {label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <h4 className="sr-only">How size {shown} fits you</h4>
          <ul className="mt-2">
            {regions.map(({ region, label }) => {
              const r = fit.regions[region]!
              const level = LEVELS.indexOf(r.level)
              const word = region === 'inseam' && r.level === 'fitted' ? 'Short' : region === 'inseam' && r.level === 'oversized' ? 'Long' : VERDICT[r.level]
              const value = cm(entered[region]! + r.easeCm)
              const tone = r.level === 'regular' ? 'text-success' : r.level === 'too-tight' ? 'text-kral-red-ink' : 'text-kral-fg'
              const fill = r.level === 'regular' ? 'bg-success' : r.level === 'too-tight' ? 'bg-kral-red-ink' : 'bg-kral-fg'
              return (
                <li key={region} className={ROW}>
                  <span className="sr-only">
                    {label}: {value}, {word.toLowerCase()}
                  </span>
                  <span aria-hidden="true" className={TEXT}>
                    {label}
                  </span>
                  <span aria-hidden="true" className="grid h-1.5 grid-cols-5 gap-1 max-sm:order-last max-sm:col-span-2">
                    {LEVELS.map((l, n) => (
                      <span key={l} className={n === level ? fill : 'bg-kral-muted/30'} />
                    ))}
                  </span>
                  <span aria-hidden="true" className={`${TEXT} text-right tabular-nums`}>
                    {value} · <span className={`font-bold ${tone}`}>{word}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {/* The fit line and the warning share one line, so no empty space is held for a warning. */}
      <FitWarningLine
        id={FIT_WARNING_ID}
        warning={warning}
        selected={selected}
        recommended={recommended}
        className={`mt-2 ${TEXT} min-h-0!`}
        fallback={fit?.overall && regions.length > 0 && shown ? <span className="text-kral-muted">{OVERALL[fit.overall]}</span> : null}
      />
    </div>
  )
}

const Bar = ({ className }: { className: string }) => <div className={`bg-kral-porcelain dark:bg-kral-graphite ${className}`} />

/** The card's shape (heading row, profile and preference box, region rows, fit line, warning line) while the measurements load. */
export function SizeFitCardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading your size recommendation" className={`${BOX} animate-pulse border-kral-rule`}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <Bar className="h-6 w-1/2" />
        <Bar className="h-6 w-14" />
      </div>
      <div className="mt-2 flex flex-col gap-1 border border-transparent px-3 py-1 min-[28rem]:flex-row min-[28rem]:items-center min-[28rem]:justify-between min-[28rem]:gap-2">
        <Bar className="h-4 w-full min-[28rem]:w-1/2" />
        <Bar className="h-11 w-full min-[28rem]:w-2/5 md:h-7" />
      </div>
      <div className="mt-2">
        {Array.from({ length: rows }, (_, n) => (
          <div key={n} className={ROW}>
            <Bar className="h-6 w-16" />
            <Bar className="h-1.5 w-full max-sm:order-last max-sm:col-span-2" />
            <Bar className="ml-auto h-6 w-24" />
          </div>
        ))}
      </div>
      <Bar className="mt-2 h-5 w-1/2" />
    </div>
  )
}
