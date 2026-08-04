"use client";

import { motion } from 'framer-motion';
// 1. Import the new 'Show' component instead of SignedIn/SignedOut
import { Show, SignInButton, UserButton } from "@clerk/nextjs";

export function Navbar() {
  return (
    <header className="sticky top-0 z-50 w-full border-b border-white/40 bg-white/70 backdrop-blur-xl supports-[backdrop-filter]:bg-white/70 shadow-sm">
      <div className="flex h-16 items-center justify-between px-6">
        <motion.div
          className="flex items-center gap-2"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 shadow-lg shadow-cyan-500/30">
            <span className="font-bold text-white">P</span>
          </div>
          <span className="text-xl font-bold tracking-tight bg-gradient-to-r from-cyan-600 to-blue-600 bg-clip-text text-transparent drop-shadow-sm">
            Pro Auditor
          </span>
        </motion.div>

        <div className="flex items-center gap-4">

          {/* 2. Use <Show when="signed-out"> for logged-out users */}
          <Show when="signed-out">
            <SignInButton mode="modal">
              <motion.button
                className="rounded-full px-5 py-2 text-sm font-semibold text-white bg-gradient-to-r from-cyan-500 to-blue-600 shadow-lg shadow-cyan-500/30 hover:shadow-cyan-500/50 transition-all border border-cyan-400/30"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
              >
                Sign In
              </motion.button>
            </SignInButton>
          </Show>

          {/* 3. Use <Show when="signed-in"> for logged-in users */}
          <Show when="signed-in">
            <motion.div
              className="flex items-center gap-3 rounded-full p-1 pr-4 hover:bg-white/80 transition-colors border border-transparent hover:border-cyan-200/50 shadow-sm"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
            >
              <UserButton
                appearance={{
                  elements: {
                    userButtonAvatarBox: "w-10 h-10 shadow-sm"
                  }
                }}
              />
              <div className="flex flex-col items-start text-sm">
                <span className="font-semibold text-gray-800 leading-none">Welcome back</span>
                <span className="text-xs text-blue-600 font-medium mt-1">Pro Auditor User</span>
              </div>
            </motion.div>
          </Show>

        </div>
      </div>
    </header>
  );
}