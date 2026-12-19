import { useQuery } from '@tanstack/react-query'
import { fetchHealth } from '../lib/api'

export function StatusPage() {
  const { data, isPending, isError, refetch } = useQuery({ queryKey: ['health'], queryFn: fetchHealth })

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6">
      <header>
        <h1 className="text-3xl font-semibold text-navy-900">EduSphere LMS</h1>
        <p className="mt-1 text-slate-600">Enterprise multi-tenant learning platform</p>
      </header>

      <section aria-labelledby="api-status" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 id="api-status" className="text-sm font-medium uppercase tracking-wide text-slate-500">
          Backend status
        </h2>

        {isPending && <p className="mt-3 text-slate-600">Checking API…</p>}

        {isError && (
          <div role="alert" className="mt-3">
            <p className="text-red-700">The API is unreachable.</p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-3 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700"
            >
              Retry
            </button>
          </div>
        )}

        {data && (
          <div className="mt-3">
            <p className={data.status === 'ok' ? 'text-emerald-700' : 'text-amber-700'}>
              {data.status === 'ok' ? 'All systems operational' : 'Degraded'}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              {Object.entries(data.checks).map(([name, state]) => (
                <li key={name}>
                  {name}: <span className={state === 'ok' ? 'text-emerald-700' : 'text-red-700'}>{state}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </main>
  )
}
