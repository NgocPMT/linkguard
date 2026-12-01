import { SHARED_VERSION } from '@linkguard/shared';

export function App() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center">
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold">LinkGuard</h1>
        <p className="text-sm text-slate-400">Shared v{SHARED_VERSION}</p>
      </div>
    </main>
  );
}
