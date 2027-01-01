"use client";

import { useEffect, useId, useState } from 'react';
import mermaid from 'mermaid';
import { Check, Copy, Download, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { saveAs } from 'file-saver';
import { buildFallbackMermaid, type MermaidFallbackInput } from '@/lib/mermaid';

interface MermaidDiagramProps {
  code: string;
  fallbackInput: MermaidFallbackInput;
}

let mermaidInitialized = false;

export default function MermaidDiagram({ code, fallbackInput }: MermaidDiagramProps) {
  const reactId = useId().replace(/:/g, '');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [activeCode, setActiveCode] = useState<string>(code);
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function renderDiagram() {
      if (!mermaidInitialized) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'neutral',
          flowchart: {
            useMaxWidth: true,
            htmlLabels: false,
            curve: 'basis',
          },
        });
        mermaidInitialized = true;
      }

      const tryRender = async (diagramSource: string, suffix: string) => {
        const renderId = `pro-auditor-mermaid-${reactId}-${suffix}-${Date.now()}`;
        return mermaid.render(renderId, diagramSource);
      };

      try {
        const result = await tryRender(code, 'primary');
        if (!cancelled) {
          setSvgMarkup(result.svg);
          setActiveCode(code);
          setRenderError(null);
        }
      } catch {
        // Fallback deterministically if LLM-generated Mermaid syntax is invalid.
        const fallbackCode = buildFallbackMermaid(fallbackInput);
        try {
          const fallbackResult = await tryRender(fallbackCode, 'fallback');
          if (!cancelled) {
            setSvgMarkup(fallbackResult.svg);
            setActiveCode(fallbackCode);
            setRenderError(null);
          }
        } catch (fallbackErr: unknown) {
          if (!cancelled) {
            const msg = fallbackErr instanceof Error ? fallbackErr.message : 'Unable to render diagram.';
            setRenderError(msg);
          }
        }
      }
    }

    renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [code, fallbackInput, reactId]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS contexts; ignore silently.
    }
  };

  const handleDownloadSvg = () => {
    if (!svgMarkup) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    saveAs(blob, 'Audit_Flowchart.svg');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="px-2 text-xs font-semibold text-slate-600 min-w-[46px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
            title="Reset zoom"
            aria-label="Reset zoom"
          >
            <RotateCcw size={13} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
            {copied ? 'Copied Mermaid' : 'Copy Mermaid'}
          </button>
          <button
            type="button"
            onClick={handleDownloadSvg}
            disabled={!svgMarkup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Download size={14} />
            Download SVG
          </button>
        </div>
      </div>

      {renderError ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 space-y-2">
          <p className="font-semibold">Diagram preview unavailable ({renderError})</p>
          <pre className="bg-white/80 p-3 rounded-lg border border-amber-100 overflow-x-auto text-slate-700">
            {activeCode}
          </pre>
        </div>
      ) : svgMarkup ? (
        <div className="w-full overflow-auto rounded-xl border border-slate-200/80 bg-white p-4 shadow-inner">
          <div
            data-visualization-svg="true"
            className="mx-auto flex justify-center origin-top transition-transform duration-150"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </div>
      ) : (
        <div className="h-40 rounded-xl border border-slate-200/80 bg-slate-50/70 flex items-center justify-center text-xs font-medium text-slate-500">
          Rendering flowchart...
        </div>
      )}
    </div>
  );
}
