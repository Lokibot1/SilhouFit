import type { Entered } from '../components/body-setup/measurements'
import type { MeasurementKey } from '../service/fetchProductList'

// How a garment fits a body, for the AR fitting. Pure TypeScript with no rendering. Ease is garment minus body, in cm: negative means the
// garment is smaller than the body. A garment's widths are flat (pit to pit), so a girth is twice its width.

export type FitLevel = 'too-tight' | 'fitted' | 'regular' | 'loose' | 'oversized'
export type FitRegion = 'chest' | 'waist' | 'shoulders' | 'sleeve' | 'hips' | 'inseam'
export interface RegionFit {
  easeCm: number
  level: FitLevel
}
export interface Fit {
  regions: Partial<Record<FitRegion, RegionFit>>
  /** The chest decides, unless a region is too tight. Null when nothing could be compared. */
  overall: FitLevel | null
}

/** A garment's measurements; a missing or null one is skipped. */
export type GarmentValues = Partial<Record<MeasurementKey, number | null>>

export const LEVELS: FitLevel[] = ['too-tight', 'fitted', 'regular', 'loose', 'oversized']

// Per region: which body and garment measurement are compared, how many body cm one garment cm stands for, and the ease (cm) below which
// a fit is too tight, fitted, regular and loose; at or above the last it is oversized. These are first guesses, to tune.
const REGIONS: Record<FitRegion, { body: keyof Entered; garment: MeasurementKey; factor: number; limits: [number, number, number, number] }> = {
  chest: { body: 'chest', garment: 'chestWidthCm', factor: 2, limits: [0, 6, 14, 22] },
  waist: { body: 'waist', garment: 'waistWidthCm', factor: 2, limits: [0, 6, 14, 22] },
  shoulders: { body: 'shoulders', garment: 'shoulderWidthCm', factor: 1, limits: [-1, 2, 5, 8] },
  sleeve: { body: 'sleeve', garment: 'sleeveLengthCm', factor: 1, limits: [-2, 2, 5, 9] },
  hips: { body: 'hips', garment: 'hipWidthCm', factor: 2, limits: [0, 6, 14, 22] },
  // Never too tight: a short leg is a style, so the inseam never blocks a recommendation.
  inseam: { body: 'inseam', garment: 'inseamCm', factor: 1, limits: [-Infinity, -2, 2, 6] },
}

/** A garment sleeve or inseam shorter than this share of the arm or leg is a short sleeve or a short (Shorts): it covers part of the limb, so it is not compared with the whole. */
const MIN_SLEEVE_SHARE = 0.6

/** The chest, waist and hips ease (cm) a size aims for: the middle of "regular". */
const GIRTH_EASE = 8
const GIRTH_REGIONS: FitRegion[] = ['chest', 'waist', 'hips']
const targetEase = (region: FitRegion) => (GIRTH_REGIONS.includes(region) ? GIRTH_EASE : region === 'inseam' ? 0 : 3.5)
/** The ease range over which a region's score falls from 1 to 0; the inseam has no lower limit, so it gets a fixed one. */
const spanOf = (region: FitRegion) => (region === 'inseam' ? 8 : REGIONS[region].limits[3] - REGIONS[region].limits[0])

const levelOf = (easeCm: number, limits: number[]): FitLevel => {
  const below = limits.findIndex((limit) => easeCm < limit)
  return LEVELS[below === -1 ? LEVELS.length - 1 : below]
}
const round1 = (n: number) => Math.round(n * 10) / 10

export function compareFit(body: Entered, garment: GarmentValues): Fit {
  const regions: Fit['regions'] = {}
  for (const [region, spec] of Object.entries(REGIONS) as [FitRegion, (typeof REGIONS)[FitRegion]][]) {
    const bodyCm = body[spec.body]
    const garmentCm = garment[spec.garment]
    if (bodyCm === undefined || garmentCm === null || garmentCm === undefined) continue
    if ((region === 'sleeve' || region === 'inseam') && garmentCm < bodyCm * MIN_SLEEVE_SHARE) continue
    const easeCm = round1(garmentCm * spec.factor - bodyCm)
    regions[region] = { easeCm, level: levelOf(easeCm, spec.limits) }
  }
  const found = Object.values(regions)
  const overall = found.length === 0 ? null : found.some((r) => r.level === 'too-tight') ? 'too-tight' : (regions.chest ?? found[0]).level
  return { regions, overall }
}

/**
 * The size to select first: of the sizes that are not too tight, the one whose chest ease is closest to the target ease. Pass sizes smallest
 * first (as `buildSizeGuide` does); the smaller wins a tie.
 * A size row with no chest (Pants) is ranked by its waist ease instead, with the same target. Null when nothing can be compared, or when every
 * size is too tight.
 */
export function recommendSize(body: Entered, sizes: { size: string; values: GarmentValues }[]): string | null {
  let best: { size: string; distance: number } | null = null
  for (const { size, values } of sizes) {
    const fit = compareFit(body, values)
    const girth = fit.regions.chest ?? fit.regions.waist
    if (!girth || fit.overall === 'too-tight') continue
    const distance = Math.abs(girth.easeCm - GIRTH_EASE)
    if (!best || distance < best.distance) best = { size, distance }
  }
  return best?.size ?? null
}

/** The chest, waist or hips ease (cm) that sits in the middle of each level. */
const LEVEL_EASE: Record<FitLevel, number> = { 'too-tight': -3, fitted: 3, regular: GIRTH_EASE, loose: 18, oversized: 26 }

/** The size whose chest ease (waist for Pants) is closest to the middle of a fit level; the smaller wins a tie. Null when nothing can be compared. */
export function sizeForLevel(body: Entered, sizes: { size: string; values: GarmentValues }[], level: FitLevel): string | null {
  let best: { size: string; distance: number } | null = null
  for (const { size, values } of sizes) {
    const fit = compareFit(body, values)
    const girth = fit.regions.chest ?? fit.regions.waist
    if (!girth) continue
    const distance = Math.abs(girth.easeCm - LEVEL_EASE[level])
    if (!best || distance < best.distance) best = { size, distance }
  }
  return best?.size ?? null
}

/** How well a size matches the target fit, 0 to 100: each region scores by how near its ease is to the target, a too-tight one 0. Null when nothing was compared. */
export function fitMatch(fit: Fit): number | null {
  const found = Object.entries(fit.regions) as [FitRegion, RegionFit][]
  if (found.length === 0) return null
  const scores = found.map(([region, r]) =>
    r.level === 'too-tight' ? 0 : Math.min(1, Math.max(0, 1 - Math.abs(r.easeCm - targetEase(region)) / spanOf(region))),
  )
  return Math.round((100 * scores.reduce((a, b) => a + b, 0)) / scores.length)
}

export interface FitWarning {
  kind: 'tight' | 'large'
  /** The regions too tight (tight), or the one that decides the size is too large (large). */
  regions: FitRegion[]
  /** The ease of the first region, in cm. */
  easeCm: number
}

/** A warning for the size being tried: too tight (and where), or too large. Loose is a style, not a warning. Null when it fits. */
export function fitWarning(fit: Fit): FitWarning | null {
  const regions = Object.keys(fit.regions) as FitRegion[]
  const tight = regions.filter((region) => fit.regions[region]?.level === 'too-tight')
  if (tight.length > 0) return { kind: 'tight', regions: tight, easeCm: fit.regions[tight[0]]!.easeCm }
  if (fit.overall !== 'oversized') return null
  const decider = fit.regions.chest ? 'chest' : regions[0]
  return { kind: 'large', regions: [decider], easeCm: fit.regions[decider]!.easeCm }
}
