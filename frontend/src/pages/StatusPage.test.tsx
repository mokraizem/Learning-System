import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as apiModule from '../lib/api'
import { StatusPage } from './StatusPage'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <StatusPage />
    </QueryClientProvider>,
  )
}

describe('StatusPage', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows backend checks when the API is healthy', async () => {
    vi.spyOn(apiModule, 'fetchHealth').mockResolvedValue({
      status: 'ok',
      app: 'EduSphere LMS',
      version: '0.1.0',
      checks: { database: 'ok', redis: 'ok' },
    })
    renderPage()
    expect(await screen.findByText('All systems operational')).toBeInTheDocument()
    expect(screen.getByText(/database:/)).toBeInTheDocument()
  })

  it('shows an error state with retry when the API is down', async () => {
    vi.spyOn(apiModule, 'fetchHealth').mockRejectedValue(new Error('network'))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('The API is unreachable.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
