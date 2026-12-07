'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Users, RefreshCw, AlertTriangle, Loader2 } from 'lucide-react';
import type { Lead } from '@/src/services/tutoringService';
import { apiFetch } from '@/lib/api';
import {
  computeSankeyLayout,
  FLOW_COLORS,
  type LeadFlowResult,
  type PlacedLink,
  type PlacedNode,
  type PlacedSegment,
} from '@/lib/leadFlow';
import { LeadFlowSvg, type FlowTarget } from './LeadFlowSvg';

interface LeadFlowDiagramProps {
  leads: Lead[];
  onSelectLead?: (lead: Lead) => void;
  // kept so existing callers keep compiling; the diagram itself does not use them
  onUpdateStage?: (leadId: string, toStage: string) => void;
  onBookTrial?: (lead: Lead) => void;
  onTrialOutcome?: (lead: Lead) => void;
  onConvert?: (lead: Lead) => void;
  onMarkLost?: (lead: Lead) => void;
}

interface Tip {
  x: number;
  y: number;
  title: string;
  value: number;
  pctOfTotal: number;
  pctOfSource?: number;
  context?: string;
  lines?: { label: string; value: string }[];
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const LeadFlowDiagram: React.FC<LeadFlowDiagramProps> = ({ leads, onSelectLead }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [channel, setChannel] = useState<string>('all');
  const [flow, setFlow] = useState<LeadFlowResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<{ nodeId: string; segKey?: string } | null>(null);
  const [hover, setHover] = useState<FlowTarget | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // The server is the only source of truth: the lead list does not carry the stage history needed for exact accounting.
  useEffect(() => {
    let ignore = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await apiFetch(`/api/data?type=lead_flow&channel=${encodeURIComponent(channel)}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load the lead flow');
        if (!ignore) setFlow(json);
      } catch (e: any) {
        if (!ignore) setError(e.message || 'Failed to load the lead flow');
      } finally {
        if (!ignore) setLoading(false);
      }
    };
    load();
    return () => {
      ignore = true;
    };
  }, [channel, leads, reloadKey]);

  useEffect(() => {
    if (flow && !flow.summary.reconciled) console.error('[LeadFlowDiagram] Flow does not reconcile:', flow.reconciliationErrors);
  }, [flow]);

  const layout = useMemo(() => (flow ? computeSankeyLayout(flow, 1160) : null), [flow]);

  const channels = useMemo(() => {
    const m = new Map<string, number>();
    leads.forEach((l) => m.set(l.source_channel || 'other', (m.get(l.source_channel || 'other') || 0) + 1));
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [leads]);

  const place = (e: React.MouseEvent) => {
    const r = boxRef.current?.getBoundingClientRect();
    return { x: r ? e.clientX - r.left : 0, y: r ? e.clientY - r.top : 0 };
  };

  const onHoverNode = (e: React.MouseEvent, node: PlacedNode, seg?: PlacedSegment) => {
    const { x, y } = place(e);
    setHover({ nodeId: node.id, segKey: seg?.key });
    if (seg) {
      setTip({
        x, y, title: `${seg.label} · ${node.label}`, value: seg.count, pctOfTotal: seg.pctOfTotal,
        context: `${seg.pctOfNode}% of ${node.label.toLowerCase()}`,
        lines: seg.members?.map((m) => ({ label: m.label, value: String(m.count) })),
      });
    } else {
      const lines = node.segments?.map((s) => ({ label: s.label, value: String(s.count) }));
      setTip({ x, y, title: node.label, value: node.value, pctOfTotal: node.pctOfTotal, lines });
    }
  };
  const onHoverLink = (e: React.MouseEvent, l: PlacedLink) => {
    const { x, y } = place(e);
    setHover({ linkId: l.id });
    setTip({ x, y, title: l.contextTitle, value: l.value, pctOfTotal: flow && flow.totalLeads ? Math.round((l.value / flow.totalLeads) * 1000) / 10 : 0, pctOfSource: l.pctOfSource, context: l.contextDesc });
  };
  const onLeave = () => {
    setHover(null);
    setTip(null);
  };
  const onSelect = (nodeId: string, segKey?: string) => {
    setSelected((cur) => (cur && cur.nodeId === nodeId && cur.segKey === segKey ? null : { nodeId, segKey }));
  };

  // click-to-filter: the lead table follows the selected bar or reason segment
  const selectedNode = flow?.nodes.find((n) => n.id === selected?.nodeId);
  const selectedSeg = selectedNode?.segments?.find((s) => s.key === selected?.segKey);
  const selectedLeads = useMemo(() => {
    if (!selectedNode) return channel === 'all' ? leads : leads.filter((l) => l.source_channel === channel);
    const ids = new Set(selectedSeg ? selectedSeg.leadIds : selectedNode.leadIds);
    return leads.filter((l) => ids.has(l.id));
  }, [leads, channel, selectedNode, selectedSeg]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#ff2e63] font-sans">How effective is our lead funnel really?</h2>
              {flow && !flow.summary.reconciled && (
                <span className="flex items-center gap-1.5 px-3 py-1 bg-rose-100 border border-rose-300 text-rose-800 rounded-full text-xs font-bold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Flow does not reconcile: {flow.reconciliationErrors.join('; ')}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Every lead is counted once per step. Leads that do not move on leave below the main path, split by reason and by still-open.
              Click a bar or a reason to list its leads.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-700">
              <span className="font-semibold text-slate-500">Channel:</span>
              <select
                value={channel}
                onChange={(e) => {
                  setChannel(e.target.value);
                  setSelected(null);
                }}
                className="bg-transparent font-bold text-slate-900 focus:outline-none cursor-pointer"
              >
                <option value="all">All channels ({leads.length})</option>
                {channels.map(([c, n]) => (
                  <option key={c} value={c}>
                    {titleCase(c)} ({n})
                  </option>
                ))}
              </select>
            </div>
            {selected && (
              <button onClick={() => setSelected(null)} className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition flex items-center gap-1">
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reset filter</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        {error && (
          <div className="p-3 mb-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {error}
            </span>
            <button onClick={() => setReloadKey((k) => k + 1)} className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 font-bold hover:bg-rose-100">
              Retry
            </button>
          </div>
        )}
        {!flow && loading && (
          <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading…
          </div>
        )}
        {flow && flow.totalLeads === 0 && <div className="py-16 text-center text-xs text-slate-400 italic">No leads for this channel yet.</div>}

        {flow && layout && flow.totalLeads > 0 && (
          <>
            <div className="overflow-x-auto">
              <div ref={boxRef} className="relative" style={{ minWidth: 900, opacity: loading ? 0.6 : 1, transition: 'opacity 150ms' }}>
                <LeadFlowSvg
                  flow={flow}
                  layout={layout}
                  selected={selected}
                  hover={hover}
                  onSelect={onSelect}
                  onHoverNode={onHoverNode}
                  onHoverLink={onHoverLink}
                  onLeave={onLeave}
                />
                {tip && (
                  <div
                    className="absolute z-50 pointer-events-none p-3 bg-slate-900/95 text-white rounded-xl shadow-xl border border-slate-700 text-xs space-y-1.5"
                    style={{ left: Math.min(tip.x + 14, (boxRef.current?.clientWidth || 900) - 270), top: Math.max(tip.y - 70, 4), maxWidth: 260 }}
                  >
                    <div className="font-bold text-slate-100">{tip.title}</div>
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-lg font-extrabold font-mono">
                        {tip.value} <span className="text-[11px] font-normal text-slate-400">leads</span>
                      </span>
                      <span className="text-[11px] text-slate-300 font-mono">{tip.pctOfTotal}% of all</span>
                    </div>
                    {tip.pctOfSource !== undefined && <div className="text-[11px] text-emerald-300 font-mono">{tip.pctOfSource}% of the step it left</div>}
                    {tip.context && <div className="text-[11px] text-slate-400">{tip.context}</div>}
                    {tip.lines && tip.lines.length > 0 && (
                      <div className="pt-1.5 border-t border-slate-700 space-y-0.5">
                        {tip.lines.map((l) => (
                          <div key={l.label} className="flex justify-between gap-4 text-[11px]">
                            <span className="text-slate-300">{l.label}</span>
                            <span className="font-mono font-bold">{l.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <Legend color={FLOW_COLORS.sources[0]} label="Sources" />
                <Legend color={FLOW_COLORS.main} label="Main path" />
                <Legend color={FLOW_COLORS.enrolled} label="Enrolled" />
                <Legend color={FLOW_COLORS.open} label="Still open" />
                <span className="flex items-center gap-1.5">
                  <span className="flex">
                    {FLOW_COLORS.reasons.map((c) => (
                      <span key={c} className="w-3 h-3.5 first:rounded-l-sm last:rounded-r-sm" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="font-semibold text-slate-700">Lost, by reason</span>
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono text-slate-500">{flow.summary.openFootnoteText}</span>
                <span className="font-mono text-xs bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl text-slate-800 font-bold">{flow.summary.footerText}</span>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <span className="p-1 rounded-lg bg-slate-100 text-slate-800">
              <Users className="w-4 h-4" />
            </span>
            <h3 className="font-bold text-slate-900 text-sm">
              {selectedNode ? `Filtered: ${selectedNode.label}${selectedSeg ? ` · ${selectedSeg.label}` : ''}` : `All leads (${channel === 'all' ? 'all channels' : channel})`}
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono text-xs font-bold">{selectedLeads.length} leads</span>
          </div>
          <span className="text-xs text-slate-400 font-mono hidden sm:inline">Click a bar or reason above to filter</span>
        </div>

        {selectedLeads.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-xs font-mono">No leads match this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-2.5 px-3">Lead code</th>
                  <th className="py-2.5 px-3">Student / guardian</th>
                  <th className="py-2.5 px-3">Channel</th>
                  <th className="py-2.5 px-3">Stage</th>
                  <th className="py-2.5 px-3">Lost reason</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {selectedLeads.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-3 font-bold text-slate-900">{l.code}</td>
                    <td className="py-2.5 px-3 font-sans">
                      <div className="font-bold text-slate-900">{l.name}</div>
                      {l.guardian_name && <div className="text-[11px] text-slate-400">Parent: {l.guardian_name}</div>}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-sans text-[11px] font-medium capitalize">{l.source_channel || 'other'}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full font-sans text-[11px] font-bold ${
                          l.current_stage === 'converted' ? 'bg-emerald-100 text-emerald-800' : l.current_stage === 'lost' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {l.current_stage.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      {l.lost_reason ? <span className="text-rose-700 font-medium capitalize">{l.lost_reason}</span> : <span className="text-slate-400 italic">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {onSelectLead && (
                        <button onClick={() => onSelectLead(l)} className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-sans font-semibold text-[11px] transition-colors">
                          View details
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

const Legend: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <div className="flex items-center gap-1.5">
    <span className="w-3.5 h-3.5 rounded-sm" style={{ background: color }} />
    <span className="font-semibold text-slate-700">{label}</span>
  </div>
);
