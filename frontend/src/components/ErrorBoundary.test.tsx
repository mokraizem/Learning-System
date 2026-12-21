import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

let explode = true
function Bomb() {
  if (explode) throw new Error('boom')
  return <p>All good</p>
}

describe('ErrorBoundary', () => {
  afterEach(() => { explode = true; vi.restoreAllMocks() })

  it('shows a friendly message instead of a blank screen, and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<ErrorBoundary><Bomb /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    explode = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('All good')).toBeInTheDocument()
  })

  it('renders children untouched when nothing fails', () => {
    explode = false
    render(<ErrorBoundary><Bomb /></ErrorBoundary>)
    expect(screen.getByText('All good')).toBeInTheDocument()
  })
})
