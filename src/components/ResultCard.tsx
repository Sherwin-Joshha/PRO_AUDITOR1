"use client";

import { useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence, TargetAndTransition, Variants } from 'framer-motion';
import {
  ShieldAlert,
  RotateCw,
  Code2,
  CheckCircle2,
  Circle,
  ScanText,
  Crosshair,
  Radar,
  AlertCircle,
  Download,
  Plus,
  HelpCircle,
  GitBranch,
  User,
  CalendarClock,
  Search,
  X,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  MessageSquareWarning,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAuditStore, type AuditResult } from '@/store/useAuditStore';
import { formatISTDate } from '@/lib/date';
import { SAME_AS_INPUT_LANGUAGE } from '@/lib/language';
import { resolveActionItemMeta } from '@/lib/actionMeta';
import { captureVisualizationAsPng } from '@/lib/exportImage';
import { lookupAuditItemDiff } from '@/lib/refinementDiff';

const NON_LATIN_UNICODE_RE = /[\u0900-\u0DFF\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;

function formatAiProviderDisplay(provider?: string | null): string {
  if (!provider) return 'AI Provider';
  if (provider === 'openrouter') return 'OpenRouter';
  if (provider === 'vercel_gateway') return 'Vercel AI Gateway';
  if (provider === 'gemini') return 'Google AI Studio';
  if (provider === 'huggingface') return 'Hugging Face';
  return provider;
}

function renderUnicodeParagraphToPng(
  paragraphs: string[],
  options: { fontSizePx?: number; color?: string; bold?: boolean } = {}
): { dataUrl: string; widthMm: number; heightMm: number } | null {
  if (typeof document === 'undefined' || paragraphs.length === 0) return null;
  try {
    const scale = 2;
    const widthPx = 640;
    const fontSizePx = options.fontSizePx ?? 14;
    const lineHeightPx = Math.round(fontSizePx * 1.48);
    const font = `${options.bold ? '700 ' : ''}${fontSizePx}px "Noto Sans Devanagari", "Noto Sans Kannada", "Noto Sans Tamil", "Noto Sans Telugu", "Segoe UI", system-ui, sans-serif`;

    const measureCanvas = document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    if (!measureCtx) return null;
    measureCtx.font = font;

    const wrappedLines: string[] = [];
    for (const para of paragraphs) {
      const hardLines = String(para || '').split('\n');
      for (const hardLine of hardLines) {
        const words = hardLine.split(/\s+/).filter(Boolean);
        if (words.length === 0) {
          wrappedLines.push('');
          continue;
        }
        let current = words[0];
        for (let i = 1; i < words.length; i++) {
          const candidate = `${current} ${words[i]}`;
          if (measureCtx.measureText(candidate).width <= widthPx - 8) {
            current = candidate;
          } else {
            wrappedLines.push(current);
            current = words[i];
          }
        }
        wrappedLines.push(current);
      }
    }

    if (wrappedLines.length === 0) return null;
    const heightPx = Math.max(lineHeightPx + 4, wrappedLines.length * lineHeightPx + 6);
    const canvas = document.createElement('canvas');
    canvas.width = widthPx * scale;
    canvas.height = heightPx * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.fillStyle = options.color || '#1e293b';
    ctx.font = font;
    ctx.textBaseline = 'top';

    wrappedLines.forEach((line, idx) => {
      ctx.fillText(line, 2, idx * lineHeightPx + 2);
    });

    const widthMm = 170;
    const heightMm = (heightPx / widthPx) * widthMm;
    return { dataUrl: canvas.toDataURL('image/png'), widthMm, heightMm };
  } catch {
    return null;
  }
}
import {
  computeContextMatchScore,
  findMatchingTranscriptLines,
  parseTranscriptLines,
} from '@/lib/contextMatch';
import { TtsPlayerBar } from '@/components/TtsPlayerBar';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useUser } from '@clerk/nextjs';

const AdaptiveVisualization = dynamic(() => import('@/components/AdaptiveVisualization'), {
  ssr: false,
  loading: () => (
    <div className="h-52 rounded-xl border border-slate-200/80 bg-slate-50/70 flex items-center justify-center text-xs font-medium text-slate-500">
      Loading adaptive visualization...
    </div>
  ),
});

type DisplayableAuditResult = AuditResult & {
  summary?: string;
  action_items?: string[];
  possible_action_items?: string[];
  key_points?: string[];
  confidence?: number;
};

interface ResultCardProps {
  result: DisplayableAuditResult;
  format: 'Paragraph' | 'Bullet Points';
  onRegenerate: () => void;
  isLoading: boolean;
}

const PRIORITY_BADGE_STYLES = {
  High: 'bg-rose-50 text-rose-700 border-rose-200',
  Medium: 'bg-amber-50 text-amber-700 border-amber-200',
  Low: 'bg-slate-100 text-slate-600 border-slate-200',
} as const;

export function ResultCard({ result, format, onRegenerate, isLoading }: ResultCardProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [activeTab, setActiveTab] = useState<'report' | 'flowchart'>('report');
  const [checkedItems, setCheckedItems] = useState<number[]>([]);
  const [isVisualizing, setIsVisualizing] = useState(false);
  const [visualizeError, setVisualizeError] = useState<string | null>(null);
  const [showChangesOnly, setShowChangesOnly] = useState(false);
  const {
    promotePossibleActionItem,
    demoteActionItem,
    demoteMainActionItem,
    targetLanguage,
    activeAuditText,
    rawTranscript,
    speakerSegments,
    highlightedContextQuery,
    setHighlightedContextQuery,
    visualizationPreference,
    setVisualizationPreference,
    applyGeneratedVisualization,
    refinementDiff,
    clearRefinementDiff,
  } = useAuditStore(
    useShallow((state) => ({
      promotePossibleActionItem: state.promotePossibleActionItem,
      demoteActionItem: state.demoteActionItem,
      demoteMainActionItem: state.demoteMainActionItem,
      targetLanguage: state.targetLanguage,
      activeAuditText: state.activeAuditText,
      rawTranscript: state.rawTranscript,
      speakerSegments: state.speakerSegments,
      highlightedContextQuery: state.highlightedContextQuery,
      setHighlightedContextQuery: state.setHighlightedContextQuery,
      visualizationPreference: state.visualizationPreference,
      setVisualizationPreference: state.setVisualizationPreference,
      applyGeneratedVisualization: state.applyGeneratedVisualization,
      refinementDiff: state.refinementDiff,
      clearRefinementDiff: state.clearRefinementDiff,
    }))
  );
  const { user } = useUser();

  const toggleCheck = useCallback((index: number) => {
    setCheckedItems((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  }, []);

  const handleDemoteMainItem = useCallback(
    (index: number) => {
      setCheckedItems((prev) =>
        prev
          .filter((i) => i !== index)
          .map((i) => (i > index ? i - 1 : i))
      );
      demoteMainActionItem(index);
    },
    [demoteMainActionItem]
  );

  const summaryForDisplay =
    typeof result?.summary_translated === 'string' && result.summary_translated
      ? result.summary_translated
      : typeof result?.summary === 'string'
      ? result.summary
      : typeof result?.summary_english === 'string'
      ? result.summary_english
      : '';
  const resultActionItemsTr = result?.action_items_translated;
  const resultActionItemsLegacy = result?.action_items;
  const resultPromotedActionItemsTr = result?.promoted_action_items_translated;
  const resultPossibleActionItemsTr = result?.possible_action_items_translated;
  const resultPossibleActionItemsLegacy = result?.possible_action_items;

  const rawActionItems = useMemo(() => {
    const candidate = Array.isArray(resultActionItemsTr)
      ? resultActionItemsTr
      : Array.isArray(resultActionItemsLegacy)
      ? resultActionItemsLegacy
      : [];
    return candidate.filter((x): x is string => typeof x === 'string');
  }, [resultActionItemsTr, resultActionItemsLegacy]);
  const promotedActionItems = useMemo(() => {
    const candidate = Array.isArray(resultPromotedActionItemsTr)
      ? resultPromotedActionItemsTr
      : [];
    return candidate.filter((x): x is string => typeof x === 'string');
  }, [resultPromotedActionItemsTr]);
  const actionItemsForDisplay = useMemo(
    () => [...rawActionItems, ...promotedActionItems],
    [rawActionItems, promotedActionItems]
  );
  const possibleItemsForDisplay = useMemo(() => {
    const candidate = Array.isArray(resultPossibleActionItemsTr)
      ? resultPossibleActionItemsTr
      : Array.isArray(resultPossibleActionItemsLegacy)
      ? resultPossibleActionItemsLegacy
      : [];
    return candidate.filter((x): x is string => typeof x === 'string');
  }, [resultPossibleActionItemsTr, resultPossibleActionItemsLegacy]);

  const resultOpenQuestionsTr = result?.open_questions_and_blockers_translated;
  const resultOpenQuestionsEn = result?.open_questions_and_blockers_english;

  const openQuestionsForDisplay = useMemo(() => {
    const candidate = Array.isArray(resultOpenQuestionsTr)
      ? resultOpenQuestionsTr
      : Array.isArray(resultOpenQuestionsEn)
      ? resultOpenQuestionsEn
      : [];
    return candidate.filter((x): x is string => typeof x === 'string');
  }, [resultOpenQuestionsTr, resultOpenQuestionsEn]);

  const actionItemMetaList = useMemo(
    () =>
      resolveActionItemMeta(
        rawActionItems,
        result?.actionItemMeta,
        result?.speakerSegments ?? speakerSegments
      ),
    [rawActionItems, result?.actionItemMeta, result?.speakerSegments, speakerSegments]
  );

  const possibleItemMetaList = useMemo(
    () =>
      resolveActionItemMeta(
        possibleItemsForDisplay,
        null,
        result?.speakerSegments ?? speakerSegments
      ),
    [possibleItemsForDisplay, result?.speakerSegments, speakerSegments]
  );

  const transcriptLines = useMemo(
    () =>
      parseTranscriptLines(
        activeAuditText || rawTranscript || '',
        result?.speakerSegments ?? speakerSegments
      ),
    [activeAuditText, rawTranscript, result?.speakerSegments, speakerSegments]
  );

  const matchedTranscriptLines = useMemo(
    () =>
      highlightedContextQuery
        ? findMatchingTranscriptLines(highlightedContextQuery, transcriptLines, 3)
        : [],
    [highlightedContextQuery, transcriptLines]
  );

  const resultKeyPoints = result?.key_points;
  const resultDetectedLanguages = result?.detectedLanguages;
  const resultSpeakerSegments = result?.speakerSegments;

  const summaryBullets = useMemo(() => {
    if (resultKeyPoints?.length) return resultKeyPoints;
    return summaryForDisplay
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [resultKeyPoints, summaryForDisplay]);

  const mermaidFallbackInput = useMemo(
    () => ({
      summary: summaryForDisplay,
      actionItems: actionItemsForDisplay,
      possibleActionItems: possibleItemsForDisplay,
    }),
    [summaryForDisplay, actionItemsForDisplay, possibleItemsForDisplay]
  );

  const resultRecordId = result?.recordId ?? null;
  const resultSentiment = result?.sentiment;
  const resultConfidenceScore = result?.confidence_score;
  const resultVisualizationSpec = result?.visualizationSpec ?? null;
  const resultFlowchartMermaid = result?.flowchartMermaid ?? null;
  const resolvedVisualizationSpec = resultVisualizationSpec;
  const resolvedMermaidCode = resultFlowchartMermaid || resolvedVisualizationSpec?.mermaidCode || null;

  const handleVisualize = useCallback(async () => {
    if (!summaryForDisplay || isVisualizing) return;
    setIsVisualizing(true);
    setVisualizeError(null);

    try {
      const res = await fetch('/api/visualize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: summaryForDisplay,
          action_items: actionItemsForDisplay,
          possible_action_items: possibleItemsForDisplay,
          open_questions_and_blockers: openQuestionsForDisplay,
          targetLanguage,
          detectedLanguages: resultDetectedLanguages ?? null,
          speakerSegments: resultSpeakerSegments ?? speakerSegments,
          actionItemMeta: actionItemMetaList,
          sentiment: resultSentiment,
          confidence_score: resultConfidenceScore,
          visualizationMode: visualizationPreference,
          auditId: resultRecordId,
        }),
      });

      const rawText = await res.text();
      let payload: {
        data?: { visualizationSpec?: NonNullable<AuditResult['visualizationSpec']> };
        error?: string;
        details?: string;
      } | null = null;
      try {
        payload = JSON.parse(rawText);
      } catch {
        setVisualizeError(`Visualization server returned non-JSON response (HTTP ${res.status}).`);
        return;
      }

      if (!res.ok || !payload?.data?.visualizationSpec) {
        setVisualizeError(payload?.error || 'Could not generate diagram visualization.');
        return;
      }

      applyGeneratedVisualization(payload.data.visualizationSpec);
      setActiveTab('flowchart');
    } catch (err) {
      setVisualizeError(err instanceof Error ? err.message : 'Network error generating visualization.');
    } finally {
      setIsVisualizing(false);
    }
  }, [
    actionItemMetaList,
    actionItemsForDisplay,
    applyGeneratedVisualization,
    isVisualizing,
    openQuestionsForDisplay,
    possibleItemsForDisplay,
    resultConfidenceScore,
    resultRecordId,
    resultSentiment,
    resultDetectedLanguages,
    resultSpeakerSegments,
    speakerSegments,
    summaryForDisplay,
    targetLanguage,
    visualizationPreference,
  ]);

  const allExportActionItems = useMemo(
    () => actionItemsForDisplay,
    [actionItemsForDisplay]
  );

  const exportMetaNotes = useMemo(() => {
    const detectedLangs = resultDetectedLanguages?.length
      ? resultDetectedLanguages.join(' + ')
      : null;
    const speakerLines = (resultSpeakerSegments ?? speakerSegments)
      ?.slice(0, 6)
      .map((s) => (s.language ? `${s.speaker} [${s.language}]: ${s.text}` : `${s.speaker}: ${s.text}`));
    const flowchartSummary = `${actionItemsForDisplay.length} confirmed action item(s) and ${possibleItemsForDisplay.length} decision branch(es) mapped.`;
    return { detectedLangs, speakerLines, flowchartSummary };
  }, [
    actionItemsForDisplay.length,
    possibleItemsForDisplay.length,
    resultDetectedLanguages,
    resultSpeakerSegments,
    speakerSegments,
  ]);

  const formatExportActionLine = useCallback(
    (item: string, idx: number) => {
      const meta = actionItemMetaList[idx];
      if (!meta) return item;
      const tags = [
        meta.priority ? `Priority: ${meta.priority}` : null,
        meta.owner ? `Owner: ${meta.owner}` : null,
        meta.dueHint ? `Due: ${meta.dueHint}` : null,
      ].filter(Boolean);
      return tags.length > 0 ? `${item} [${tags.join(' | ')}]` : item;
    },
    [actionItemMetaList]
  );

  const exportPDF = useCallback(async () => {
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF();
    doc.setTextColor(220, 38, 38);
    let y = 20;

    const ensurePageSpace = (needed = 14) => {
      if (y + needed > 275) {
        doc.addPage();
        y = 20;
      }
    };

    const writePdfBlock = (
      paragraphs: string | string[],
      fontSizePt = 12,
      lineStep = 6,
      options: { bold?: boolean; hexColor?: string } = {}
    ) => {
      const list = (Array.isArray(paragraphs) ? paragraphs : [paragraphs]).filter(Boolean);
      if (list.length === 0) return;

      const hasUnicodeIndic = list.some((line) => NON_LATIN_UNICODE_RE.test(line));
      if (hasUnicodeIndic) {
        // Chunk paragraphs into groups so multi-page Unicode text never overflows a single PDF page
        const chunkSize = 6;
        for (let i = 0; i < list.length; i += chunkSize) {
          const chunk = list.slice(i, i + chunkSize);
          const rendered = renderUnicodeParagraphToPng(chunk, {
            fontSizePx: Math.round(fontSizePt * 1.18),
            color: options.hexColor || '#1e293b',
            bold: options.bold,
          });
          if (rendered) {
            ensurePageSpace(rendered.heightMm + 4);
            doc.addImage(rendered.dataUrl, 'PNG', 20, y, rendered.widthMm, rendered.heightMm);
            y += rendered.heightMm + 2;
            continue;
          }
          // Non-canvas fallback
          doc.setFontSize(fontSizePt);
          for (const line of chunk) {
            const split = doc.splitTextToSize(line, 170);
            ensurePageSpace(split.length * lineStep + 4);
            doc.text(split, 20, y);
            y += split.length * lineStep + 2;
          }
        }
        return;
      }

      doc.setFontSize(fontSizePt);
      for (const line of list) {
        const split = doc.splitTextToSize(line, 170);
        ensurePageSpace(split.length * lineStep + 4);
        doc.text(split, 20, y);
        y += split.length * lineStep + 2;
      }
    };

    doc.setFontSize(20);
    doc.text("Pro Auditor - Audit Results", 20, y);
    y += 10;
    doc.setFontSize(12);
    doc.text(`Date: ${formatISTDate(new Date())}`, 20, y);
    y += 7;
    if (user) {
      doc.text(`User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})`, 20, y);
      y += 7;
    }
    doc.text(`Output Language: ${targetLanguage}`, 20, y);
    y += 7;
    if (exportMetaNotes.detectedLangs) {
      doc.text(`Detected Input Language(s): ${exportMetaNotes.detectedLangs}`, 20, y);
      y += 7;
    }
    y += 8;

    ensurePageSpace(20);
    doc.setFontSize(16);
    doc.text("Summary", 20, y);
    y += 7;
    writePdfBlock(summaryForDisplay || result?.summary_english || result?.summary || "", 12, 6);
    y += 6;

    if (allExportActionItems.length) {
      ensurePageSpace(18);
      doc.setFontSize(16);
      doc.text("Action Items", 20, y);
      y += 7;
      writePdfBlock(
        allExportActionItems.map((item: string, idx: number) => `• ${formatExportActionLine(item, idx)}`),
        12,
        6
      );
      y += 5;
    }

    if (possibleItemsForDisplay.length) {
      ensurePageSpace(18);
      doc.setFontSize(16);
      doc.text("Possible Action Items", 20, y);
      y += 7;
      writePdfBlock(
        possibleItemsForDisplay.map((item: string) => `• ${item}`),
        12,
        6
      );
      y += 5;
    }

    if (openQuestionsForDisplay.length) {
      ensurePageSpace(18);
      doc.setFontSize(16);
      doc.text("Open Questions & Blockers", 20, y);
      y += 7;
      writePdfBlock(
        openQuestionsForDisplay.map((item: string) => `• ${item}`),
        12,
        6
      );
      y += 5;
    }

    if (exportMetaNotes.speakerLines && exportMetaNotes.speakerLines.length > 0) {
      ensurePageSpace(18);
      doc.setFontSize(16);
      doc.text("Speaker Transcript Highlights", 20, y);
      y += 7;
      writePdfBlock(exportMetaNotes.speakerLines, 11, 5.5);
      y += 4;
    }

    if (resolvedVisualizationSpec) {
      ensurePageSpace(16);
      doc.setFontSize(14);
      doc.text(`Visual Summary & Action Plan (${resolvedVisualizationSpec.selectedMode.toUpperCase()})`, 20, y);
      y += 6;
      writePdfBlock(resolvedVisualizationSpec.rationale, 10, 5, { hexColor: '#475569' });
      y += 2;

      const raster = await captureVisualizationAsPng(resolvedVisualizationSpec);
      if (raster && raster.width > 0 && raster.height > 0) {
        const maxImgW = 170;
        const imgH = Math.min(115, (raster.height / raster.width) * maxImgW);
        const imgW = (raster.width / raster.height) * imgH;
        ensurePageSpace(imgH + 10);
        doc.addImage(raster.dataUrl, 'PNG', 20, y, imgW, imgH);
        y += imgH + 6;
      } else {
        writePdfBlock(exportMetaNotes.flowchartSummary, 11, 5.5);
      }
    }

    doc.save("Audit_Results.pdf");
    setShowExport(false);
  }, [
    allExportActionItems,
    exportMetaNotes,
    formatExportActionLine,
    openQuestionsForDisplay,
    possibleItemsForDisplay,
    resolvedVisualizationSpec,
    result,
    summaryForDisplay,
    targetLanguage,
    user,
  ]);

  const exportDOCX = useCallback(async () => {
    const [{ Document, ImageRun, Packer, Paragraph, TextRun }, { saveAs }, raster] = await Promise.all([
      import('docx'),
      import('file-saver'),
      resolvedVisualizationSpec ? captureVisualizationAsPng(resolvedVisualizationSpec) : Promise.resolve(null),
    ]);

    const docWidthPx = 560;
    const docHeightPx =
      raster && raster.width > 0
        ? Math.max(120, Math.min(380, Math.round((raster.height / raster.width) * docWidthPx)))
        : 220;

    const doc = new Document({
      sections: [{
        properties: {},
        children: [
          new Paragraph({ children: [new TextRun({ text: "Pro Auditor - Audit Results", bold: true, size: 32, color: "2563EB" })] }),
          new Paragraph({ children: [new TextRun({ text: `Date: ${formatISTDate(new Date())}`, color: "2563EB" })] }),
          ...(user ? [new Paragraph({ children: [new TextRun({ text: `User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})`, color: "2563EB" })] })] : []),
          new Paragraph({ children: [new TextRun({ text: `Output Language: ${targetLanguage}`, color: "2563EB" })] }),
          ...(exportMetaNotes.detectedLangs
            ? [new Paragraph({ children: [new TextRun({ text: `Detected Input Language(s): ${exportMetaNotes.detectedLangs}`, color: "2563EB" })] })]
            : []),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "Summary", bold: true, size: 24, color: "2563EB" })] }),
          new Paragraph({ children: [new TextRun({ text: summaryForDisplay || result?.summary_english || result?.summary || "", color: "2563EB" })] }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          ...(allExportActionItems.length ? [
            new Paragraph({ children: [new TextRun({ text: "Action Items", bold: true, size: 24, color: "2563EB" })] }),
            ...allExportActionItems.map((item: string, idx: number) =>
              new Paragraph({ children: [new TextRun({ text: `• ${formatExportActionLine(item, idx)}`, color: "2563EB" })] })
            ),
            new Paragraph({ text: "", spacing: { after: 200 } })
          ] : []),
          ...(possibleItemsForDisplay.length ? [
            new Paragraph({ children: [new TextRun({ text: "Possible Action Items", bold: true, size: 24, color: "2563EB" })] }),
            ...possibleItemsForDisplay.map((item: string) =>
              new Paragraph({ children: [new TextRun({ text: `• ${item}`, color: "2563EB" })] })
            ),
            new Paragraph({ text: "", spacing: { after: 200 } })
          ] : []),
          ...(openQuestionsForDisplay.length ? [
            new Paragraph({ children: [new TextRun({ text: "Open Questions & Blockers", bold: true, size: 24, color: "2563EB" })] }),
            ...openQuestionsForDisplay.map((item: string) =>
              new Paragraph({ children: [new TextRun({ text: `• ${item}`, color: "2563EB" })] })
            ),
            new Paragraph({ text: "", spacing: { after: 200 } })
          ] : []),
          ...(exportMetaNotes.speakerLines && exportMetaNotes.speakerLines.length > 0 ? [
            new Paragraph({ children: [new TextRun({ text: "Speaker Transcript Highlights", bold: true, size: 24, color: "2563EB" })] }),
            ...exportMetaNotes.speakerLines.map((line) =>
              new Paragraph({ children: [new TextRun({ text: line, color: "2563EB" })] })
            ),
            new Paragraph({ text: "", spacing: { after: 200 } })
          ] : []),
          ...(resolvedVisualizationSpec ? [
            new Paragraph({ children: [new TextRun({ text: `Visual Summary & Action Plan (${resolvedVisualizationSpec.selectedMode.toUpperCase()})`, bold: true, size: 22, color: "2563EB" })] }),
            new Paragraph({ children: [new TextRun({ text: resolvedVisualizationSpec.rationale, color: "475569" })] }),
            ...(raster
              ? [
                  new Paragraph({
                    children: [
                      new ImageRun({
                        data: raster.bytes,
                        transformation: { width: docWidthPx, height: docHeightPx },
                        type: 'png',
                      }),
                    ],
                  }),
                ]
              : [new Paragraph({ children: [new TextRun({ text: exportMetaNotes.flowchartSummary, color: "2563EB" })] })]),
          ] : []),
        ]
      }]
    });
    const blob = await Packer.toBlob(doc);
    saveAs(blob, "Audit_Results.docx");
    setShowExport(false);
  }, [
    allExportActionItems,
    exportMetaNotes,
    formatExportActionLine,
    openQuestionsForDisplay,
    possibleItemsForDisplay,
    resolvedVisualizationSpec,
    result,
    summaryForDisplay,
    targetLanguage,
    user,
  ]);

  const exportTXT = useCallback(async () => {
    const { saveAs } = await import('file-saver');
    let txt = `Pro Auditor - Audit Results\nDate: ${formatISTDate(new Date())}\n`;
    if (user) {
      txt += `User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})\n`;
    }
    txt += `Output Language: ${targetLanguage}\n`;
    if (exportMetaNotes.detectedLangs) {
      txt += `Detected Input Language(s): ${exportMetaNotes.detectedLangs}\n`;
    }
    txt += `\nSummary:\n${summaryForDisplay || result?.summary_english || result?.summary || ""}\n\n`;
    if (allExportActionItems.length) {
      txt += `Action Items:\n` + allExportActionItems.map((item: string, idx: number) => `- ${formatExportActionLine(item, idx)}`).join('\n') + `\n\n`;
    }
    if (possibleItemsForDisplay.length) {
      txt += `Possible Action Items:\n` + possibleItemsForDisplay.map((item: string) => `- ${item}`).join('\n') + `\n\n`;
    }
    if (openQuestionsForDisplay.length) {
      txt += `Open Questions & Blockers:\n` + openQuestionsForDisplay.map((item: string) => `- ${item}`).join('\n') + `\n\n`;
    }
    if (exportMetaNotes.speakerLines && exportMetaNotes.speakerLines.length > 0) {
      txt += `Speaker Transcript Highlights:\n` + exportMetaNotes.speakerLines.join('\n') + `\n\n`;
    }
    if (resolvedVisualizationSpec) {
      txt += `Visual Summary & Action Plan (${resolvedVisualizationSpec.selectedMode.toUpperCase()}):\n`;
      if (resolvedVisualizationSpec.modelUsed) {
        txt += `Model: ${resolvedVisualizationSpec.modelUsed}\n`;
      }
      txt += `Rationale: ${resolvedVisualizationSpec.rationale}\n`;
      txt += `Metrics: ${resolvedVisualizationSpec.metrics.map((m) => `${m.label}: ${m.value}`).join(' | ')}\n`;
      txt += `Summary Note: ${exportMetaNotes.flowchartSummary}\n\n`;
      if (resolvedMermaidCode) {
        txt += `Mermaid Diagram:\n${resolvedMermaidCode}\n`;
      }
    }
    const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
    saveAs(blob, "Audit_Results.txt");
    setShowExport(false);
  }, [
    allExportActionItems,
    exportMetaNotes,
    formatExportActionLine,
    openQuestionsForDisplay,
    possibleItemsForDisplay,
    resolvedMermaidCode,
    resolvedVisualizationSpec,
    result,
    summaryForDisplay,
    targetLanguage,
    user,
  ]);

  const ttsLanguage = useMemo(() => {
    if (targetLanguage === SAME_AS_INPUT_LANGUAGE) {
      return result?.detectedLanguages?.[0] || 'English';
    }
    return targetLanguage;
  }, [result?.detectedLanguages, targetLanguage]);

  const ttsActionItemsText = useMemo(
    () => actionItemsForDisplay.map((item, i) => `Action item ${i + 1}: ${item}`).join('. '),
    [actionItemsForDisplay]
  );

  const rawConfidenceValue = Number(result?.confidence_score ?? result?.confidence ?? 0);
  const confidence = Number.isFinite(rawConfidenceValue)
    ? Math.max(0, Math.min(1, rawConfidenceValue))
    : 0;
  let confidenceColor = "text-red-600 bg-red-50 border-red-500/50 shadow-[0_0_15px_rgba(220,38,38,0.3)]";
  let ConfidenceIcon = ShieldAlert;
  let confidenceLabel = "Low Confidence";
  let confidenceAnimation: TargetAndTransition = { x: [-4, 4, -4, 4, 0], transition: { duration: 0.4, ease: "easeInOut" } };

  if (confidence > 0.8) {
    confidenceColor = "text-emerald-500 bg-emerald-50 border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.3)]";
    ConfidenceIcon = Radar;
    confidenceLabel = "High Confidence";
    confidenceAnimation = { scale: [1, 1.03, 1], boxShadow: ["0 0 10px rgba(16,185,129,0.2)", "0 0 20px rgba(16,185,129,0.5)", "0 0 10px rgba(16,185,129,0.2)"], transition: { duration: 2, repeat: Infinity } };
  } else if (confidence >= 0.5) {
    confidenceColor = "text-amber-600 bg-amber-50 border-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.2)]";
    ConfidenceIcon = AlertCircle;
    confidenceLabel = "Moderate Confidence";
    confidenceAnimation = {};
  }

  const containerVariants: Variants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.1 }
    }
  };

  const itemVariants: Variants = {
    hidden: { opacity: 0, y: 12 },
    visible: {
      opacity: 1, y: 0,
      transition: { type: "spring", stiffness: 300, damping: 24 }
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/85 backdrop-blur-xl rounded-2xl border border-slate-200/80 shadow-xl overflow-hidden mb-12 relative"
    >
      {/* Header section */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-6 border-b border-gray-100 bg-gray-50/50 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">Audit Results</h2>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-sm font-medium text-gray-500">Sentiment:</span>
            <span className="capitalize px-2 py-0.5 rounded text-xs font-semibold bg-gray-200 text-gray-700">
              {result?.sentiment || 'Neutral'}
            </span>
            {result?.detectedLanguages && result.detectedLanguages.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cyan-50 text-cyan-800 border border-cyan-200">
                {result.isMixedLanguage || result.detectedLanguages.length > 1
                  ? `Mixed Input: ${result.detectedLanguages.join(' + ')}`
                  : `Input: ${result.detectedLanguages[0]}`}
              </span>
            )}
            {result?.providerUsed && (() => {
              const providerDisplay = formatAiProviderDisplay(result.providerUsed);

              if (result.wasAutoRouted) {
                return (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-amber-50 text-amber-800 border-amber-200"
                    title={
                      result.autoRouteReason
                        ? `${result.autoRouteReason}${result.originalModelRequested ? ` (Requested: ${result.originalModelRequested})` : ''}`
                        : 'Selected model exhausted direct tiers'
                    }
                  >
                    Auto-routed to {result.modelUsed || 'fallback model'} via {providerDisplay} (selected model exhausted)
                  </span>
                );
              }

              return (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                    result.providerUsed === 'openrouter'
                      ? 'bg-slate-100 text-slate-700 border-slate-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                  title={result.modelUsed ? `Model: ${result.modelUsed}` : undefined}
                >
                  via {providerDisplay}
                </span>
              );
            })()}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Export Dropdown */}
          <div className="relative z-50">
            <motion.button
              onClick={() => setShowExport(!showExport)}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white shadow-sm hover:bg-gray-50 text-gray-700 font-semibold transition-colors cursor-pointer"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              <Download size={16} />
              Export Summary
            </motion.button>
            <AnimatePresence>
              {showExport && (
                <motion.div
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 5 }}
                  className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden"
                >
                  <button onClick={exportPDF} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer">Export as PDF (.pdf)</button>
                  <button onClick={exportDOCX} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-600 transition-colors border-t border-gray-50 cursor-pointer">Export as Word (.docx)</button>
                  <button onClick={exportTXT} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 hover:text-gray-800 transition-colors border-t border-gray-50 cursor-pointer">Export as Text (.txt)</button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Trust Indicator */}
          <motion.div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${confidenceColor}`}
            animate={confidenceAnimation}
          >
            <ConfidenceIcon size={20} />
            <div className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-wider">{confidenceLabel}</span>
              <span className="text-sm font-medium leading-none">{confidence.toFixed(2)} Score</span>
            </div>
          </motion.div>
        </div>
      </div>

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="p-6 space-y-6 relative z-10"
      >
        {/* Voice Controls & Report/Flowchart Switcher */}
        <div className="flex flex-col gap-3">
          <TtsPlayerBar
            summaryText={summaryForDisplay}
            actionItemsText={ttsActionItemsText}
            language={ttsLanguage}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 bg-slate-100/90 p-1 rounded-xl border border-slate-200/70">
              <button
                type="button"
                onClick={() => setActiveTab('report')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  activeTab === 'report'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ScanText size={15} />
                Audit Report
              </button>
              {resolvedVisualizationSpec && (
                <button
                  type="button"
                  onClick={() => setActiveTab('flowchart')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    activeTab === 'flowchart'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GitBranch size={15} />
                  Visual Summary ({resolvedVisualizationSpec.selectedMode})
                </button>
              )}
            </div>

            {(!resolvedVisualizationSpec || resolvedVisualizationSpec.isStale) && (
              <button
                type="button"
                onClick={handleVisualize}
                disabled={isVisualizing || !summaryForDisplay}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold tracking-wide shadow-md transition-all cursor-pointer disabled:opacity-50 ${
                  resolvedVisualizationSpec?.isStale
                    ? 'bg-amber-500 text-white hover:bg-amber-600 border border-amber-400'
                    : 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:from-violet-700 hover:to-indigo-700 border border-indigo-400/40'
                }`}
              >
                {isVisualizing ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    VISUALIZING...
                  </>
                ) : resolvedVisualizationSpec?.isStale ? (
                  <>
                    <RefreshCw size={15} />
                    Re-Visualize Updated Audit
                  </>
                ) : (
                  <>
                    <GitBranch size={15} />
                    VISUALIZE
                  </>
                )}
              </button>
            )}
          </div>
          {visualizeError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {visualizeError}
            </div>
          )}
        </div>

        {activeTab === 'flowchart' && resolvedVisualizationSpec ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <GitBranch className="text-violet-600" size={20} />
              <h3 className="text-lg font-bold text-gray-900">Adaptive Visualization</h3>
            </div>
            <ErrorBoundary title="Visualization failed to render cleanly">
              <AdaptiveVisualization
                spec={resolvedVisualizationSpec}
                fallbackInput={mermaidFallbackInput}
                preference={visualizationPreference}
                onChangePreference={setVisualizationPreference}
                onRevisualize={handleVisualize}
                isVisualizing={isVisualizing}
              />
            </ErrorBoundary>
          </section>
        ) : (
          <>
            {/* Subtle Refinement Status Bar & Diff Controls */}
            {refinementDiff && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/75 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-indigo-900">
                    <Sparkles size={14} className="text-indigo-600" />
                    Refinement Applied
                  </span>
                  <span className="text-indigo-800 font-medium">
                    {[
                      refinementDiff.summaryChanged ? 'Summary updated' : null,
                      refinementDiff.counts.updated > 0 ? `${refinementDiff.counts.updated} updated` : null,
                      refinementDiff.counts.added > 0 ? `${refinementDiff.counts.added} added` : null,
                      refinementDiff.counts.removed > 0 ? `${refinementDiff.counts.removed} removed` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No item-level changes detected'}
                  </span>
                  {result?.wasAutoRouted && (
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-amber-200 bg-amber-50 text-amber-800"
                      title={
                        result.autoRouteReason
                          ? `${result.autoRouteReason}${result.originalModelRequested ? ` (Requested: ${result.originalModelRequested})` : ''}`
                          : 'Selected model exhausted direct tiers'
                      }
                    >
                      Refined via {result.modelUsed || 'fallback model'} ({formatAiProviderDisplay(result.providerUsed)}) — selected model exhausted
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowChangesOnly((prev) => !prev)}
                    className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                      showChangesOnly
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                    }`}
                  >
                    {showChangesOnly ? 'Showing Changes Only' : 'Show Changes Only'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowChangesOnly(false);
                      clearRefinementDiff();
                    }}
                    className="px-2.5 py-1 rounded-lg font-semibold border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Clear Highlights
                  </button>
                </div>
              </div>
            )}

            {/* Executive Summary */}
            {(!showChangesOnly || !refinementDiff || refinementDiff.summaryChanged) && (
            <motion.section variants={itemVariants}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <ScanText className="text-cyan-500" size={22} />
                  <h3 className="text-lg font-bold text-gray-900">Executive Summary</h3>
                </div>
                {refinementDiff?.summaryChanged && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-indigo-200 bg-indigo-50 text-indigo-700">
                    <Sparkles size={11} />
                    Summary Updated
                  </span>
                )}
              </div>
              <div className={`text-gray-700 leading-relaxed bg-white/80 p-5 rounded-xl border shadow-sm ${
                refinementDiff?.summaryChanged ? 'border-indigo-300 ring-1 ring-indigo-200/70' : 'border-gray-100'
              }`}>
                {format === 'Paragraph' ? (
                  <p>{summaryForDisplay}</p>
                ) : (
                  <ul className="list-disc pl-5 space-y-2">
                    {summaryBullets.map((pt: string, idx: number) => (
                      <li key={idx}>{pt}</li>
                    ))}
                  </ul>
                )}
              </div>
            </motion.section>
            )}

            {/* Transcript-to-Action Context Highlight Panel */}
            <AnimatePresence>
              {highlightedContextQuery && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="rounded-xl border border-cyan-200 bg-cyan-50/70 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-800">
                      <Search size={13} />
                      Matched Transcript Context
                    </span>
                    <button
                      type="button"
                      onClick={() => setHighlightedContextQuery(null)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-700 hover:text-cyan-900 cursor-pointer"
                    >
                      <X size={13} />
                      Clear
                    </button>
                  </div>
                  {matchedTranscriptLines.length > 0 ? (
                    <div className="space-y-1.5">
                      {matchedTranscriptLines.map((line) => (
                        <div
                          key={line.id}
                          className="rounded-lg bg-white/90 border border-cyan-100 px-3 py-2 text-xs text-slate-700"
                        >
                          {line.speaker && (
                            <span className="font-bold text-cyan-800 mr-1.5">
                              {line.speaker}{line.language ? ` [${line.language}]` : ''}:
                            </span>
                          )}
                          <span>{line.text}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 italic">
                      No direct keyword overlap found in the transcript lines for this selection.
                    </p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Action Items */}
            {(rawActionItems.length > 0 || promotedActionItems.length > 0 || possibleItemsForDisplay.length > 0) && (
              <motion.section variants={itemVariants}>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Crosshair className="text-purple-500" size={22} />
                    <h3 className="text-lg font-bold text-gray-900">Action Items</h3>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    {actionItemsForDisplay.length} confirmed
                  </span>
                </div>
                {actionItemsForDisplay.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-500">
                    No items in Main Action Items. Use <strong>+ Add to Main</strong> below to promote any item, or refine assumptions to confirm an action.
                  </div>
                ) : (
                <div className="space-y-2.5">
                  <AnimatePresence>
                    {rawActionItems.map((item: string, idx: number) => {
                      const isChecked = checkedItems.includes(idx);
                      const meta = actionItemMetaList[idx];
                      const itemId = result?.item_ids?.action?.[idx] ?? meta?.id;
                      const itemDiff = lookupAuditItemDiff(refinementDiff, 'action', itemId, item);
                      if (showChangesOnly && refinementDiff && (!itemDiff || itemDiff.status === 'unchanged')) {
                        return null;
                      }
                      const isContextSelected = highlightedContextQuery === item;
                      const isContextMatched =
                        Boolean(highlightedContextQuery) &&
                        !isContextSelected &&
                        computeContextMatchScore(highlightedContextQuery!, item) > 0;

                      return (
                        <motion.div
                          key={`main-${itemId || idx}-${item.slice(0, 32)}`}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          className={`w-full flex flex-col sm:flex-row sm:items-start justify-between gap-3 p-4 rounded-xl border transition-all ${
                            isChecked
                              ? 'bg-emerald-50/50 border-emerald-200 opacity-75'
                              : isContextSelected || isContextMatched
                              ? 'bg-cyan-50/50 border-cyan-400 shadow-md ring-2 ring-cyan-200/70'
                              : itemDiff?.status === 'added'
                              ? 'bg-emerald-50/40 border-emerald-300 ring-1 ring-emerald-200/70'
                              : itemDiff?.status === 'updated'
                              ? 'bg-indigo-50/40 border-indigo-300 ring-1 ring-indigo-200/70'
                              : 'bg-white/85 border-gray-200 hover:border-cyan-300 hover:shadow-md'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleCheck(idx)}
                            className="flex-1 flex items-start gap-3 text-left cursor-pointer"
                          >
                            <div className="mt-0.5 flex-shrink-0">
                              {isChecked ? (
                                <CheckCircle2 className="text-emerald-500" size={20} />
                              ) : (
                                <Circle className="text-gray-300" size={20} />
                              )}
                            </div>
                            <div className="space-y-2">
                              <span className={`block text-base ${isChecked ? 'line-through text-gray-500' : 'text-gray-800'}`}>
                                {item}
                              </span>
                              {(itemDiff?.status === 'added' || itemDiff?.status === 'updated') && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                      itemDiff.status === 'added'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                    }`}
                                  >
                                    <Sparkles size={11} />
                                    {itemDiff.status === 'added' ? 'Added' : 'Updated'}
                                  </span>
                                  {itemDiff.reason && (
                                    <span className="text-[11px] text-slate-500">{itemDiff.reason}</span>
                                  )}
                                </div>
                              )}
                              {meta && (meta.priority || meta.owner || meta.dueHint || meta.conflictNote || meta.conditionHint || meta.refinedNote) && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {meta.priority && (
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${PRIORITY_BADGE_STYLES[meta.priority]}`}
                                    >
                                      {meta.priority} Priority
                                    </span>
                                  )}
                                  {meta.owner && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-blue-200 bg-blue-50 text-blue-700">
                                      <User size={11} />
                                      {meta.owner}
                                    </span>
                                  )}
                                  {meta.dueHint && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-violet-200 bg-violet-50 text-violet-700">
                                      <CalendarClock size={11} />
                                      {meta.dueHint}
                                    </span>
                                  )}
                                  {meta.conflictNote && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-rose-200 bg-rose-50 text-rose-700">
                                      <AlertTriangle size={11} />
                                      Conflict: {meta.conflictNote}
                                    </span>
                                  )}
                                  {meta.conditionHint && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-indigo-200 bg-indigo-50 text-indigo-700">
                                      <HelpCircle size={11} />
                                      {meta.conditionHint}
                                    </span>
                                  )}
                                  {meta.refinedNote && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-cyan-200 bg-cyan-50 text-cyan-700">
                                      <Sparkles size={11} />
                                      {meta.refinedNote}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5 self-start flex-shrink-0">
                            {transcriptLines.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setHighlightedContextQuery(isContextSelected ? null : item)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                  isContextSelected
                                    ? 'bg-cyan-600 text-white border-cyan-600'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-cyan-300 hover:text-cyan-700'
                                }`}
                                title="Highlight related transcript context"
                              >
                                <Search size={12} />
                                Context
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDemoteMainItem(idx)}
                              className="inline-flex items-center justify-center px-3 py-1 rounded-lg text-xs font-semibold border border-red-200 bg-white text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
                              title="Move item to Possible Action Items"
                            >
                              Remove
                            </button>
                          </div>
                        </motion.div>
                      );
                    })}

                    {/* Promoted Action Items */}
                    {promotedActionItems.map((item: string, idx: number) => (
                      <motion.div
                        key={`promoted-${idx}-${item.slice(0, 32)}`}
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border-2 border-dashed border-purple-300 bg-purple-50/50"
                      >
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex-shrink-0">
                            <Circle className="text-purple-400" size={20} />
                          </div>
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-purple-600 uppercase tracking-wider mb-1">Promoted Task</span>
                            <span className="text-base text-gray-800">{item}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => demoteActionItem(idx)}
                          className="flex-shrink-0 flex items-center justify-center px-3 py-1.5 bg-white border border-red-200 text-red-600 rounded-lg text-sm font-semibold hover:bg-red-50 hover:text-red-700 transition-colors shadow-sm cursor-pointer"
                          title="Move item to Possible Action Items"
                        >
                          Remove
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
                )}
              </motion.section>
            )}

            {/* Possible Action Items / Decision Scenarios */}
            {((result?.possible_action_items_translated && result.possible_action_items_translated.length > 0) || (result?.possible_action_items && result.possible_action_items.length > 0)) && (
              <motion.section variants={itemVariants} className="mt-8">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="text-indigo-500" size={22} />
                    <h3 className="text-lg font-bold text-gray-900">Possible Action Items / Decision Scenarios</h3>
                  </div>
                  <span className="text-xs font-semibold text-indigo-600">
                    {possibleItemsForDisplay.length} tentative
                  </span>
                </div>
                <p className="text-sm text-gray-500 mb-4">
                  Conditional, tentative, or competing stances. Promote confirmed tasks to Action Items or move uncertain main items here.
                </p>
                <div className="space-y-3">
                  <AnimatePresence>
                    {possibleItemsForDisplay.map((item: string, idx: number) => {
                      const pMeta = possibleItemMetaList[idx];
                      const pId = result?.item_ids?.possible?.[idx];
                      const pDiff = lookupAuditItemDiff(refinementDiff, 'possible', pId, item);
                      if (showChangesOnly && refinementDiff && (!pDiff || pDiff.status === 'unchanged')) {
                        return null;
                      }
                      return (
                        <motion.div
                          key={`possible-${pId || idx}-${item.slice(0, 32)}`}
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, scale: 0.9, height: 0 }}
                          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border overflow-hidden ${
                            pDiff?.status === 'added'
                              ? 'border-emerald-300 bg-emerald-50/40'
                              : pDiff?.status === 'updated'
                              ? 'border-indigo-300 bg-indigo-50/60'
                              : 'border-indigo-100 bg-indigo-50/30'
                          }`}
                        >
                          <div className="space-y-1.5">
                            <span className="block text-gray-800 text-sm font-medium">{item}</span>
                            {(pDiff?.status === 'added' || pDiff?.status === 'updated') && (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                  pDiff.status === 'added'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}
                              >
                                <Sparkles size={11} />
                                {pDiff.status === 'added' ? 'Added' : 'Updated'}
                              </span>
                            )}
                            {pMeta && (pMeta.conflictNote || pMeta.conditionHint) && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {pMeta.conflictNote && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-rose-200 bg-rose-50 text-rose-700">
                                    <AlertTriangle size={11} />
                                    {pMeta.conflictNote}
                                  </span>
                                )}
                                {pMeta.conditionHint && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border border-indigo-200 bg-white text-indigo-700">
                                    <HelpCircle size={11} />
                                    Condition: {pMeta.conditionHint}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => promotePossibleActionItem(idx)}
                            className="flex-shrink-0 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white border border-indigo-200 text-indigo-600 rounded-lg text-sm font-semibold hover:bg-indigo-600 hover:text-white transition-colors shadow-sm cursor-pointer"
                          >
                            <Plus size={14} />
                            Add to Main
                          </button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.section>
            )}
            {/* Open Questions & Blockers */}
            {openQuestionsForDisplay.length > 0 && (
              <motion.section variants={itemVariants} className="mt-8">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <MessageSquareWarning className="text-amber-500" size={22} />
                    <h3 className="text-lg font-bold text-gray-900">Open Questions &amp; Blockers</h3>
                  </div>
                  <span className="text-xs font-semibold text-amber-700">
                    {openQuestionsForDisplay.length} unresolved
                  </span>
                </div>
                <div className="space-y-2.5">
                  {openQuestionsForDisplay.map((question: string, idx: number) => {
                    const bId = result?.item_ids?.blocker?.[idx];
                    const bDiff = lookupAuditItemDiff(refinementDiff, 'blocker', bId, question);
                    if (showChangesOnly && refinementDiff && (!bDiff || bDiff.status === 'unchanged')) {
                      return null;
                    }
                    return (
                    <div
                      key={`blocker-${bId || idx}-${question.slice(0, 32)}`}
                      className="flex items-start justify-between gap-2.5 p-3.5 rounded-xl border border-amber-200/80 bg-amber-50/50 text-sm text-amber-950"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                        <span>{question}</span>
                      </div>
                      {(bDiff?.status === 'added' || bDiff?.status === 'updated') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border border-indigo-200 bg-white text-indigo-700 shrink-0">
                          {bDiff.status === 'added' ? 'Added' : 'Updated'}
                        </span>
                      )}
                    </div>
                  );
                  })}
                </div>
              </motion.section>
            )}

            {/* Removed Items Summary During Refinement Diff */}
            {refinementDiff && refinementDiff.removedItems.length > 0 && (
              <section className="mt-6 rounded-xl border border-rose-200/80 bg-rose-50/40 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-rose-700">
                  <span>Removed by Refinement ({refinementDiff.removedItems.length})</span>
                </div>
                <div className="space-y-1.5">
                  {refinementDiff.removedItems.map((rem) => (
                    <div
                      key={`removed-${rem.section}-${rem.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-100 bg-white/80 px-3 py-2 text-xs text-rose-800"
                    >
                      <span className="line-through">{rem.text}</span>
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                        Removed
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {/* Developer Controls */}
        <div className="pt-6 border-t border-gray-100 flex flex-col sm:flex-row gap-4 justify-between items-center">
          <button
            onClick={() => setShowRaw(!showRaw)}
            className="flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-gray-800 transition-colors cursor-pointer"
          >
            <Code2 size={16} />
            {showRaw ? 'Hide Raw JSON' : 'Show Raw JSON'}
          </button>

          <motion.button
            onClick={onRegenerate}
            disabled={isLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 text-white font-semibold shadow-lg hover:shadow-xl hover:bg-gray-800 transition-all disabled:opacity-50 cursor-pointer"
            whileHover={!isLoading ? { scale: 1.03 } : {}}
            whileTap={!isLoading ? { scale: 0.97 } : {}}
          >
            <RotateCw size={18} className={isLoading ? "animate-spin" : ""} />
            {isLoading ? 'Regenerating...' : 'Regenerate'}
          </motion.button>
        </div>

        {/* Raw JSON Toggle */}
        <AnimatePresence>
          {showRaw && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <pre className="bg-gray-900 text-gray-100 p-4 rounded-xl text-xs overflow-x-auto shadow-inner mt-4">
                {JSON.stringify(result, null, 2)}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
