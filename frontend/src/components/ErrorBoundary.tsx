import { Component, type ErrorInfo, type ReactNode } from 'react'

/** Catches a crash in any page so the person sees a way forward instead of a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Kept out of visitors' consoles in the published site.
    if (import.meta.env.DEV) console.error('Page crashed', error, info.componentStack)
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Moving to another page gives it a fresh chance.
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="grid min-h-screen place-items-center px-4">
        <div role="alert" className="glass max-w-md rounded-3xl p-8 text-center">
          <p className="text-4xl" aria-hidden="true">😕</p>
          <h1 className="mt-3 text-xl font-semibold text-slate-900">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">This page hit an unexpected problem. Your data is safe. Reloading usually fixes it.</p>
          <div className="mt-6 flex justify-center gap-2">
            <button type="button" className="rounded-full bg-white/70 px-4 py-2 text-sm font-medium text-slate-900 ring-1 ring-black/10 hover:bg-white" onClick={() => this.setState({ failed: false })}>Try again</button>
            <button type="button" className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white" onClick={() => window.location.reload()}>Reload page</button>
          </div>
        </div>
      </main>
    )
  }
}
