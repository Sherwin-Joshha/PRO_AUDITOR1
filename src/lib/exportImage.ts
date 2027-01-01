import { sanitizeMermaidLabel } from '@/lib/mermaid';
import type { VisualizationSpec } from '@/types/audit';

export interface RasterizedVisualization {
  dataUrl: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Builds a clean standalone SVG representation when no live SVG node is mounted in DOM. */
export function buildFallbackVisualizationSvgString(spec: VisualizationSpec): string {
  const width = 920;
  const actionNodes = spec.nodes.filter((n) => n.category === 'action').slice(0, 6);
  const decisionNodes = spec.nodes.filter((n) => n.category === 'decision').slice(0, 4);
  const rowCount = Math.max(1, actionNodes.length + (decisionNodes.length > 0 ? decisionNodes.length + 1 : 0));
  const height = 190 + rowCount * 42;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" rx="16" fill="#f8fafc" />`,
    `<rect x="24" y="20" width="${width - 48}" height="56" rx="12" fill="#0f172a" />`,
    `<text x="42" y="45" fill="#38bdf8" font-family="Arial, sans-serif" font-size="12" font-weight="700">VISUAL SUMMARY (${escapeXml(spec.selectedMode.toUpperCase())})</text>`,
    `<text x="42" y="64" fill="#f8fafc" font-family="Arial, sans-serif" font-size="13">${escapeXml(sanitizeMermaidLabel(spec.rationale, 96))}</text>`,
  ];

  // Metrics chips
  spec.metrics.slice(0, 4).forEach((m, idx) => {
    const x = 24 + idx * 220;
    lines.push(`<rect x="${x}" y="90" width="208" height="48" rx="10" fill="#ffffff" stroke="#cbd5e1" />`);
    lines.push(`<text x="${x + 14}" y="110" fill="#64748b" font-family="Arial, sans-serif" font-size="11" font-weight="700">${escapeXml(m.label.toUpperCase())}</text>`);
    lines.push(`<text x="${x + 14}" y="128" fill="#0f172a" font-family="Arial, sans-serif" font-size="16" font-weight="700">${escapeXml(m.value)}</text>`);
  });

  let y = 158;
  actionNodes.forEach((node, idx) => {
    const fill =
      node.priority === 'High'
        ? '#fef2f2'
        : node.priority === 'Low'
        ? '#f1f5f9'
        : '#fffbeb';
    const stroke =
      node.priority === 'High'
        ? '#fecaca'
        : node.priority === 'Low'
        ? '#cbd5e1'
        : '#fde68a';

    lines.push(`<rect x="24" y="${y}" width="${width - 48}" height="34" rx="8" fill="${fill}" stroke="${stroke}" />`);
    lines.push(`<text x="38" y="${y + 21}" fill="#0f172a" font-family="Arial, sans-serif" font-size="12" font-weight="600">${idx + 1}. ${escapeXml(sanitizeMermaidLabel(node.label, 86))}</text>`);
    if (node.priority) {
      lines.push(`<text x="${width - 40}" y="${y + 21}" text-anchor="end" fill="#475569" font-family="Arial, sans-serif" font-size="11" font-weight="700">${escapeXml(node.priority)}</text>`);
    }
    y += 42;
  });

  if (decisionNodes.length > 0) {
    lines.push(`<text x="24" y="${y + 18}" fill="#4338ca" font-family="Arial, sans-serif" font-size="12" font-weight="700">DECISION BRANCHES</text>`);
    y += 30;
    decisionNodes.forEach((node, idx) => {
      lines.push(`<rect x="24" y="${y}" width="${width - 48}" height="34" rx="8" fill="#eef2ff" stroke="#c7d2fe" />`);
      lines.push(`<text x="38" y="${y + 21}" fill="#312e81" font-family="Arial, sans-serif" font-size="12">${idx + 1}. ${escapeXml(sanitizeMermaidLabel(node.label, 88))}</text>`);
      y += 42;
    });
  }

  lines.push('</svg>');
  return lines.join('\n');
}

function getSvgDimensions(svg: SVGSVGElement): { width: number; height: number } {
  const viewBox = svg.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { width: parts[2], height: parts[3] };
    }
  }
  const attrW = parseFloat(svg.getAttribute('width') || '0');
  const attrH = parseFloat(svg.getAttribute('height') || '0');
  if (attrW > 0 && attrH > 0) return { width: attrW, height: attrH };
  const rect = svg.getBoundingClientRect();
  return {
    width: Math.max(400, Math.round(rect.width || 880)),
    height: Math.max(240, Math.round(rect.height || 440)),
  };
}

/**
 * Captures the rendered SVG visualization (or builds a clean fallback SVG from spec)
 * and rasterizes it onto a 2x HiDPI canvas as PNG bytes + data URL for PDF/DOCX embedding.
 */
export async function captureVisualizationAsPng(
  spec: VisualizationSpec
): Promise<RasterizedVisualization | null> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  try {
    let svgString: string;
    let width = 920;
    let height = 460;

    const liveSvg = document.querySelector<SVGSVGElement>(
      '[data-visualization-svg="true"] svg, svg[data-visualization-svg="true"]'
    );

    if (liveSvg) {
      const cloned = liveSvg.cloneNode(true) as SVGSVGElement;
      const dims = getSvgDimensions(liveSvg);
      width = dims.width;
      height = dims.height;
      cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      cloned.setAttribute('width', String(width));
      cloned.setAttribute('height', String(height));
      if (!cloned.getAttribute('viewBox')) {
        cloned.setAttribute('viewBox', `0 0 ${width} ${height}`);
      }
      svgString = new XMLSerializer().serializeToString(cloned);
    } else {
      svgString = buildFallbackVisualizationSvgString(spec);
      const match = svgString.match(/viewBox="0 0 (\d+) (\d+)"/);
      if (match) {
        width = Number(match[1]);
        height = Number(match[2]);
      }
    }

    const scale = 2;
    const maxCanvasW = 1800;
    const clampedScale = width * scale > maxCanvasW ? maxCanvasW / width : scale;
    const outW = Math.round(width * clampedScale);
    const outH = Math.round(height * clampedScale);

    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to load SVG into image'));
      image.src = svgDataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] || '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return { dataUrl, bytes, width: outW, height: outH };
  } catch {
    return null;
  }
}
