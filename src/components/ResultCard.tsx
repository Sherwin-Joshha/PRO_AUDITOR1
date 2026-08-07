"use client";

import { useState } from 'react';
import { motion, AnimatePresence, TargetAndTransition, Variants } from 'framer-motion';
import { ShieldAlert, RotateCw, Code2, CheckCircle2, Circle, ScanText, Crosshair, Radar, AlertCircle, Download, Plus, HelpCircle } from 'lucide-react';
import { useAuditStore } from '@/store/useAuditStore';
import jsPDF from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { saveAs } from 'file-saver';
import { useUser } from '@clerk/nextjs';

interface ResultCardProps {
  result: any;
  format: 'Paragraph' | 'Bullet Points';
  onRegenerate: () => void;
  isLoading: boolean;
}

export function ResultCard({ result, format, onRegenerate, isLoading }: ResultCardProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [checkedItems, setCheckedItems] = useState<number[]>([]);
  const { promotePossibleActionItem, demoteActionItem, targetLanguage } = useAuditStore();
  const { user } = useUser();

  const toggleCheck = (index: number) => {
    if (checkedItems.includes(index)) {
      setCheckedItems(checkedItems.filter(i => i !== index));
    } else {
      setCheckedItems([...checkedItems, index]);
    }
  };

  const exportPDF = () => {
    const doc = new jsPDF();
    doc.setTextColor(220, 38, 38); // Red branding
    let y = 20;
    doc.setFontSize(20);
    doc.text("Pro Auditor - Audit Results", 20, y);
    y += 10;
    doc.setFontSize(12);
    doc.text(`Date: ${new Date().toLocaleDateString()}`, 20, y);
    y += 7;
    if (user) {
      doc.text(`User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})`, 20, y);
      y += 7;
    }
    doc.text(`Language: ${targetLanguage}`, 20, y);
    y += 15;
    
    doc.setFontSize(16);
    doc.text("Summary", 20, y);
    y += 7;
    doc.setFontSize(12);
    const splitSummary = doc.splitTextToSize(result?.summary_english || result?.summary || "", 170);
    doc.text(splitSummary, 20, y);
    y += (splitSummary.length * 6) + 10;

    const allActionItems = [...(result?.action_items_english || result?.action_items || []), ...(result?.promoted_action_items_english || [])];
    if (allActionItems.length) {
      doc.setFontSize(16);
      doc.text("Action Items", 20, y);
      y += 7;
      doc.setFontSize(12);
      allActionItems.forEach((item: string) => {
        const splitItem = doc.splitTextToSize(`• ${item}`, 170);
        doc.text(splitItem, 20, y);
        y += (splitItem.length * 6) + 2;
      });
      y += 5;
    }

    if (result?.possible_action_items_english?.length) {
      doc.setFontSize(16);
      doc.text("Possible Action Items", 20, y);
      y += 7;
      doc.setFontSize(12);
      result.possible_action_items_english.forEach((item: string) => {
        const splitItem = doc.splitTextToSize(`• ${item}`, 170);
        doc.text(splitItem, 20, y);
        y += (splitItem.length * 6) + 2;
      });
    }

    doc.save("Audit_Results.pdf");
    setShowExport(false);
  };

  const exportDOCX = () => {
    const doc = new Document({
      sections: [{
        properties: {},
        children: [
          new Paragraph({ children: [new TextRun({ text: "Pro Auditor - Audit Results", bold: true, size: 32, color: "2563EB" })] }),
          new Paragraph({ children: [new TextRun({ text: `Date: ${new Date().toLocaleDateString()}`, color: "2563EB" })] }),
          ...(user ? [new Paragraph({ children: [new TextRun({ text: `User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})`, color: "2563EB" })] })] : []),
          new Paragraph({ children: [new TextRun({ text: `Language: ${targetLanguage}`, color: "2563EB" })] }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "Summary", bold: true, size: 24, color: "2563EB" })] }),
          new Paragraph({ children: [new TextRun({ text: result?.summary_english || result?.summary || "", color: "2563EB" })] }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          ...((result?.action_items_english?.length || result?.action_items?.length || result?.promoted_action_items_english?.length) ? [
            new Paragraph({ children: [new TextRun({ text: "Action Items", bold: true, size: 24, color: "2563EB" })] }),
            ...[...(result?.action_items_english || result?.action_items || []), ...(result?.promoted_action_items_english || [])].map((item: string) => new Paragraph({ children: [new TextRun({ text: `• ${item}`, color: "2563EB" })] })),
            new Paragraph({ text: "", spacing: { after: 200 } })
          ] : []),
          ...(result?.possible_action_items_english?.length ? [
            new Paragraph({ children: [new TextRun({ text: "Possible Action Items", bold: true, size: 24, color: "2563EB" })] }),
            ...result.possible_action_items_english.map((item: string) => new Paragraph({ children: [new TextRun({ text: `• ${item}`, color: "2563EB" })] }))
          ] : [])
        ]
      }]
    });
    Packer.toBlob(doc).then((blob) => {
      saveAs(blob, "Audit_Results.docx");
      setShowExport(false);
    });
  };

  const exportTXT = () => {
    let txt = `Pro Auditor - Audit Results\nDate: ${new Date().toLocaleDateString()}\n`;
    if (user) {
      txt += `User: ${user.fullName || "Unknown"} (${user.primaryEmailAddress?.emailAddress || "No email"})\n`;
    }
    txt += `Language: ${targetLanguage}\n\n`;
    txt += `Summary:\n${result?.summary_english || result?.summary}\n\n`;
    const allActionItems = [...(result?.action_items_english || result?.action_items || []), ...(result?.promoted_action_items_english || [])];
    if (allActionItems.length) {
      txt += `Action Items:\n` + allActionItems.map((item: string) => `- ${item}`).join('\n') + `\n\n`;
    }
    if (result?.possible_action_items_english?.length) {
      txt += `Possible Action Items:\n` + result.possible_action_items_english.map((item: string) => `- ${item}`).join('\n');
    }
    const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
    saveAs(blob, "Audit_Results.txt");
    setShowExport(false);
  };

  const confidence = result?.confidence_score || result?.confidence || 0;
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
      transition: { staggerChildren: 0.15 }
    }
  };

  const itemVariants: Variants = {
    hidden: { opacity: 0, y: 20 },
    visible: {
      opacity: 1, y: 0,
      transition: { type: "spring", stiffness: 300, damping: 24 }
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/80 backdrop-blur-xl rounded-2xl border border-white/80 shadow-xl overflow-hidden mb-12 relative"
    >
      {/* Header section */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-6 border-b border-gray-100 bg-gray-50/50 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">Audit Results</h2>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-sm font-medium text-gray-500">Sentiment:</span>
            <span className="capitalize px-2 py-0.5 rounded text-xs font-semibold bg-gray-200 text-gray-700">
              {result?.sentiment || 'Neutral'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Export Dropdown */}
          <div className="relative z-50">
            <motion.button
              onClick={() => setShowExport(!showExport)}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white shadow-sm hover:bg-gray-50 text-gray-700 font-semibold transition-colors"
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
                  <button onClick={exportPDF} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-red-50 hover:text-red-600 transition-colors">Export as PDF (.pdf)</button>
                  <button onClick={exportDOCX} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-600 transition-colors border-t border-gray-50">Export as Word (.docx)</button>
                  <button onClick={exportTXT} className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 hover:text-gray-800 transition-colors border-t border-gray-50">Export as Text (.txt)</button>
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
        className="p-6 space-y-8 relative z-10"
      >
        {/* Executive Summary */}
        <motion.section variants={itemVariants}>
          <div className="flex items-center gap-2 mb-3">
            <ScanText className="text-cyan-500" size={22} />
            <h3 className="text-lg font-bold text-gray-900">Executive Summary</h3>
          </div>
          <div className="text-gray-700 leading-relaxed bg-white/80 p-5 rounded-xl border border-gray-100 shadow-sm">
            {format === 'Paragraph' ? (
              <p>{result?.summary_translated || result?.summary}</p>
            ) : (
              <ul className="list-disc pl-5 space-y-2">
                {result?.key_points?.map((pt: string, idx: number) => (
                  <li key={idx}>{pt}</li>
                ))}
              </ul>
            )}
          </div>
        </motion.section>

        {/* Action Items */}
        {((result?.action_items_translated && result.action_items_translated.length > 0) || (result?.promoted_action_items_translated && result.promoted_action_items_translated.length > 0) || (result?.action_items && result.action_items.length > 0)) && (
          <motion.section variants={itemVariants}>
            <div className="flex items-center gap-2 mb-3">
              <Crosshair className="text-purple-500" size={22} />
              <h3 className="text-lg font-bold text-gray-900">Action Items</h3>
            </div>
            <div className="space-y-2">
              <AnimatePresence>
                {(result?.action_items_translated || result?.action_items || []).map((item: string, idx: number) => {
                  const isChecked = checkedItems.includes(idx);
                  return (
                    <motion.button
                      key={item + idx}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      onClick={() => toggleCheck(idx)}
                      className={`w-full flex items-start gap-3 p-4 rounded-xl border transition-all text-left ${isChecked
                        ? 'bg-emerald-50/50 border-emerald-200 opacity-70'
                        : 'bg-white/80 border-gray-200 hover:border-cyan-300 hover:shadow-md'
                        }`}
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                    >
                      <div className="mt-0.5 flex-shrink-0">
                        {isChecked ? (
                          <CheckCircle2 className="text-emerald-500" size={20} />
                        ) : (
                          <Circle className="text-gray-300" size={20} />
                        )}
                      </div>
                      <span className={`text-base ${isChecked ? 'line-through text-gray-500' : 'text-gray-800'}`}>
                        {item}
                      </span>
                    </motion.button>
                  );
                })}

                {/* Promoted Action Items */}
                {result?.promoted_action_items_translated?.map((item: string, idx: number) => (
                  <motion.div
                    key={"promoted" + item + idx}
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
                      onClick={() => demoteActionItem(idx)}
                      className="flex-shrink-0 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white border border-red-200 text-red-600 rounded-lg text-sm font-semibold hover:bg-red-50 hover:text-red-700 transition-colors shadow-sm"
                    >
                      Remove
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </motion.section>
        )}

        {/* Possible Action Items / Decision Scenarios */}
        {((result?.possible_action_items_translated && result.possible_action_items_translated.length > 0) || (result?.possible_action_items && result.possible_action_items.length > 0)) && (
          <motion.section variants={itemVariants} className="mt-8">
            <div className="flex items-center gap-2 mb-3">
              <HelpCircle className="text-indigo-500" size={22} />
              <h3 className="text-lg font-bold text-gray-900">Possible Action Items / Decision Scenarios</h3>
            </div>
            <p className="text-sm text-gray-500 mb-4">The AI detected these hypotheticals or decisions. Promote them to your main action items if needed.</p>
            <div className="space-y-3">
              <AnimatePresence>
                {(result.possible_action_items_translated || result.possible_action_items).map((item: string, idx: number) => (
                  <motion.div
                    key={item + idx}
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, scale: 0.9, height: 0 }}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-indigo-100 bg-indigo-50/30 overflow-hidden"
                  >
                    <span className="text-gray-700 text-sm">{item}</span>
                    <button
                      onClick={() => promotePossibleActionItem(idx)}
                      className="flex-shrink-0 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white border border-indigo-200 text-indigo-600 rounded-lg text-sm font-semibold hover:bg-indigo-600 hover:text-white transition-colors shadow-sm"
                    >
                      <Plus size={14} />
                      Add to Main
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </motion.section>
        )}

        {/* Developer Controls */}
        <div className="pt-6 border-t border-gray-100 flex flex-col sm:flex-row gap-4 justify-between items-center">
          <button
            onClick={() => setShowRaw(!showRaw)}
            className="flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-gray-800 transition-colors"
          >
            <Code2 size={16} />
            {showRaw ? 'Hide Raw JSON' : 'Show Raw JSON'}
          </button>

          <motion.button
            onClick={onRegenerate}
            disabled={isLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 text-white font-semibold shadow-lg hover:shadow-xl hover:bg-gray-800 transition-all disabled:opacity-50"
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
