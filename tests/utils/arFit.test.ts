import { describe, expect, it } from 'vitest'
import { compareFit, fitMatch, fitWarning, recommendSize } from '../../src/utils/arFit'

// A body of 100 cm chest, 46 cm shoulders, 62 cm sleeve. Garment widths are flat, so a girth is twice the width.
const BODY = { height: 175, chest: 100, waist: 86, shoulders: 46, sleeve: 62 }

describe('compareFit', () => {
  it('doubles a garment width to compare it with a body girth', () => {
    const { regions } = compareFit(BODY, { chestWidthCm: 55 })
    expect(regions.chest).toEqual({ easeCm: 10, level: 'regular' })
  })

  it('compares shoulders and sleeve as they are, not doubled', () => {
    const { regions } = compareFit(BODY, { shoulderWidthCm: 47, sleeveLengthCm: 63 })
    expect(regions.shoulders).toEqual({ easeCm: 1, level: 'fitted' })
    expect(regions.sleeve).toEqual({ easeCm: 1, level: 'fitted' })
  })

  it('does not compare a short sleeve with the whole arm', () => {
    const fit = compareFit(BODY, { chestWidthCm: 55, sleeveLengthCm: 21 })
    expect(fit.regions.sleeve).toBeUndefined()
    expect(fit.overall).toBe('regular')
  })

  it('labels the ease from too tight to oversized', () => {
    const levelAt = (width: number) => compareFit(BODY, { chestWidthCm: width }).regions.chest?.level
    expect(levelAt(49)).toBe('too-tight') // ease -2
    expect(levelAt(51)).toBe('fitted') // ease 2
    expect(levelAt(55)).toBe('regular') // ease 10
    expect(levelAt(59)).toBe('loose') // ease 18
    expect(levelAt(62)).toBe('oversized') // ease 24
  })

  it('leaves out a region the body or the garment has no number for', () => {
    expect(compareFit({ height: 175 }, { chestWidthCm: 55 }).regions).toEqual({})
    expect(compareFit(BODY, { chestWidthCm: null, waistWidthCm: 48 }).regions.chest).toBeUndefined()
    expect(compareFit(BODY, { chestWidthCm: null, waistWidthCm: 48 }).regions.waist).toBeDefined()
  })

  it('takes the chest as the overall fit', () => {
    expect(compareFit(BODY, { chestWidthCm: 55, shoulderWidthCm: 52 }).overall).toBe('regular')
  })

  it('is too tight overall when any region is too tight', () => {
    expect(compareFit(BODY, { chestWidthCm: 55, shoulderWidthCm: 42 }).overall).toBe('too-tight')
  })

  it('has no overall fit when nothing can be compared', () => {
    expect(compareFit({ height: 175 }, { chestWidthCm: 55 }).overall).toBeNull()
  })
})

describe('recommendSize', () => {
  const sizes = [
    { size: 'M', values: { chestWidthCm: 52, shoulderWidthCm: 46 } },
    { size: 'L', values: { chestWidthCm: 55, shoulderWidthCm: 48 } },
    { size: 'XL', values: { chestWidthCm: 62, shoulderWidthCm: 52 } },
  ]

  it('picks the size whose chest ease is closest to a regular fit', () => {
    expect(recommendSize(BODY, sizes)).toBe('L')
  })

  it('never recommends a size that is too tight', () => {
    expect(recommendSize({ ...BODY, chest: 112 }, sizes)).toBe('XL')
  })

  it('is null when every size is too tight', () => {
    expect(recommendSize({ ...BODY, chest: 140 }, sizes)).toBeNull()
  })

  it('is null without a chest measurement', () => {
    expect(recommendSize({ height: 175 }, sizes)).toBeNull()
  })

  it('ignores a size with no chest width', () => {
    expect(recommendSize(BODY, [{ size: 'S', values: { chestWidthCm: null } }, ...sizes])).toBe('L')
  })
})

describe('recommendSize without a chest width (pants)', () => {
  const pants = [
    { size: 'S', values: { waistWidthCm: 40 } },
    { size: 'M', values: { waistWidthCm: 47 } },
    { size: 'L', values: { waistWidthCm: 52 } },
  ]

  it('ranks by waist ease with the same target', () => {
    expect(recommendSize(BODY, pants)).toBe('M') // waist 86: ease -6, +8, +18
  })

  it('lets the chest win when a size has one', () => {
    expect(recommendSize(BODY, [{ size: 'S', values: { chestWidthCm: 54, waistWidthCm: 70 } }, ...pants])).toBe('S')
  })
})

describe('fitWarning', () => {
  it('names the regions that are too tight', () => {
    expect(fitWarning(compareFit(BODY, { chestWidthCm: 49 }))).toEqual({ kind: 'tight', regions: ['chest'], easeCm: -2 })
  })

  it('is tight for shoulders alone when the chest is regular', () => {
    expect(fitWarning(compareFit(BODY, { chestWidthCm: 55, shoulderWidthCm: 42 }))).toEqual({ kind: 'tight', regions: ['shoulders'], easeCm: -4 })
  })

  it('is large when oversized', () => {
    expect(fitWarning(compareFit(BODY, { chestWidthCm: 62 }))).toEqual({ kind: 'large', regions: ['chest'], easeCm: 24 })
  })

  it('is null for fitted, regular and loose', () => {
    for (const width of [51, 55, 59]) expect(fitWarning(compareFit(BODY, { chestWidthCm: width }))).toBeNull()
  })

  it('is null when nothing could be compared', () => {
    expect(fitWarning(compareFit({ height: 175 }, { chestWidthCm: 55 }))).toBeNull()
  })
})

describe('hips and inseam', () => {
  const LEGS = { ...BODY, hips: 96, inseam: 76 }

  it('doubles a hip width to compare it with the body hips', () => {
    expect(compareFit(LEGS, { hipWidthCm: 52 }).regions.hips).toEqual({ easeCm: 8, level: 'regular' })
  })

  it('is never too tight at the inseam, and a short inseam reads fitted', () => {
    expect(compareFit(LEGS, { inseamCm: 50 }).regions.inseam?.level).toBe('fitted')
    expect(compareFit(LEGS, { inseamCm: 76 }).regions.inseam).toEqual({ easeCm: 0, level: 'regular' })
    expect(compareFit(LEGS, { chestWidthCm: 55, inseamCm: 50 }).overall).toBe('regular')
  })

  it('does not compare a short inseam (shorts) with the whole leg', () => {
    expect(compareFit(LEGS, { inseamCm: 18 }).regions.inseam).toBeUndefined()
  })

  it('never recommends a size that is too tight at the hips', () => {
    const sizes = [
      { size: 'A', values: { chestWidthCm: 52, hipWidthCm: 44 } },
      { size: 'B', values: { chestWidthCm: 56, hipWidthCm: 52 } },
    ]
    expect(recommendSize(BODY, sizes)).toBe('A')
    expect(recommendSize(LEGS, sizes)).toBe('B')
  })
})

describe('fit preference', () => {
  const sizes = [
    { size: 'M', values: { chestWidthCm: 52 } },
    { size: 'L', values: { chestWidthCm: 55 } },
    { size: 'XL', values: { chestWidthCm: 62 } },
  ]

  it('picks a smaller size for snug and a larger one for baggy', () => {
    expect(recommendSize(BODY, sizes, 'snug')).toBe('M')
    expect(recommendSize(BODY, sizes, 'baggy')).toBe('XL')
  })

  it('defaults to true to fit', () => {
    expect(recommendSize(BODY, sizes)).toBe(recommendSize(BODY, sizes, 'true'))
  })
})

describe('fitMatch', () => {
  it('is 100 at the target ease and falls off with the distance from it', () => {
    const fit = compareFit(BODY, { chestWidthCm: 54 }) // ease 8
    expect(fitMatch(fit)).toBe(100)
    expect(fitMatch(fit, 'snug')).toBe(77)
    expect(fitMatch(fit, 'baggy')).toBe(55)
  })

  it('is clamped at 0, and 0 for a region that is too tight', () => {
    expect(fitMatch(compareFit(BODY, { chestWidthCm: 65 }), 'snug')).toBe(0) // ease 30
    expect(fitMatch(compareFit(BODY, { chestWidthCm: 49 }))).toBe(0)
  })

  it('averages the regions', () => {
    expect(fitMatch(compareFit(BODY, { chestWidthCm: 54, shoulderWidthCm: 50 }))).toBe(97)
    expect(fitMatch(compareFit({ ...BODY, inseam: 76 }, { chestWidthCm: 54, inseamCm: 80 }))).toBe(75)
  })

  it('is null when nothing was compared', () => {
    expect(fitMatch(compareFit({ height: 175 }, { chestWidthCm: 54 }))).toBeNull()
  })
})
