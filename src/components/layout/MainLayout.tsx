"use client";

import { ReactNode, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Navbar } from './Navbar';
import { Sidebar } from './Sidebar';

export function MainLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isDashboard = Boolean(pathname?.startsWith('/dashboard'));
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 relative overflow-x-hidden">
      {/* Subtle executive SaaS ambient backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-cyan-100/45 via-transparent to-indigo-100/35"></div>
      <div className="pointer-events-none fixed -top-24 -right-24 w-96 h-96 bg-cyan-400/15 rounded-full blur-3xl"></div>
      <div className="pointer-events-none fixed -bottom-24 -left-24 w-[28rem] h-[28rem] bg-indigo-400/15 rounded-full blur-3xl"></div>

      <div className={`relative z-10 flex flex-col ${isDashboard ? 'h-screen overflow-hidden' : 'min-h-screen'}`}>
        <Navbar
          showSidebarToggle={isDashboard}
          onToggleSidebar={() => setMobileSidebarOpen((prev) => !prev)}
        />

        {isDashboard ? (
          <div className="flex flex-1 overflow-hidden">
            <Sidebar
              mobileOpen={mobileSidebarOpen}
              onMobileClose={() => setMobileSidebarOpen(false)}
            />
            <main className="flex-1 overflow-y-auto p-4 sm:p-8 pb-24 relative z-10">
              {children}
            </main>
          </div>
        ) : (
          <main className="flex-1 relative z-10">
            {children}
          </main>
        )}
      </div>
    </div>
  );
}
