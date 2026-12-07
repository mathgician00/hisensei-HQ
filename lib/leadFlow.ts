/**
 * leadFlow.ts - lead flow accounting and Sankey layout.
 *
 * Model (every lead appears exactly once in every column it passes):
 *   Sources -> Inbound -> Contacted -> Trial attended -> Enrolled
 * Leads that do not move on leave the main path into ONE exit bar per stage:
 *   Left before contact (from Inbound), Left before trial (from Contacted), Left after trial (from Trial attended).
 * Each exit bar is split into segments: lost leads by reason (largest first) and still-open leads.
 * Every segment has its own ribbon from the stage bar, in the same order on both ends, so ribbons never cross
 * and each segment visibly comes from one bar.
 *
 * Counts are cumulative: a lead that skipped a stage counts as having passed it.
 */

export interface RawLeadForFlow {
  id: string;
  code: string;
  name: string;
  source_channel: string;
  current_stage: string;
  lost_reason: string | null;
  was_contacted?: boolean;
  was_booked?: boolean;
  was_attended?: boolean;
  was_offered?: boolean;
  was_converted?: boolean;
}

export type NodeCategory = 'source' | 'aggregate' | 'main' | 'enrolled' | 'exit';
export type ExitStage = 'before_contact' | 'before_trial' | 'after_trial';
/** @deprecated kept so older imports keep compiling */
export type LossOriginStage = ExitStage;
/** @deprecated kept so older imports keep compiling */
export interface ReasonOriginSplit {
  originId: ExitStage;
  originLabel: string;
  count: number;
  pctOfReason: number;
  color: string;
}
/** @deprecated kept so older imports keep compiling */
export interface ReasonBarSegment {
  originId: ExitStage;
  originLabel: string;
  color: string;
  value: number;
  pctOfReason: number;
  y: number;
  h: number;
}

export interface ExitSegment {
  key: string; // 'open' | 'other' | 'reason:<normalised reason>'
  kind: 'open' | 'lost';
  label: string;
  count: number;
  pctOfNode: number;
  pctOfTotal: number;
  color: string;
  leadIds: string[];
  members?: { label: string; count: number }[]; // reasons folded into "Other"
}

export interface LeadFlowNode {
  id: string;
  label: string;
  sublabel: string;
  column: number; // 0 sources, 1 inbound, 2 contacted, 3 trial, 4 enrolled; exit bars sit in the column they were heading to
  category: NodeCategory;
  value: number;
  pctOfTotal: number;
  color: string;
  leadIds: string[];
  exitStage?: ExitStage;
  segments?: ExitSegment[];
}

export interface LeadFlowLink {
  id: string;
  source: string;
  target: string;
  value: number;
  pctOfSource: number;
  contextTitle: string;
  contextDesc: string;
  color: string;
  opacity: number;
  segmentKey?: string;
}

export interface LeadFlowResult {
  totalLeads: number;
  columns: { index: number; title: string; sum: number }[];
  nodes: LeadFlowNode[];
  links: LeadFlowLink[];
  summary: {
    enrolled: number;
    open: number;
    lost: number;
    lostBeforeContact: number;
    lostBeforeTrial: number;
    lostAfterTrial: number;
    total: number;
    reconciled: boolean;
    footerText: string;
    openFootnoteText: string;
  };
  reconciliationErrors: string[];
}

export const FLOW_COLORS = {
  main: '#4f46e5',
  enrolled: '#10b981',
  open: '#f59e0b',
  lost: '#f43f5e',
  other: '#a8a29e',
  // one colour per reason, ranked by total size; the same reason has the same colour in every exit bar
  reasons: ['#9f1239', '#e11d48', '#fb7185', '#fda4af', '#fecdd3'],
  sources: ['#64748b', '#94a3b8', '#cbd5e1', '#475569'],
  /** @deprecated */
  lossOrigins: { before_contact: '#fda4af', before_trial: '#fb7185', after_trial: '#be123c' },
};

const MAX_NAMED_REASONS = FLOW_COLORS.reasons.length;
const EXIT_META: Record<ExitStage, { id: string; column: number; label: string; from: string; to: string }> = {
  before_contact: { id: 'exit_before_contact', column: 2, label: 'Left before contact', from: 'agg_total', to: 'node_contacted' },
  before_trial: { id: 'exit_before_trial', column: 3, label: 'Left before trial', from: 'node_contacted', to: 'node_trial' },
  after_trial: { id: 'exit_after_trial', column: 4, label: 'Left after trial', from: 'node_trial', to: 'node_converted' },
};
const EXIT_ORDER: ExitStage[] = ['before_contact', 'before_trial', 'after_trial'];

const round1 = (n: number) => Math.round(n * 10) / 10;
const reasonKeyOf = (raw: string | null) => {
  const t = (raw ?? '').replace(/_/g, ' ').trim().toLowerCase();
  return t || 'no reason recorded';
};
const reasonLabel = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

export function calculateLeadFlow(leads: RawLeadForFlow[]): LeadFlowResult {
  const N = leads.length;
  const nodesMap = new Map<string, LeadFlowNode>();
  const links: LeadFlowLink[] = [];
  const inflow: Record<string, number> = {};
  const outflow: Record<string, number> = {};
  const pct = (v: number) => (N > 0 ? round1((v / N) * 100) : 0);

  const recordNode = (node: LeadFlowNode) => {
    if (node.value <= 0) return; // never draw a node for 0
    nodesMap.set(node.id, node);
    inflow[node.id] = 0;
    outflow[node.id] = 0;
  };
  const addLink = (
    src: string, tgt: string, val: number, title: string, desc: string, color: string, opacity: number, segmentKey?: string
  ) => {
    if (val <= 0) return;
    const s = nodesMap.get(src);
    const t = nodesMap.get(tgt);
    if (!s || !t) return;
    links.push({
      id: segmentKey ? `${src}->${tgt}#${segmentKey}` : `${src}->${tgt}`,
      source: src, target: tgt, value: val,
      pctOfSource: s.value > 0 ? round1((val / s.value) * 100) : 0,
      contextTitle: title, contextDesc: desc, color, opacity, segmentKey,
    });
    outflow[src] = (outflow[src] || 0) + val;
    inflow[tgt] = (inflow[tgt] || 0) + val;
  };

  const channelNames: Record<string, string> = {
    instagram: 'Instagram Ads', referral: 'Parent Referral', event: 'School Fair / Event', other: 'Walk-in & Other',
  };
  const channelOf = (raw: string) => {
    const r = (raw || 'other').toLowerCase();
    return r.includes('insta') ? 'instagram' : r.includes('ref') ? 'referral' : r.includes('event') || r.includes('fair') ? 'event' : 'other';
  };

  const channelLeads: Record<string, string[]> = {};
  const contactedIds: string[] = [];
  const trialIds: string[] = [];
  const enrolledIds: string[] = [];
  const exits: Record<ExitStage, { lost: Map<string, string[]>; open: string[] }> = {
    before_contact: { lost: new Map(), open: [] },
    before_trial: { lost: new Map(), open: [] },
    after_trial: { lost: new Map(), open: [] },
  };
  const lostTotals = new Map<string, number>();

  leads.forEach((l) => {
    const ch = channelOf(l.source_channel);
    (channelLeads[ch] ||= []).push(l.id);

    const reachedTrial = Boolean(
      l.was_attended || l.was_offered || l.was_converted || ['trial_attended', 'offer_made', 'converted'].includes(l.current_stage)
    );
    const reachedContacted = Boolean(
      reachedTrial || l.was_contacted || l.was_booked || ['contacted', 'trial_booked'].includes(l.current_stage)
    );
    if (reachedContacted) contactedIds.push(l.id);
    if (reachedTrial) trialIds.push(l.id);

    if (l.current_stage === 'converted') {
      enrolledIds.push(l.id);
      return;
    }
    const stage: ExitStage = !reachedContacted ? 'before_contact' : !reachedTrial ? 'before_trial' : 'after_trial';
    if (l.current_stage === 'lost') {
      const key = reasonKeyOf(l.lost_reason);
      const bucket = exits[stage].lost;
      if (!bucket.has(key)) bucket.set(key, []);
      bucket.get(key)!.push(l.id);
      lostTotals.set(key, (lostTotals.get(key) || 0) + 1);
    } else {
      exits[stage].open.push(l.id);
    }
  });

  // global reason ranking so a reason keeps its colour in every exit bar
  const ranked = Array.from(lostTotals.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  const rankOf = new Map(ranked.map((k, i) => [k, i]));

  // ---- nodes ----
  const sortedChannels = Object.keys(channelLeads).sort((a, b) => channelLeads[b].length - channelLeads[a].length);
  sortedChannels.forEach((ch, i) => {
    const ids = channelLeads[ch];
    recordNode({
      id: `src_${ch}`, label: channelNames[ch] || ch, sublabel: `${ids.length} leads`, column: 0, category: 'source',
      value: ids.length, pctOfTotal: pct(ids.length), color: FLOW_COLORS.sources[i % FLOW_COLORS.sources.length], leadIds: ids,
    });
  });
  recordNode({
    id: 'agg_total', label: 'Inbound Leads', sublabel: `${N} total`, column: 1, category: 'aggregate',
    value: N, pctOfTotal: 100, color: FLOW_COLORS.main, leadIds: leads.map((l) => l.id),
  });
  recordNode({
    id: 'node_contacted', label: 'Contacted', sublabel: `${contactedIds.length} leads`, column: 2, category: 'main',
    value: contactedIds.length, pctOfTotal: pct(contactedIds.length), color: FLOW_COLORS.main, leadIds: contactedIds,
  });
  recordNode({
    id: 'node_trial', label: 'Trial Attended', sublabel: `${trialIds.length} leads`, column: 3, category: 'main',
    value: trialIds.length, pctOfTotal: pct(trialIds.length), color: FLOW_COLORS.main, leadIds: trialIds,
  });
  recordNode({
    id: 'node_converted', label: 'Enrolled Students', sublabel: `${enrolledIds.length} leads`, column: 4, category: 'enrolled',
    value: enrolledIds.length, pctOfTotal: pct(enrolledIds.length), color: FLOW_COLORS.enrolled, leadIds: enrolledIds,
  });

  const lostCount: Record<ExitStage, number> = { before_contact: 0, before_trial: 0, after_trial: 0 };
  let totalOpen = 0;
  EXIT_ORDER.forEach((stage) => {
    const meta = EXIT_META[stage];
    const ex = exits[stage];
    const segs: ExitSegment[] = [];
    const nodeTotal = Array.from(ex.lost.values()).reduce((a, ids) => a + ids.length, 0) + ex.open.length;
    const mk = (s: Omit<ExitSegment, 'pctOfNode' | 'pctOfTotal' | 'count'>) => ({
      ...s, count: s.leadIds.length, pctOfNode: nodeTotal > 0 ? round1((s.leadIds.length / nodeTotal) * 100) : 0, pctOfTotal: pct(s.leadIds.length),
    });

    // named reasons in global rank order, then Other, then Open
    const named = Array.from(ex.lost.keys()).filter((k) => (rankOf.get(k) ?? 99) < MAX_NAMED_REASONS)
      .sort((a, b) => ex.lost.get(b)!.length - ex.lost.get(a)!.length || rankOf.get(a)! - rankOf.get(b)!);
    named.forEach((k) => {
      segs.push(mk({ key: `reason:${k}`, kind: 'lost', label: reasonLabel(k), color: FLOW_COLORS.reasons[rankOf.get(k)!], leadIds: ex.lost.get(k)! }));
    });
    const otherKeys = Array.from(ex.lost.keys()).filter((k) => (rankOf.get(k) ?? 99) >= MAX_NAMED_REASONS);
    if (otherKeys.length > 0) {
      segs.push(mk({
        key: 'other', kind: 'lost', label: otherKeys.length === 1 ? reasonLabel(otherKeys[0]) : `Other (${otherKeys.length} reasons)`, color: FLOW_COLORS.other,
        leadIds: otherKeys.flatMap((k) => ex.lost.get(k)!),
        members: otherKeys.map((k) => ({ label: reasonLabel(k), count: ex.lost.get(k)!.length })).sort((a, b) => b.count - a.count),
      }));
    }
    if (ex.open.length > 0) {
      segs.push(mk({ key: 'open', kind: 'open', label: 'Still open', color: FLOW_COLORS.open, leadIds: ex.open }));
    }

    const lost = segs.filter((s) => s.kind === 'lost').reduce((a, s) => a + s.count, 0);
    lostCount[stage] = lost;
    totalOpen += ex.open.length;
    recordNode({
      id: meta.id, label: meta.label, sublabel: `${lost} lost · ${ex.open.length} open`, column: meta.column, category: 'exit',
      value: nodeTotal, pctOfTotal: pct(nodeTotal), color: FLOW_COLORS.lost, leadIds: segs.flatMap((s) => s.leadIds),
      exitStage: stage, segments: segs,
    });
  });

  // ---- links ----
  sortedChannels.forEach((ch) => {
    addLink(`src_${ch}`, 'agg_total', channelLeads[ch].length, `${channelNames[ch] || ch} inflow`, 'Inbound inquiries from this channel', FLOW_COLORS.sources[0], 0.32);
  });
  addLink('agg_total', 'node_contacted', contactedIds.length, 'Contacted', 'Inquiries reached by admissions', FLOW_COLORS.main, 0.3);
  addLink('node_contacted', 'node_trial', trialIds.length, 'Trial attended', 'Contacted leads who attended a trial', FLOW_COLORS.main, 0.3);
  addLink('node_trial', 'node_converted', enrolledIds.length, 'Enrolled', 'Attended a trial and accepted enrolment', FLOW_COLORS.enrolled, 0.35);
  EXIT_ORDER.forEach((stage) => {
    const meta = EXIT_META[stage];
    const node = nodesMap.get(meta.id);
    node?.segments?.forEach((s) => {
      addLink(meta.from, meta.id, s.count, `${s.label}: ${s.count}`, s.kind === 'open' ? 'Still in the pipeline at this stage' : `Lost: ${s.label.toLowerCase()}`, s.color, 0.5, s.key);
    });
  });

  // ---- reconciliation ----
  const errors: string[] = [];
  nodesMap.forEach((n) => {
    const i = inflow[n.id] || 0;
    const o = outflow[n.id] || 0;
    if (n.category === 'source') {
      if (o !== n.value) errors.push(`${n.label}: outgoing (${o}) ≠ value (${n.value})`);
    } else if (n.category === 'exit' || n.category === 'enrolled') {
      if (i !== n.value) errors.push(`${n.label}: incoming (${i}) ≠ value (${n.value})`);
    } else {
      if (i !== n.value) errors.push(`${n.label}: incoming (${i}) ≠ value (${n.value})`);
      if (o !== n.value) errors.push(`${n.label}: outgoing (${o}) ≠ value (${n.value})`);
    }
  });
  const lost = lostCount.before_contact + lostCount.before_trial + lostCount.after_trial;
  if (N > 0 && enrolledIds.length + totalOpen + lost !== N) {
    errors.push(`Enrolled + open + lost (${enrolledIds.length + totalOpen + lost}) ≠ total leads (${N})`);
  }
  const reconciled = errors.length === 0;

  const colSums = [0, 0, 0, 0, 0];
  nodesMap.forEach((n) => {
    if (n.category !== 'exit') colSums[n.column] += n.value;
  });

  return {
    totalLeads: N,
    columns: ['Sources', 'Inbound Leads', 'Contacted', 'Trial Attended', 'Enrolled'].map((title, index) => ({ index, title, sum: colSums[index] })),
    nodes: Array.from(nodesMap.values()),
    links,
    summary: {
      enrolled: enrolledIds.length, open: totalOpen, lost,
      lostBeforeContact: lostCount.before_contact, lostBeforeTrial: lostCount.before_trial, lostAfterTrial: lostCount.after_trial,
      total: N, reconciled,
      footerText: `${enrolledIds.length} enrolled + ${totalOpen} open + ${lostCount.before_contact} + ${lostCount.before_trial} + ${lostCount.after_trial} lost = ${N} ${reconciled ? '✓' : '✗'}`,
      openFootnoteText: `Open: ${totalOpen}`,
    },
    reconciliationErrors: errors,
  };
}

// ------------------------------------------------------------------ layout

export interface PlacedSegment extends ExitSegment {
  y: number;
  h: number;
}
export interface PlacedNode extends LeadFlowNode {
  x: number;
  y: number;
  w: number;
  h: number;
  placedSegments?: PlacedSegment[];
}
export interface PlacedLink extends LeadFlowLink {
  sourceY0: number;
  sourceH: number;
  targetY0: number;
  targetH: number;
}
export interface SankeyLayoutResult {
  svgWidth: number;
  svgHeight: number;
  viewBox: string;
  placedNodes: PlacedNode[];
  placedLinks: PlacedLink[];
  scale: number;
  leftMargin: number;
  rightMargin: number;
  top: number;
  labelBaselineY: number; // exit-bar labels all start here, below the tallest exit bar
  blockWidth: number;
  maxRows: number;
}

/**
 * Layout rules:
 * - Main path bars are top-aligned; ribbons between them are flat bands.
 * - Each exit bar sits below the main path, in the column the leads were heading to.
 * - Ribbons into an exit bar come from the stage bar, one per segment, in the same order at both ends, so none cross.
 * - Labels belong to bars: headers above stage bars, source names left of source bars, exit labels under exit bars.
 *   No text is printed over a ribbon.
 */
export function computeSankeyLayout(flow: LeadFlowResult, targetWidth = 1160): SankeyLayoutResult {
  const N = flow.totalLeads;
  const W = targetWidth;
  const top = 86;
  const nodeW = 18;
  if (N === 0 || flow.nodes.length === 0) {
    return { svgWidth: W, svgHeight: 260, viewBox: `0 0 ${W} 260`, placedNodes: [], placedLinks: [], scale: 1, leftMargin: 180, rightMargin: 190, top, labelBaselineY: 0, blockWidth: 0, maxRows: 0 };
  }

  const sources = flow.nodes.filter((n) => n.category === 'source');
  const longest = Math.max(12, ...sources.map((s) => s.label.length));
  const leftMargin = Math.min(Math.max(Math.round(longest * 7.8) + 36, 160), 250);
  const rightMargin = 190;
  const colSpacing = (W - leftMargin - rightMargin - nodeW) / 4;
  const colX = (c: number) => leftMargin + c * colSpacing;
  const blockWidth = Math.min(colSpacing - 10, 190);

  const scale = Math.min(220 / N, 14);
  const mainH = N * scale;
  const dockTop = top + mainH + 66;

  const placed = new Map<string, PlacedNode>();
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));

  // sources: contiguous, ordered as in flow.nodes (largest first)
  let sy = top;
  sources.forEach((n) => {
    const h = n.value * scale;
    placed.set(n.id, { ...n, x: colX(0), y: sy, w: nodeW, h });
    sy += h;
  });
  // main path
  const mainCols: [string, number][] = [['agg_total', 1], ['node_contacted', 2], ['node_trial', 3], ['node_converted', 4]];
  mainCols.forEach(([id, c]) => {
    const n = byId.get(id);
    if (n) placed.set(id, { ...n, x: colX(c), y: top, w: nodeW, h: n.value * scale });
  });
  // exit bars: one row, segments stacked in order
  let maxExitH = 0;
  let maxRows = 0;
  flow.nodes.filter((n) => n.category === 'exit').forEach((n) => {
    const raw = n.value * scale;
    const f = raw > 0 && raw < 8 ? 8 / raw : 1;
    let yy = dockTop;
    const segs: PlacedSegment[] = (n.segments || []).map((s) => {
      const h = s.count * scale * f;
      const p = { ...s, y: yy, h };
      yy += h;
      return p;
    });
    const h = yy - dockTop;
    maxExitH = Math.max(maxExitH, h);
    maxRows = Math.max(maxRows, segs.length);
    placed.set(n.id, { ...n, x: colX(n.column), y: dockTop, w: nodeW, h, placedSegments: segs });
  });

  // ribbons
  const outgoing = new Map<string, LeadFlowLink[]>();
  flow.links.forEach((l) => {
    if (l.value <= 0) return;
    if (!outgoing.has(l.source)) outgoing.set(l.source, []);
    outgoing.get(l.source)!.push(l);
  });
  const segOrder = (l: LeadFlowLink) => {
    const t = placed.get(l.target);
    if (!t || !t.placedSegments) return -1; // main band first
    return t.placedSegments.findIndex((s) => s.key === l.segmentKey);
  };
  const placedLinks: PlacedLink[] = [];
  const aggIn = new Map<string, number>();
  outgoing.forEach((list, srcId) => {
    const src = placed.get(srcId);
    if (!src) return;
    list.sort((a, b) => segOrder(a) - segOrder(b));
    let cursor = src.y;
    list.forEach((l) => {
      const tgt = placed.get(l.target);
      if (!tgt) return;
      const sourceH = l.value * scale;
      let targetY0 = tgt.y;
      let targetH = sourceH;
      if (tgt.placedSegments) {
        const seg = tgt.placedSegments.find((s) => s.key === l.segmentKey);
        if (seg) { targetY0 = seg.y; targetH = seg.h; }
      } else if (tgt.id === 'agg_total') {
        targetY0 = top + (aggIn.get(tgt.id) || 0);
        aggIn.set(tgt.id, (aggIn.get(tgt.id) || 0) + sourceH);
      }
      placedLinks.push({ ...l, sourceY0: cursor, sourceH, targetY0, targetH });
      cursor += sourceH;
    });
  });

  const labelBaselineY = dockTop + maxExitH + 28;
  const svgHeight = Math.round(labelBaselineY + 44 + maxRows * 19 + 30);
  return {
    svgWidth: W, svgHeight, viewBox: `0 0 ${W} ${svgHeight}`,
    placedNodes: Array.from(placed.values()), placedLinks, scale, leftMargin, rightMargin, top, labelBaselineY, blockWidth, maxRows,
  };
}
