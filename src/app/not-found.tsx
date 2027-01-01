import Link from 'next/link';
import { LayoutDashboard, Home, AlertTriangle } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white/95 p-8 shadow-xl text-center space-y-5">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-600">
          <AlertTriangle size={24} />
        </div>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-cyan-600">
            404 — Page Not Found
          </p>
          <h1 className="text-2xl font-extrabold text-slate-900">
            This route could not be found
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            The page you requested does not exist or the workspace was temporarily reloading.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            <LayoutDashboard size={16} />
            Open Dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Home size={16} />
            Overview
          </Link>
        </div>
      </div>
    </div>
  );
}
