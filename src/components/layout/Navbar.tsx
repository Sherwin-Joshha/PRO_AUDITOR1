"use client";

import { motion } from 'framer-motion';
// 1. Import the new 'Show' component instead of SignedIn/SignedOut
import { Show, SignInButton, UserButton } from "@clerk/nextjs";

export function Navbar() {
  return (
    <header className="sticky top-0 z-50 w-full border-b border-white/20 bg-white/40 backdrop-blur-xl supports-[backdrop-filter]:bg-white/40">
      <div className="flex h-16 items-center justify-between px-6">
        <motion.div
          className="flex items-center gap-2"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 shadow-lg shadow-blue-500/20">
            <span className="font-bold text-white">P</span>
          </div>
          <span className="text-xl font-bold tracking-tight bg-gradient-to-r from-blue-700 to-purple-700 bg-clip-text text-transparent">
            Pro Auditor
          </span>
        </motion.div>

        <div className="flex items-center gap-4">

          {/* 2. Use <Show when="signed-out"> for logged-out users */}
          <Show when="signed-out">
            <SignInButton mode="modal">
              <motion.button
                className="rounded-full px-5 py-2 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-purple-600 shadow-md shadow-blue-500/20 hover:shadow-lg transition-all"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
              >
                Sign In
              </motion.button>
            </SignInButton>
          </Show>

          {/* 3. Use <Show when="signed-in"> for logged-in users */}
          <Show when="signed-in">
            <motion.div
              className="flex items-center gap-3 rounded-full p-1 pr-4 hover:bg-white/50 transition-colors border border-transparent hover:border-white/40 shadow-sm"
              whileHover={{ scale: 1.02 }}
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