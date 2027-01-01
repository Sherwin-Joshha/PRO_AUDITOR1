"use client";

import { useMemo, useRef } from 'react';
import { Download, GitBranch, Layers, LayoutGrid, RefreshCw, Sparkles, Workflow } from 'lucide-react';
import { saveAs } from 'file-saver';
import MermaidDiagram from '@/components/MermaidDiagram';
import { sanitizeMermaidLabel, type MermaidFallbackInput } from '@/lib/mermaid';
import type { VisualizationPreference, VisualizationSpec } from '@/types/audit';

interface AdaptiveVisualizationProps {
  spec: VisualizationSpec;
  fallbackInput: MermaidFallbackInput;
  preference: VisualizationPreference;
  onChangePreference: (pref: VisualizationPreference) => void;
  onRevisualize?: () => void;
  isVisualizing?: boolean;
}

const MODE_OPTIONS: ReadonlyArray<{
  id: VisualizationPreference;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: 'auto', label: 'Auto (Recommended)', icon: Sparkles },
  { id: 'flowchart', label: 'Flowchart', icon: GitBranch },
  { id: 'hierarchy', label: 'Hierarchy', icon: Layers },
  { id: 'flow', label: 'Flow', icon: Workflow },
  { id: 'matrix', label: 'Matrix', icon: LayoutGrid },
];

const METRIC_TONE_CLASSES = {
  neutral: 'border-slate-200 bg-white text-slate-900',
  positive: 'border-emerald-200 bg-emerald-50/70 text-emerald-800',
  warning: 'border-amber-200 bg-amber-50/70 text-amber-800',
  danger: 'border-rose-200 bg-rose-50/70 text-rose-800',
} as const;

const MODE_BADGE_LABELS: Record<VisualizationSpec['selectedMode'], string> = {
  flowchart: 'Flowchart',
  hierarchy: 'Hierarchy / Treemap',
  flow: 'Stage Flow',
  matrix: 'Comparison Matrix',
};

export default function AdaptiveVisualization({
  spec,
  fallbackInput,
  preference,
  onChangePreference,
  onRevisualize,
  isVisualizing = false,
}: AdaptiveVisualizationProps) {
  const customSvgRef = useRef<SVGSVGElement | null>(null);

  const hierarchyGroups = useMemo(() => {
    const actionNodes = spec.nodes.filter((n) => n.category === 'action');
    const decisionNodes = spec.nodes.filter((n) => n.category === 'decision');

    const groups = [
      {
        key: 'High',
        label: 'High Priority Actions',
        color: '#e11d48',
        bg: '#fff1f2',
        border: '#fecdd3',
        items: actionNodes.filter((n) => n.priority === 'High'),
      },
      {
        key: 'Medium',
        label: 'Standard Actions',
        color: '#d97706',
        bg: '#fffbeb',
        border: '#fde68a',
        items: actionNodes.filter((n) => !n.priority || n.priority === 'Medium'),
      },
      {
        key: 'Low',
        label: 'Low Priority Actions',
        color: '#475569',
        bg: '#f8fafc',
        border: '#cbd5e1',
        items: actionNodes.filter((n) => n.priority === 'Low'),
      },
      {
        key: 'Decisions',
        label: 'Decision Branches',
        color: '#4f46e5',
        bg: '#eef2ff',
        border: '#c7d2fe',
        items: decisionNodes,
      },
    ].filter((g) => g.items.length > 0);

    return groups;
  }, [spec.nodes]);

  const matrixPriorityCounts = useMemo(() => {
    const counts = { High: 0, Medium: 0, Low: 0, Review: 0 };
    spec.matrix.rows.forEach((row) => {
      const priorityCell = row.cells.find((c) => c.column.toLowerCase().includes('priority'));
      const val = priorityCell?.value || 'Medium';
      if (val === 'High') counts.High++;
      else if (val === 'Low') counts.Low++;
      else if (val === 'Review') counts.Review++;
      else counts.Medium++;
    });
    return counts;
  }, [spec.matrix.rows]);

  const handleDownloadCustomSvg = () => {
    if (!customSvgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(customSvgRef.current);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    saveAs(blob, `Audit_${spec.selectedMode}.svg`);
  };

  return (
    <div className="space-y-4">
      {/* Mode Badge, Rationale & Switcher */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-3 py-1 text-xs font-bold text-white">
              <Sparkles size={12} className="text-cyan-400" />
              {spec.requestedMode === 'auto'
                ? `Auto-Selected: ${MODE_BADGE_LABELS[spec.selectedMode]}`
                : `Mode: ${MODE_BADGE_LABELS[spec.selectedMode]}`}
            </span>
            {spec.modelUsed && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-[11px] font-semibold text-cyan-800">
                Model: {spec.modelUsed}
              </span>
            )}
            <span className="text-xs text-slate-600">{spec.rationale}</span>
          </div>
          {spec.isStale && onRevisualize && (
            <button
              type="button"
              onClick={onRevisualize}
              disabled={isVisualizing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RefreshCw size={13} className={isVisualizing ? 'animate-spin' : ''} />
              {isVisualizing ? 'Re-Visualizing...' : 'Re-Visualize Updated Audit'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = preference === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangePreference(opt.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-cyan-600 text-white border-cyan-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
                }`}
              >
                <Icon size={13} />
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {spec.metrics.slice(0, 4).map((metric) => {
          const toneClass = METRIC_TONE_CLASSES[metric.tone || 'neutral'];
          return (
            <div
              key={metric.label}
              className={`rounded-xl border px-3.5 py-2.5 shadow-xs ${toneClass}`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider opacity-75">
                {metric.label}
              </div>
              <div className="text-lg font-extrabold mt-0.5">{metric.value}</div>
            </div>
          );
        })}
      </div>

      {/* Mode-Specific Renderer */}
      {spec.selectedMode === 'flowchart' || spec.selectedMode === 'flow' ? (
        <MermaidDiagram code={spec.mermaidCode} fallbackInput={fallbackInput} />
      ) : spec.selectedMode === 'hierarchy' ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleDownloadCustomSvg}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Download size={14} />
              Download SVG
            </button>
          </div>

          <div
            data-visualization-svg="true"
            className="w-full overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-4 shadow-inner"
          >
            <svg
              ref={customSvgRef}
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 860 220"
              className="w-full h-auto min-w-[540px]"
            >
              <rect width="860" height="220" rx="12" fill="#f8fafc" />
              <text x="20" y="28" fill="#0f172a" fontFamily="Arial, sans-serif" fontSize="13" fontWeight="700">
                PRIORITY &amp; TOPIC HIERARCHY BREAKDOWN
              </text>
              {(() => {
                const total = Math.max(
                  1,
                  hierarchyGroups.reduce((sum, g) => sum + g.items.length, 0)
                );
                let cursorX = 20;
                const usableW = 820 - Math.max(0, hierarchyGroups.length - 1) * 10;
                return hierarchyGroups.map((group) => {
                  const tileW = Math.max(120, Math.round((group.items.length / total) * usableW));
                  const clampedW = Math.min(tileW, 840 - cursorX);
                  const x = cursorX;
                  cursorX += clampedW + 10;
                  return (
                    <g key={group.key}>
                      <rect
                        x={x}
                        y={44}
                        width={Math.max(90, clampedW)}
                        height={156}
                        rx={10}
                        fill={group.bg}
                        stroke={group.border}
                        strokeWidth={1.5}
                      />
                      <text
                        x={x + 12}
                        y={68}
                        fill={group.color}
                        fontFamily="Arial, sans-serif"
                        fontSize="12"
                        fontWeight="700"
                      >
                        {group.label} ({group.items.length})
                      </text>
                      {group.items.slice(0, 4).map((item, idx) => (
                        <text
                          key={item.id}
                          x={x + 12}
                          y={94 + idx * 24}
                          fill="#1e293b"
                          fontFamily="Arial, sans-serif"
                          fontSize="11"
                        >
                          • {sanitizeMermaidLabel(item.label, Math.max(18, Math.floor(clampedW / 7)))}
                        </text>
                      ))}
                    </g>
                  );
                });
              })()}
            </svg>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {hierarchyGroups.map((group) => (
              <div
                key={group.key}
                className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-2 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider" style={{ color: group.color }}>
                    {group.label}
                  </span>
                  <span className="text-xs font-bold text-slate-500">{group.items.length}</span>
                </div>
                <ul className="space-y-1.5 text-xs text-slate-700">
                  {group.items.map((item) => (
                    <li key={item.id} className="rounded-lg bg-slate-50 px-2.5 py-1.5 border border-slate-100">
                      {item.label}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleDownloadCustomSvg}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Download size={14} />
              Download SVG
            </button>
          </div>

          <div
            data-visualization-svg="true"
            className="w-full overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-4 shadow-inner"
          >
            <svg
              ref={customSvgRef}
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 860 155"
              className="w-full h-auto min-w-[520px]"
            >
              <rect width="860" height="155" rx="12" fill="#f8fafc" />
              <text x="20" y="28" fill="#0f172a" fontFamily="Arial, sans-serif" fontSize="13" fontWeight="700">
                ACTION &amp; DECISION MATRIX DISTRIBUTION
              </text>
              {[
                { label: 'High Priority', count: matrixPriorityCounts.High, color: '#e11d48', bg: '#fff1f2' },
                { label: 'Medium Priority', count: matrixPriorityCounts.Medium, color: '#d97706', bg: '#fffbeb' },
                { label: 'Low Priority', count: matrixPriorityCounts.Low, color: '#475569', bg: '#f1f5f9' },
                { label: 'Decision Review', count: matrixPriorityCounts.Review, color: '#4f46e5', bg: '#eef2ff' },
              ].map((bar, idx) => {
                const x = 20 + idx * 208;
                const maxBar = Math.max(1, spec.matrix.rows.length);
                const fillW = Math.round((bar.count / maxBar) * 168);
                return (
                  <g key={bar.label}>
                    <rect x={x} y={44} width="196" height="90" rx="10" fill={bar.bg} stroke="#cbd5e1" />
                    <text x={x + 14} y={68} fill={bar.color} fontFamily="Arial, sans-serif" fontSize="12" fontWeight="700">
                      {bar.label}
                    </text>
                    <text x={x + 14} y={96} fill="#0f172a" fontFamily="Arial, sans-serif" fontSize="22" fontWeight="800">
                      {bar.count}
                    </text>
                    <rect x={x + 14} y={110} width="168" height="8" rx="4" fill="#e2e8f0" />
                    <rect x={x + 14} y={110} width={fillW} height="8" rx="4" fill={bar.color} />
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200/80 bg-white shadow-xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider">
                  <th className="py-2.5 px-3 font-bold">Item / Commitment</th>
                  {spec.matrix.columns.map((col) => (
                    <th key={col} className="py-2.5 px-3 font-bold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {spec.matrix.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-medium text-slate-800 max-w-md">{row.rowLabel}</td>
                    {row.cells.map((cell, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full font-semibold ${
                            cell.value === 'High'
                              ? 'bg-rose-50 text-rose-700'
                              : cell.value === 'Confirmed Action'
                              ? 'bg-emerald-50 text-emerald-700'
                              : cell.value === 'Decision Scenario' || cell.value === 'Review'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {cell.value}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
