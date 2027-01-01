"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { LayoutDashboard, Home as HomeIcon, PanelLeft } from 'lucide-react';
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";

interface NavbarProps {
  showSidebarToggle?: boolean;
  onToggleSidebar?: () => void;
}

export function Navbar({ showSidebarToggle = false, onToggleSidebar }: NavbarProps) {
  const pathname = usePathname();
  const isHome = pathname === '/';
  const isDashboard = pathname?.startsWith('/dashboard');

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200/70 bg-white/80 backdrop-blur-xl supports-[backdrop-filter]:bg-white/75 shadow-xs">
      <div className="flex h-16 items-center justify-between px-4 sm:px-6 max-w-7xl mx-auto w-full">
        <div className="flex items-center gap-3 sm:gap-6">
          {showSidebarToggle && (
            <button
              onClick={onToggleSidebar}
              className="lg:hidden p-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              aria-label="Open audit session log"
            >
              <PanelLeft size={18} />
            </button>
          )}

          <Link href="/" className="flex items-center gap-2.5 group">
            <motion.div
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 shadow-md shadow-cyan-500/25"
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
            >
              <span className="font-bold text-white text-sm">P</span>
            </motion.div>
            <span className="text-lg sm:text-xl font-bold tracking-tight bg-gradient-to-r from-slate-900 via-cyan-700 to-blue-700 bg-clip-text text-transparent">
              Pro Auditor
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden sm:flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/60">
            <Link
              href="/"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                isHome
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HomeIcon size={15} />
              Overview
            </Link>
            <Link
              href="/dashboard"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                isDashboard
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutDashboard size={15} />
              Dashboard
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          {!isDashboard && (
            <Link
              href="/dashboard"
              className="hidden md:inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:border-cyan-300 hover:text-cyan-700 transition-colors shadow-xs"
            >
              Open Workspace
            </Link>
          )}

          <Show when="signed-out">
            <SignInButton mode="modal">
              <button className="rounded-full px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer">
                Sign In
              </button>
            </SignInButton>
            <SignUpButton mode="modal">
              <motion.button
                className="rounded-full px-4 sm:px-5 py-2 text-sm font-semibold text-white bg-gradient-to-r from-cyan-600 to-blue-600 shadow-md shadow-cyan-500/25 hover:shadow-cyan-500/40 transition-all border border-cyan-400/30 cursor-pointer"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                Get Started
              </motion.button>
            </SignUpButton>
          </Show>

          <Show when="signed-in">
            <div className="flex items-center gap-2.5 rounded-full p-1 pr-3 bg-white/80 border border-slate-200/70 shadow-xs">
              <UserButton
                appearance={{
                  elements: {
                    userButtonAvatarBox: "w-9 h-9 shadow-xs"
                  }
                }}
              />
              <div className="hidden sm:flex flex-col items-start text-xs">
                <span className="font-semibold text-slate-800 leading-none">Signed In</span>
                <span className="text-[11px] text-blue-600 font-medium mt-0.5">Pro Auditor</span>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </header>
  );
}
