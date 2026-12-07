import React from 'react';
import {
  FLOW_COLORS,
  type LeadFlowResult,
  type SankeyLayoutResult,
  type PlacedLink,
  type PlacedNode,
  type PlacedSegment,
} from '@/lib/leadFlow';

export interface FlowTarget {
  nodeId?: string;
  segKey?: string;
  linkId?: string;
}

interface LeadFlowSvgProps {
  flow: LeadFlowResult;
  layout: SankeyLayoutResult;
  selected?: { nodeId: string; segKey?: string } | null;
  hover?: FlowTarget | null;
  onSelect?: (nodeId: string, segKey?: string) => void;
  onHoverNode?: (e: React.MouseEvent, node: PlacedNode, seg?: PlacedSegment) => void;
  onHoverLink?: (e: React.MouseEvent, link: PlacedLink) => void;
  onLeave?: () => void;
}

const TEXT = '#0f172a';
const MUTED = '#64748b';
const HALO = { stroke: '#ffffff', strokeWidth: 3, strokeLinejoin: 'round' as const, paintOrder: 'stroke' as const };

const ribbonPath = (l: PlacedLink, nodes: Map<string, PlacedNode>) => {
  const s = nodes.get(l.source);
  const t = nodes.get(l.target);
  if (!s || !t) return '';
  const x1 = s.x + s.w;
  const x2 = t.x;
  const m = (x1 + x2) / 2;
  return `M ${x1} ${l.sourceY0} C ${m} ${l.sourceY0}, ${m} ${l.targetY0}, ${x2} ${l.targetY0} L ${x2} ${l.targetY0 + l.targetH} C ${m} ${l.targetY0 + l.targetH}, ${m} ${l.sourceY0 + l.sourceH}, ${x1} ${l.sourceY0 + l.sourceH} Z`;
};

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Pure SVG: no hooks, no network. Labels always belong to a bar; ribbons carry no text. */
export const LeadFlowSvg: React.FC<LeadFlowSvgProps> = ({ flow, layout, selected, hover, onSelect, onHoverNode, onHoverLink, onLeave }) => {
  const nodes = new Map(layout.placedNodes.map((n) => [n.id, n]));
  const focus: FlowTarget | null = hover && (hover.nodeId || hover.linkId) ? hover : selected ? { nodeId: selected.nodeId, segKey: selected.segKey } : null;

  // which nodes/links stay at full strength while something is focused
  const activeNodes = new Set<string>();
  const activeLinks = new Set<string>();
  if (focus) {
    if (focus.linkId) {
      const l = layout.placedLinks.find((x) => x.id === focus.linkId);
      if (l) { activeLinks.add(l.id); activeNodes.add(l.source); activeNodes.add(l.target); }
    } else if (focus.nodeId) {
      activeNodes.add(focus.nodeId);
      layout.placedLinks.forEach((l) => {
        const touches = l.source === focus.nodeId || l.target === focus.nodeId;
        if (!touches) return;
        if (focus.segKey && l.segmentKey && l.segmentKey !== focus.segKey) return;
        activeLinks.add(l.id);
        activeNodes.add(l.source);
        activeNodes.add(l.target);
      });
    }
  }
  const nodeDim = (id: string) => (focus && !activeNodes.has(id) ? 0.25 : 1);
  const linkOpacity = (l: PlacedLink) => (focus ? (activeLinks.has(l.id) ? Math.min(l.opacity + 0.25, 0.85) : 0.12) : l.opacity);

  // source labels: centred on the bar, pushed apart so they never overlap
  const sources = layout.placedNodes.filter((n) => n.category === 'source').sort((a, b) => a.y - b.y);
  const sourceLabelY = new Map<string, number>();
  let prev = -Infinity;
  sources.forEach((n) => {
    const y = Math.max(n.y + n.h / 2 - 8, prev + 34);
    sourceLabelY.set(n.id, y);
    prev = y;
  });

  const stageNodes = layout.placedNodes.filter((n) => n.category !== 'source' && n.category !== 'exit');
  const exitNodes = layout.placedNodes.filter((n) => n.category === 'exit');

  return (
    <svg
      viewBox={layout.viewBox}
      width="100%"
      role="img"
      aria-label={`Lead flow: ${flow.summary.footerText}`}
      style={{ display: 'block', fontFamily: 'Inter, Arial, Helvetica, sans-serif', userSelect: 'none' }}
      onMouseLeave={onLeave}
    >
      {/* ribbons (no text on them) */}
      <g>
        {layout.placedLinks.map((l) => (
          <path
            key={l.id}
            d={ribbonPath(l, nodes)}
            fill={l.color}
            fillOpacity={linkOpacity(l)}
            style={{ transition: 'fill-opacity 120ms', cursor: onHoverLink ? 'pointer' : 'default' }}
            onMouseMove={onHoverLink ? (e) => onHoverLink(e, l) : undefined}
            onMouseLeave={onLeave}
          />
        ))}
      </g>

      {/* source bars + labels on their left */}
      {sources.map((n) => (
        <g key={n.id} opacity={nodeDim(n.id)} style={{ cursor: onSelect ? 'pointer' : 'default' }}
          onClick={onSelect ? () => onSelect(n.id) : undefined}
          onMouseMove={onHoverNode ? (e) => onHoverNode(e, n) : undefined} onMouseLeave={onLeave}>
          <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={3} fill={n.color} stroke={selected?.nodeId === n.id ? TEXT : '#fff'} strokeWidth={selected?.nodeId === n.id ? 2 : 1} />
          <text x={n.x - 12} y={sourceLabelY.get(n.id)! + 6} textAnchor="end" fontSize={13} fontWeight={700} fill={TEXT} {...HALO}>{n.label}</text>
          <text x={n.x - 12} y={sourceLabelY.get(n.id)! + 22} textAnchor="end" fontSize={12} fill={MUTED} {...HALO}>{`${n.value} · ${n.pctOfTotal}% of all`}</text>
        </g>
      ))}

      {/* main path bars: header sits above the bar, centred on it */}
      {stageNodes.map((n) => {
        const cx = n.x + n.w / 2;
        const color = n.category === 'enrolled' ? '#047857' : '#3730a3';
        const sel = selected?.nodeId === n.id;
        return (
          <g key={n.id} opacity={nodeDim(n.id)} style={{ cursor: onSelect ? 'pointer' : 'default' }}
            onClick={onSelect ? () => onSelect(n.id) : undefined}
            onMouseMove={onHoverNode ? (e) => onHoverNode(e, n) : undefined} onMouseLeave={onLeave}>
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={3} fill={n.color} stroke={sel ? TEXT : '#fff'} strokeWidth={sel ? 2 : 1} />
            <text x={cx} y={layout.top - 46} textAnchor="middle" fontSize={14} fontWeight={800} fill={color}>{n.label}</text>
            <text x={cx} y={layout.top - 28} textAnchor="middle" fontSize={12.5} fill="#334155">{`${n.value} · ${n.pctOfTotal}% of all`}</text>
            <line x1={cx} x2={cx} y1={layout.top - 20} y2={layout.top - 4} stroke="#94a3b8" />
          </g>
        );
      })}

      {/* exit bars: split by reason, labels and rows directly under the bar */}
      {exitNodes.map((n) => {
        const bw = layout.blockWidth;
        const base = layout.labelBaselineY;
        const segs = n.placedSegments || [];
        const nodeSel = selected?.nodeId === n.id && !selected.segKey;
        return (
          <g key={n.id} opacity={nodeDim(n.id)}>
            {segs.map((s) => {
              const sel = selected?.nodeId === n.id && selected.segKey === s.key;
              return (
                <rect key={s.key} x={n.x} y={s.y} width={n.w} height={s.h} fill={s.color} stroke={sel ? TEXT : '#ffffff'} strokeWidth={sel ? 2 : 1}
                  style={{ cursor: onSelect ? 'pointer' : 'default' }}
                  onClick={onSelect ? () => onSelect(n.id, s.key) : undefined}
                  onMouseMove={onHoverNode ? (e) => onHoverNode(e, n, s) : undefined} onMouseLeave={onLeave} />
              );
            })}
            {nodeSel && <rect x={n.x - 2} y={n.y - 2} width={n.w + 4} height={n.h + 4} fill="none" stroke={TEXT} strokeWidth={2} rx={4} />}
            <line x1={n.x + n.w / 2} x2={n.x + n.w / 2} y1={n.y + n.h + 3} y2={base - 18} stroke="#cbd5e1" strokeDasharray="2 3" />
            <text x={n.x} y={base} fontSize={14} fontWeight={800} fill="#9f1239" style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onClick={onSelect ? () => onSelect(n.id) : undefined}>{n.label}</text>
            <text x={n.x} y={base + 17} fontSize={12} fill={MUTED}>{`${n.value} leads · ${n.pctOfTotal}% of all`}</text>
            {segs.map((s, k) => {
              const ry = base + 42 + k * 19;
              const sel = selected?.nodeId === n.id && selected.segKey === s.key;
              return (
                <g key={s.key} style={{ cursor: onSelect ? 'pointer' : 'default' }}
                  onClick={onSelect ? () => onSelect(n.id, s.key) : undefined}
                  onMouseMove={onHoverNode ? (e) => onHoverNode(e, n, s) : undefined} onMouseLeave={onLeave}>
                  <rect x={n.x - 4} y={ry - 13} width={bw + 4} height={18} rx={4} fill={sel ? '#f1f5f9' : 'transparent'} />
                  <rect x={n.x} y={ry - 10} width={11} height={11} rx={2} fill={s.color} />
                  <text x={n.x + 17} y={ry} fontSize={12} fill={TEXT} fontWeight={s.kind === 'open' ? 700 : 500}>{clip(s.label, Math.floor((bw - 46) / 5.8))}</text>
                  <text x={n.x + bw - 2} y={ry} fontSize={12} fontWeight={800} textAnchor="end" fill={TEXT}>{s.count}</text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
};

export { FLOW_COLORS };
