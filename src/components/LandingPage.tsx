"use client";

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Show, SignInButton, SignUpButton } from '@clerk/nextjs';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  GitBranch,
  Globe,
  HelpCircle,
  Mic,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
} from 'lucide-react';

const CAPABILITIES = [
  {
    icon: Mic,
    accent: 'text-cyan-600 bg-cyan-50 border-cyan-200/80',
    title: 'Multilingual Speech & Text Auditing',
    description:
      'Dictate directly with AssemblyAI or Sarvam AI, or paste raw transcripts and export structured audits in 11 languages.',
  },
  {
    icon: Users,
    accent: 'text-blue-600 bg-blue-50 border-blue-200/80',
    title: 'Language & Speaker Detection',
    description:
      'Schema-ready support for automatic detected languages and speaker-attributed segments across complex multi-party calls.',
  },
  {
    icon: CheckCircle2,
    accent: 'text-emerald-600 bg-emerald-50 border-emerald-200/80',
    title: 'Action Items vs. Decision Scenarios',
    description:
      'Strictly separates concrete commitments from conditional trade-offs—promote or demote items interactively in one click.',
  },
  {
    icon: Target,
    accent: 'text-indigo-600 bg-indigo-50 border-indigo-200/80',
    title: 'Real-Time Assumption Refinement',
    description:
      'Correct budgets, dates, or missing facts inline and regenerate validated JSON without losing your original session context.',
  },
  {
    icon: GitBranch,
    accent: 'text-violet-600 bg-violet-50 border-violet-200/80',
    title: 'Visual Flowcharts & Exports',
    description:
      'Built for Mermaid process flowchart mapping alongside one-click branded PDF, Word (.docx), and plain-text (.txt) exports.',
  },
  {
    icon: ShieldCheck,
    accent: 'text-slate-700 bg-slate-100 border-slate-200',
    title: 'User-Scoped Turso History',
    description:
      'Clerk-authenticated audit logs stored in Turso SQLite with IST timestamps, confidence scoring, and automatic 25-session retention.',
  },
] as const;

const MODEL_PILLS = [
  'Google Gemini 3.6 Flash',
  'Claude Sonnet 5',
  'OpenAI GPT-5.5',
  'DeepSeek V3',
  'Meta Muse Ember 1.1 (1.05M Free)',
  'NVIDIA Nemotron 3 Ultra (1M Free)',
  'NVIDIA Nemotron 3.5 Super VL (1M Free)',
  'NVIDIA Nemotron 3.5 Lightning (1M Free)',
] as const;

export function LandingPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-16 sm:space-y-24">
      {/* Hero Section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="lg:col-span-7 space-y-6"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-200 bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-cyan-800 shadow-xs">
            <Sparkles size={14} className="text-cyan-600" />
            <span>Executive Speech &amp; Document Intelligence</span>
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold tracking-tight text-slate-900 leading-[1.08]">
            Turn chaotic transcripts into{' '}
            <span className="bg-gradient-to-r from-cyan-600 via-blue-600 to-indigo-600 bg-clip-text text-transparent">
              auditable decisions.
            </span>
          </h1>

          <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
            AI Pro Auditor ingests messy meetings, multilingual dictation, and scattered notes—separating verified Action Items from unresolved Decision Scenarios with confidence scoring, inline assumption refinement, and instant executive exports.
          </p>

          <div className="flex flex-wrap items-center gap-3.5 pt-1">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 px-6 py-3.5 text-sm sm:text-base font-semibold text-white shadow-lg shadow-cyan-500/25 hover:shadow-cyan-500/40 transition-all"
            >
              <span>Launch Audit Workspace</span>
              <ArrowRight size={18} />
            </Link>

            <Show when="signed-out">
              <SignUpButton mode="modal">
                <button className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm sm:text-base font-semibold text-slate-800 shadow-xs hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer">
                  Create Free Account
                </button>
              </SignUpButton>
              <SignInButton mode="modal">
                <button className="inline-flex items-center px-4 py-3.5 text-sm font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer">
                  Sign In
                </button>
              </SignInButton>
            </Show>

            <Show when="signed-in">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm sm:text-base font-semibold text-slate-700 shadow-xs hover:bg-slate-50 transition-colors"
              >
                Continue Session Log
              </Link>
            </Show>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs sm:text-sm text-slate-500 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <Globe size={15} className="text-cyan-600" />
              11 Output Languages
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Cpu size={15} className="text-blue-600" />
              1M+ Context Models
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Download size={15} className="text-indigo-600" />
              PDF, DOCX &amp; TXT
            </span>
          </div>
        </motion.div>

        {/* Static Executive Product Preview Card (zero runtime fetch, zero CLS) */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.06 }}
          className="lg:col-span-5"
        >
          <div className="rounded-2xl border border-slate-200/80 bg-white/90 backdrop-blur-xl shadow-2xl shadow-slate-900/5 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/70">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Live Audit Preview</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">Q4 Cloud &amp; Budget Review</p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700">
                0.94 High Confidence
              </span>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <span className="rounded-lg bg-cyan-50 text-cyan-800 border border-cyan-200/70 px-2.5 py-1">
                  Detected: English + Hindi
                </span>
                <span className="rounded-lg bg-slate-100 text-slate-700 border border-slate-200/70 px-2.5 py-1">
                  3 Speakers Segmented
                </span>
                <span className="rounded-lg bg-violet-50 text-violet-700 border border-violet-200/70 px-2.5 py-1">
                  Flowchart Ready
                </span>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="text-emerald-600" />
                  Confirmed Action Items
                </p>
                <div className="space-y-1.5 text-xs text-slate-700">
                  <div className="rounded-lg bg-white px-3 py-2 border border-slate-200/60">
                    Send UI mockups to the design team by tomorrow afternoon.
                  </div>
                  <div className="rounded-lg bg-white px-3 py-2 border border-slate-200/60">
                    Schedule Thursday staging follow-up with engineering &amp; clients.
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5">
                  <HelpCircle size={14} className="text-indigo-600" />
                  Possible Decision Scenarios
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 border border-indigo-100 text-xs text-slate-700">
                  <span>Remain on AWS vs. migrate staging cluster to Azure</span>
                  <span className="text-[11px] font-semibold text-indigo-600 whitespace-nowrap">+ Promote</span>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Capabilities Grid */}
      <section className="space-y-8">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-cyan-700">Platform Architecture</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Built for high-signal auditing from raw audio to signed-off report
          </h2>
          <p className="text-slate-600 text-sm sm:text-base">
            Every extraction enforces strict JSON schema validation, resilient fallback routing, and isolated user history.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {CAPABILITIES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl border border-slate-200/80 bg-white/85 backdrop-blur-md p-6 shadow-sm hover:shadow-md hover:border-cyan-200 transition-all space-y-3"
              >
                <div className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${item.accent}`}>
                  <Icon size={20} />
                </div>
                <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed">{item.description}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Supported Models & Bottom CTA */}
      <section className="rounded-3xl border border-slate-200/80 bg-white/90 backdrop-blur-xl p-6 sm:p-10 shadow-lg space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-blue-600">Multi-Model OpenRouter Engine</p>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              Switch seamlessly between flagship and 1M+ context free models
            </h2>
            <p className="text-sm text-slate-600">
              Resilient fallback routing handles long transcripts cleanly without interrupting your workflow.
            </p>
          </div>

          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 py-3.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap self-start lg:self-auto"
          >
            <span>Open Dashboard</span>
            <ArrowRight size={16} />
          </Link>
        </div>

        <div className="flex flex-wrap gap-2 pt-2">
          {MODEL_PILLS.map((label) => (
            <span
              key={label}
              className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700"
            >
              {label}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
