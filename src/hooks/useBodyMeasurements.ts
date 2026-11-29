import { useEffect, useState } from 'react'
import { fromProfile, type Entered } from '../components/body-setup/measurements'
import { BodyProfileError, getBodyProfile } from '../service/bodyProfile'

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; entered: Entered | null } | { status: 'expired' }

/**
 * The signed-in user's saved body measurements, or null when none are saved. Fetches only once `enabled`. `expired` means the session has
 * ended (the caller sends the user to sign in); `retry` asks again after an error.
 */
export function useBodyMeasurements(enabled: boolean) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    getBodyProfile({ signal: controller.signal }).then(
      (saved) => setState({ status: 'ready', entered: saved ? fromProfile(saved).entered : null }),
      (error: unknown) => {
        if (controller.signal.aborted) return
        setState(error instanceof BodyProfileError && error.kind === 'unauthorized' ? { status: 'expired' } : { status: 'error' })
      },
    )
    return () => controller.abort()
  }, [enabled, attempt])

  const retry = () => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }
  return { status: state.status, entered: state.status === 'ready' ? state.entered : null, retry }
}
