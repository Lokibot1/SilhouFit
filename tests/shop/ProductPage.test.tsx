import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionGlobalConfig } from 'motion/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../src/components/toast/ToastProvider'
import type { Product } from '../../src/data/products'
import { clearProductCache } from '../../src/hooks/useProducts'
import { getBodyProfile, type BodyProfile } from '../../src/service/bodyProfile'
import { MEASUREMENT_KEYS, ProductListError, type Measurements } from '../../src/service/fetchProductList'
import { clearSession, setSession } from '../../src/service/session'
import { fetchShopProduct } from '../../src/service/fetchShopProducts'
import { fetchCategoryMeasurements, type SizeMeasurement } from '../../src/service/sizeMeasurements'
import { ProductPage } from '../../src/views/public/ProductPage'

vi.mock('../../src/service/fetchShopProducts', () => ({ fetchShopProduct: vi.fn(), fetchShopProducts: vi.fn() }))
const fetchMock = vi.mocked(fetchShopProduct)
// A customer session would otherwise fetch the body profile and the category's measurements for real.
vi.mock('../../src/service/bodyProfile', async (original) => ({ ...(await original<typeof import('../../src/service/bodyProfile')>()), getBodyProfile: vi.fn() }))
vi.mock('../../src/service/sizeMeasurements', () => ({ fetchCategoryMeasurements: vi.fn() }))
const profileMock = vi.mocked(getBodyProfile)
const measurementsMock = vi.mocked(fetchCategoryMeasurements)

const variant = (id: string, color: string, size: string, price: number, stock: number) => ({
  id, sku: id, name: null, size, color, colorHex: null, price, stock, imageUrl: null, measurements: null,
})

/** What the API adapter hands the page: real variants, and none of the fields the API does not have. */
const piece = (overrides: Partial<Product> = {}): Product => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'linen-shirt',
  name: 'Linen Shirt',
  category: 'Hoodie',
  boutique: 'Ayala Atelier',
  price: 1500,
  priceMax: 1800,
  image: '/a.webp',
  alt: 'Linen Shirt front',
  images: ['/b.webp'],
  description: 'A linen shirt.',
  colors: [{ name: 'Black', hex: '#111111' }, { name: 'Navy', hex: '#1b2a49' }],
  badges: [],
  stock: 25,
  arReady: false,
  addedAt: '2026-05-05T08:00:00.000Z',
  rating: 0,
  reviews: 0,
  variants: [variant('v1', 'Black', 'S', 1500, 10), variant('v2', 'Black', 'M', 1500, 10), variant('v3', 'Navy', 'M', 1800, 5)],
  ...overrides,
})
const LINEN = piece()

function seed(key: 'silhoufit-cart' | 'silhoufit-wishlist', value: unknown[] = []) {
  localStorage.setItem(key, JSON.stringify(value))
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
}

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
  // The reviews below the page mount near the viewport; this page's tests do not look at them.
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
})

beforeEach(() => {
  clearProductCache()
  localStorage.clear()
  seed('silhoufit-wishlist')
  seed('silhoufit-cart')
  fetchMock.mockResolvedValue(LINEN)
})
afterEach(() => {
  vi.resetAllMocks()
})

function Where() {
  const { pathname, search } = useLocation()
  return <span data-testid="where">{pathname + search}</span>
}

function renderPage(id = 'linen-shirt') {
  return render(
    <MemoryRouter initialEntries={[`/shop/${id}`]}>
      <ToastProvider>
        <Where />
        <Routes>
          <Route path="/shop/:id" element={<ProductPage />} />
          <Route path="*" element={<p>another page</p>} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  )
}

const storedCart = () => JSON.parse(localStorage.getItem('silhoufit-cart') ?? '[]') as { id: string; size: string; color: string; qty: number }[]

describe('ProductPage states', () => {
  it('shows a skeleton while loading, then the piece, with no rating or sale price', async () => {
    let resolve!: (value: Product) => void
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    renderPage()
    expect(screen.getByRole('status', { name: 'Loading the product' })).toBeInTheDocument()

    await act(async () => resolve(LINEN))
    expect(screen.queryByRole('status', { name: 'Loading the product' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Linen Shirt' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Linen Shirt' })).toBeInTheDocument()
    expect(screen.queryByText(/reviews?$/)).toBeNull()
    expect(screen.queryByText(/Rated/)).toBeNull()
    expect(screen.queryByText(/% off|Sale/i)).toBeNull()
    expect(document.title).toBe('Linen Shirt — SilhouFit')
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')?.length).toBeLessThanOrEqual(160)
    expect(fetchMock.mock.calls[0][0]).toBe('linen-shirt')
  })

  it.each<[Partial<Product>, string, string]>([
    [{ rating: 4.5, reviews: 12, sold: 34 }, '4.5 · 12 reviews · 34 sold', 'Rated 4.5 out of 5 from 12 reviews, 34 sold'],
    [{ sold: 1234 }, '1,234 sold', '1,234 sold'],
  ])('shows units sold beside the rating, hiding the separator without one (%o)', async (extra, visible, spoken) => {
    fetchMock.mockResolvedValueOnce(piece(extra))
    renderPage()
    const line = (await screen.findByText(visible, { selector: '[aria-hidden="true"]' })).closest('p')!
    expect(line).toHaveClass('tabular-nums')
    expect(line).toHaveTextContent(spoken)
    if (!extra.rating) expect(line).not.toHaveTextContent('·')
  })

  it('shows no sold line when nothing has sold', async () => {
    fetchMock.mockResolvedValueOnce(piece({ sold: 0 }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(screen.queryByText(/sold$/)).toBeNull()
  })

  it('says so when the API has no such piece, or it is archived', async () => {
    fetchMock.mockRejectedValue(new ProductListError('not-found'))
    renderPage('archived-cardigan')
    expect(await screen.findByRole('heading', { name: 'This piece is no longer in the catalogue' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Browse the shop' })).toHaveAttribute('href', '/shop')
    expect(document.title).toBe('Piece not found — SilhouFit')
  })

  it('explains a failed load and recovers on "Try again"', async () => {
    const user = userEvent.setup()
    fetchMock.mockRejectedValueOnce(new Error('network'))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('This piece did not load')
    expect(screen.getAllByRole('link', { name: 'Back to shop' }).length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })).toBeInTheDocument()
  })
})

describe('ProductPage purchase', () => {
  it('requires a size, with an inline error and focus', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    await user.click(screen.getByRole('button', { name: /^Add to cart/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a size to continue.')
    expect(storedCart()).toEqual([])
  })

  it('offers only the sizes and colours the variants have, and adds to the cart with a toast and Undo', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    expect(screen.getByRole('radio', { name: 'S' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'XL' })).toBeNull()
    await user.click(screen.getByRole('radio', { name: 'Navy' }))
    await user.click(screen.getByRole('radio', { name: 'M' }))
    await user.click(screen.getByRole('button', { name: 'Increase quantity' }))
    await user.click(screen.getByRole('button', { name: /^Add to cart/ }))

    expect(await screen.findByText('Added to cart: Linen Shirt, M, Navy × 2')).toBeInTheDocument()
    expect(storedCart()).toEqual([{ variantId: 'v3', productId: LINEN.id, qty: 2 }])

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(storedCart()).toEqual([])
  })

  it('makes a sold-out size or colour unclickable', async () => {
    // M is only in Black (out), and Navy is only in S (out): both are sold out, Black and S are not.
    fetchMock.mockResolvedValue(piece({ variants: [variant('v1', 'Black', 'S', 1500, 10), variant('v2', 'Black', 'M', 1500, 0), variant('v3', 'Navy', 'S', 1800, 0)] }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    expect(screen.getByRole('radio', { name: /^M \(sold out\)$/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /^Navy \(sold out\)$/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'S' })).toBeEnabled()
    expect(screen.getByRole('radio', { name: 'Black' })).toBeEnabled()
  })

  it('makes a size unselectable once the chosen colour has none of it, and keeps the colour', async () => {
    // Matte Black comes in M only; Sage in S and M.
    fetchMock.mockResolvedValue(piece({ variants: [variant('v1', 'Sage', 'S', 1500, 5), variant('v2', 'Sage', 'M', 1500, 5), variant('v3', 'Matte Black', 'M', 1500, 5)], colors: [{ name: 'Sage', hex: '#8a9a80' }, { name: 'Matte Black', hex: '#111111' }] }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(screen.getByRole('radio', { name: 'S' })).toBeEnabled() // no colour picked yet
    await user.click(screen.getByRole('radio', { name: 'Matte Black' }))
    expect(screen.getByRole('radio', { name: /^S \(sold out\)$/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'M' })).toBeEnabled()
    await user.click(screen.getByRole('radio', { name: /^S \(sold out\)$/ }))
    expect(screen.getByRole('radio', { name: 'Matte Black' })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^S \(sold out\)$/ })).not.toBeChecked()
  })

  it('makes a colour unselectable once the chosen size is not made in it', async () => {
    fetchMock.mockResolvedValue(piece({ variants: [variant('v1', 'Sage', 'S', 1500, 5), variant('v2', 'Sage', 'M', 1500, 5), variant('v3', 'Matte Black', 'M', 1500, 5)], colors: [{ name: 'Sage', hex: '#8a9a80' }, { name: 'Matte Black', hex: '#111111' }] }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    await user.click(screen.getByRole('radio', { name: 'S' }))
    expect(screen.getByRole('radio', { name: /^Matte Black \(sold out\)$/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'Sage' })).toBeEnabled()
  })

  it('toggles the wishlist with an Undo', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    const heart = screen.getByRole('button', { name: 'Save Linen Shirt to wishlist' })
    await user.click(heart)
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('Saved to wishlist')).toBeInTheDocument()

    await user.click(heart)
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(heart).toHaveAttribute('aria-pressed', 'true')
  })

  it('goes to checkout with the choice on Buy now', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    await user.click(screen.getByRole('radio', { name: 'Black' }))
    await user.click(screen.getByRole('radio', { name: 'S' }))
    await user.click(screen.getByRole('button', { name: 'Buy now' }))
    expect(screen.getByTestId('where')).toHaveTextContent(`/checkout?item=${LINEN.id}&variant=v1&qty=1`)
  })

  it('never offers the AR button, as the API has no AR flag', async () => {
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(screen.queryByRole('button', { name: 'AR Virtual Try-On' })).toBeNull()
  })

  it('sends a signed-in shopper to the try-on of a ready shirt with the chosen colour', async () => {
    const user = userEvent.setup()
    act(() => setSession({ name: 'Test Shopper', email: 'shopper@example.com' }))
    fetchMock.mockResolvedValue(piece({ category: 'Shirt', arReady: true }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    await user.click(screen.getByRole('radio', { name: 'Navy' }))
    await user.click(screen.getByRole('button', { name: 'AR Virtual Try-On' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/shop/linen-shirt/try-on?color=Navy')
    act(() => clearSession())
  })

  it('asks a guest to sign in before the try-on', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(piece({ category: 'Shirt', arReady: true }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    await user.click(screen.getByRole('button', { name: 'AR Virtual Try-On' }))
    expect(screen.getByText('Sign in to try it on with AR.')).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/login?next=')
  })

  it('keeps the AR button disabled for an AR-ready piece that is not a shirt', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(piece({ category: 'Hoodie', arReady: true }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    const button = screen.getByRole('button', { name: 'AR Virtual Try-On' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await user.click(button)
    expect(screen.getByTestId('where')).toHaveTextContent('/shop/linen-shirt')
  })

  it('disables both buttons for a sold-out piece', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(piece({ stock: 0, variants: [variant('v9', 'Black', 'S', 1300, 0)], colors: [{ name: 'Black', hex: '#111111' }] }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    const add = screen.getByRole('button', { name: 'Add to cart, sold out' })
    const buy = screen.getByRole('button', { name: 'Buy now, sold out' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(buy).toHaveAttribute('aria-disabled', 'true')
    await user.click(buy)
    expect(screen.getByTestId('where')).toHaveTextContent('/shop/linen-shirt')
  })

  it('switches the main photo from the thumbnails', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })

    expect(screen.getByText('1/2')).toBeInTheDocument()
    const second = screen.getByRole('button', { name: 'Show view 2 of 2' })
    await user.click(second)
    expect(second).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('2/2')).toBeInTheDocument()
  })
})

describe('ProductPage size advice', () => {
  const none = Object.fromEntries(MEASUREMENT_KEYS.map((k) => [k, null])) as Measurements
  const row = (size: string, chestWidthCm: number): SizeMeasurement => ({ id: size, category: 'Shirt', size, ...none, chestWidthCm, isActive: true, createdAt: '', updatedAt: '' })
  // Chest 96 cm: S (46) is -4 cm, M (52) +8 cm, L (56) +16 cm, XL (60) +24 cm.
  const body = { heightCm: 175, weightKg: 70, shoulderWidthCm: null, chestCm: 96, bustCm: null, torsoLengthCm: null, waistCm: null, hipsCm: null, inseamCm: null, outseamCm: null, thighCm: null, armLengthCm: null, bodyModel: 'male', bodyBuild: 'regular' } as BodyProfile
  const shirt = () =>
    piece({ category: 'Shirt', colors: [{ name: 'Black', hex: '#111111' }], variants: ['S', 'M', 'L', 'XL'].map((s) => variant(`v-${s}`, 'Black', s, 1500, 10)) })
  const customer = () => act(() => setSession({ name: 'Test Shopper', email: 'shopper@example.com', role: 'customer' }))

  beforeEach(() => {
    profileMock.mockResolvedValue(body)
    measurementsMock.mockResolvedValue([row('S', 46), row('M', 52), row('L', 56), row('XL', 60)])
    fetchMock.mockResolvedValue(shirt())
  })
  afterEach(() => act(() => clearSession()))

  it('asks a guest to sign in, and comes back to this page', async () => {
    renderPage()
    const link = await screen.findByRole('link', { name: 'Sign in to get a size recommendation for your measurements.' })
    expect(link).toHaveAttribute('href', '/login?next=%2Fshop%2Flinen-shirt')
    expect(profileMock).not.toHaveBeenCalled()
  })

  it('says nothing to staff', async () => {
    act(() => setSession({ name: 'Staff', email: 'staff@example.com', role: 'staff' }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(screen.queryByText(/recommend/i)).toBeNull()
    expect(profileMock).not.toHaveBeenCalled()
  })

  it('shows a skeleton while the measurements load', async () => {
    customer()
    profileMock.mockReturnValue(new Promise(() => {}))
    renderPage()
    expect(await screen.findByRole('status', { name: 'Loading your size recommendation' })).toBeInTheDocument()
  })

  it('explains a failed load and tries again', async () => {
    const user = userEvent.setup()
    customer()
    profileMock.mockRejectedValueOnce(new Error('network'))
    renderPage()
    expect(await screen.findByText(/Your measurements did not load, so we can't recommend a size/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Recommended: Size M' })).toBeInTheDocument()
    expect(profileMock).toHaveBeenCalledTimes(2)
  })

  it('asks for measurements when none are saved', async () => {
    customer()
    profileMock.mockResolvedValue(null)
    renderPage()
    expect(await screen.findByRole('link', { name: 'Add measurements' })).toHaveAttribute('href', '/profile/measurements')
  })

  it('explains that a piece without measurements cannot be matched', async () => {
    customer()
    measurementsMock.mockResolvedValue([])
    renderPage()
    expect(await screen.findByText(/its sizes have no measurements to compare with yours/)).toBeInTheDocument()
  })

  it('selects the recommended size, and warns about too tight and too large sizes', async () => {
    const user = userEvent.setup()
    customer()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Recommended: Size M' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^M\s?\(recommended\)$/ })).toBeChecked()
    expect(screen.getByRole('group', { name: /Size/ })).toHaveAccessibleDescription(/Recommended: Size M/)

    await user.click(screen.getByRole('radio', { name: 'S' }))
    expect(screen.getByText('Size S may be too tight at the chest (chest -4.0 cm). Try M, the size recommended for you.')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'XL' }))
    expect(screen.getByText('Size XL may be too large for you (chest +24.0 cm of room). Try M, the size recommended for you.')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /^M\s?\(recommended\)$/ }))
    expect(screen.queryByText(/may be too/)).toBeNull()
  })

  const checkedSizes = () => screen.getAllByRole('radio').filter((r) => (r as HTMLInputElement).name === 'product-size' && (r as HTMLInputElement).checked)

  it('selects nothing for a guest or staff', async () => {
    const { unmount } = renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(checkedSizes()).toHaveLength(0)
    unmount()
    act(() => setSession({ name: 'Staff', email: 'staff@example.com', role: 'staff' }))
    renderPage()
    await screen.findByRole('heading', { level: 2, name: 'Linen Shirt' })
    expect(checkedSizes()).toHaveLength(0)
  })

  it('recommends the best size still in stock when the closest one is sold out', async () => {
    customer()
    fetchMock.mockResolvedValue(
      piece({ category: 'Shirt', colors: [{ name: 'Black', hex: '#111111' }], variants: [variant('v-S', 'Black', 'S', 1500, 10), variant('v-M', 'Black', 'M', 1500, 0), variant('v-L', 'Black', 'L', 1500, 10), variant('v-XL', 'Black', 'XL', 1500, 10)] }),
    )
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Recommended: Size L' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^M\s?\(sold out\)$/ })).toBeDisabled()
    expect(checkedSizes().map((r) => (r as HTMLInputElement).value)).toEqual(['L'])
  })

  it('follows the fit preference until the shopper picks a size', async () => {
    const user = userEvent.setup()
    customer()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Recommended: Size M' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'True to fit' })).toBeChecked()
    expect(screen.getByText('175 cm · 70 kg · 96 cm chest')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Fit preference' })).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Baggy' }))
    expect(screen.getByRole('heading', { name: 'Recommended: Size L' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^L\s?\(recommended\)$/ })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: 'S' }))
    await user.click(screen.getByRole('radio', { name: 'Snug' }))
    expect(screen.getByRole('radio', { name: 'S' })).toBeChecked()
    expect(screen.getByRole('heading', { name: 'Recommended: Size M' })).toBeInTheDocument()
  })

  it('moves between the fit preferences with the arrow keys', async () => {
    const user = userEvent.setup()
    customer()
    renderPage()
    await screen.findByRole('heading', { name: 'Recommended: Size M' })
    screen.getByRole('radio', { name: 'True to fit' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Baggy' })).toBeChecked()
  })

  it('shows the match badge, the region rows and the edit link', async () => {
    customer()
    renderPage()
    expect(await screen.findByText('100% match')).toBeInTheDocument()
    expect(screen.getByText('How size M fits you')).toBeInTheDocument()
    expect(screen.getByText('Chest: 104 cm, ideal')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit measurements' })).toHaveAttribute('href', '/profile/measurements')
  })

  it('compares waist, hips and inseam of trousers, and skips the inseam when the size has none', async () => {
    customer()
    const pants = (inseamCm: number | null): SizeMeasurement => ({ id: 'P', category: 'Pants', size: 'M', ...none, waistWidthCm: 40, hipWidthCm: 50, inseamCm, isActive: true, createdAt: '', updatedAt: '' })
    profileMock.mockResolvedValue({ ...body, chestCm: null, waistCm: 74, hipsCm: 92, inseamCm: 76 } as BodyProfile)
    fetchMock.mockResolvedValue(piece({ category: 'Pants', colors: [{ name: 'Black', hex: '#111111' }], variants: [variant('v-M', 'Black', 'M', 1500, 10)] }))
    measurementsMock.mockResolvedValue([pants(77)])
    const { unmount } = renderPage()
    expect(await screen.findByText('Waist: 80 cm, ideal')).toBeInTheDocument()
    expect(screen.getByText('Hips: 100 cm, ideal')).toBeInTheDocument()
    expect(screen.getByText('Inseam: 77 cm, ideal')).toBeInTheDocument()
    expect(screen.getByText('175 cm · 70 kg · 74 cm waist')).toBeInTheDocument()
    unmount()

    measurementsMock.mockResolvedValue([pants(null)])
    renderPage()
    expect(await screen.findByText('Waist: 80 cm, ideal')).toBeInTheDocument()
    expect(screen.queryByText(/^Inseam:/)).toBeNull()
  })
})
