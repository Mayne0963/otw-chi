'use client';

import { useEffect, useMemo, useState } from 'react';
import { buildRecurringProposal, buildBookingAcknowledgment } from '@/lib/otw-sales-messages';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwStatPill from '@/components/ui/otw/OtwStatPill';
import type { CommandFinancialEvidence } from '@/lib/command-financial-evidence';

type SummaryResponse = {
  financialEvidence?: CommandFinancialEvidence;
  command?: {windowDays:number;unverifiedBookingLeads:number;truncated:boolean;qualifiedLeads:number;uniqueProspects:number;highPriority:number;dueFollowUps:number;forecastCents:number;forecastProfitCents:number;prospects:Array<{id:string;name:string|null;email:string|null;businessName:string|null;score:number;priority:string;recommendation:string;forecastCents:number;forecastProfitCents:number;requiresQuoteReview:boolean;stage:string;followUpAt:string|null;salesNote:string}>};
  totals: {
    leads: number;
    events: number;
  };
  leadsByInterestType: Record<string, number>;
  leadsByServiceType: Record<string, number>;
  eventsByEventType: Record<string, number>;
  serviceDemand: {
    serviceViewsByServiceType: Record<string, number>;
    serviceSelectedByServiceType: Record<string, number>;
    leadsByServiceType: Record<string, number>;
  };
  funnels: {
    request: {
      requestStarts: number;
      requestSubmissions: number;
      abandonedSignals: number;
      loginRequiredCount: number;
    };
    membership: {
      membershipViews: number;
      membershipSelections: number;
      membershipCheckoutStarts: number;
      membershipCheckoutCompleted: number;
    };
    driver: {
      driverApplicationStarts: number;
      driverApplicationSubmissions: number;
    };
  };
  recent: {
    leads: Array<{
      id: string;
      createdAt: string;
      interestType: string;
      serviceType: string | null;
      name: string | null;
      email: string | null;
      phone: string | null;
      sourcePage: string | null;
      message: string | null;
      kind: string;
      details: string[];
      ownerNotified: boolean;
      instructions: string[];
      sales: { stage: string; followUpAt: string | null; salesNote: string };
    }>;
    events: Array<{
      id: string;
      createdAt: string;
      sessionId: string;
      eventType: string;
      page: string | null;
      serviceType: string | null;
      userId: string | null;
    }>;
  };
};

const money=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);

function ProposalDraft({prospect:p}:{prospect:{id:string;name:string|null;businessName:string|null;forecastCents:number;requiresQuoteReview:boolean;recommendation:string}}){
 const [kind,setKind]=useState('proposal');
 const [status,setStatus]=useState('');
 const draft=kind==='proposal'?buildRecurringProposal({name:p.name||p.businessName||'',forecastCents:p.forecastCents,requiresQuoteReview:p.requiresQuoteReview,recommendation:p.recommendation}):buildBookingAcknowledgment(p.id);
 return <details className="mt-3 border border-white/10 rounded p-3"><summary>Customer communication draft</summary>
 <select className="bg-black border rounded p-2 mt-2" value={kind} onChange={e=>{setKind(e.target.value);setStatus('');}}><option value="proposal">Service proposal</option><option value="ack">Booking acknowledgment</option></select>
 <p className="mt-2 font-semibold">{draft.subject}</p><pre className="whitespace-pre-wrap text-sm">{draft.text}</pre>
 <button type="button" className="border rounded p-2" onClick={async()=>{try{await navigator.clipboard.writeText(draft.subject+'\n\n'+draft.text);setStatus('Copied for review.');}catch{setStatus('Copy unavailable; select the draft text.');}}}>Copy draft</button><p role="status">{status}</p>
 <p className="text-xs text-white/60">Review before sending. No automatic email is sent.</p></details>;
}
function SalesEditor({lead}:{lead:{id:string;stage:string;followUpAt:string|null;salesNote:string}}){
 const [stage,setStage]=useState(lead.stage);
 const [date,setDate]=useState(lead.followUpAt?new Date(Date.parse(lead.followUpAt)-new Date(lead.followUpAt).getTimezoneOffset()*60000).toISOString().slice(0,16):'');
 const [note,setNote]=useState(lead.salesNote);
 const [status,setStatus]=useState('');
 const [busy,setBusy]=useState(false);
 async function save(){
  setBusy(true);setStatus('');
  try{
   const res=await fetch('/api/admin/otw/leads/'+encodeURIComponent(lead.id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({stage,followUpAt:date?new Date(date).toISOString():null,salesNote:note})});
   if(!res.ok)throw new Error('Unable to save');
   setStatus('Saved. Refresh to update pipeline totals.');
  }catch{setStatus('Unable to save. Retry.');}finally{setBusy(false);}
 }
 return <div className="mt-3 grid gap-2">
 <label>Sales stage<select className="block w-full bg-black border border-white/20 rounded p-2" value={stage} onChange={e=>setStage(e.target.value)}>{['NEW','CONTACTED','CONSULTATION','PROPOSAL','WON','LOST'].map(s=><option key={s}>{s}</option>)}</select></label>
 <label>Follow-up (local time)<input className="block w-full bg-black border border-white/20 rounded p-2" type="datetime-local" value={date} onChange={e=>setDate(e.target.value)}/></label>
 <label>Sales notes<textarea className="block w-full bg-black border border-white/20 rounded p-2" maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label>
 <button type="button" disabled={busy} onClick={save} className="rounded border border-otwGold p-2">{busy?'Saving…':'Save sales update'}</button>
 <p role="status">{status}</p></div>;
}
function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function ratio(numerator: number, denominator: number): string {
  if (denominator <= 0) return '0%';
  return `${Math.round((numerator / denominator) * 100)}%`;
}

function sortCountEntries(map: Record<string, number>) {
  return Object.entries(map ?? {}).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
}

function shortSession(sessionId: string) {
  if (!sessionId) return '';
  return sessionId.length <= 10 ? sessionId : `${sessionId.slice(0, 6)}…${sessionId.slice(-4)}`;
}

export default function AdminOtwAnalyticsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<SummaryResponse | null>(null);

  useEffect(() => {
    let active = true;

    fetch('/api/admin/otw/analytics/summary', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
      },
    })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as SummaryResponse | { error?: string } | null;
        if (!res.ok) {
          const message =
            payload && 'error' in payload && typeof payload.error === 'string'
              ? payload.error
              : `Request failed (${res.status})`;
          throw new Error(message);
        }
        return payload as SummaryResponse;
      })
      .then((data) => {
        if (!active) return;
        setSummary(data);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load analytics.');
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const conversionSnapshot = useMemo(() => {
    const leads = summary?.leadsByInterestType ?? {};
    const get = (key: string) => safeNumber(leads[key]);
    return {
      total: safeNumber(summary?.totals?.leads),
      serviceRequest: get('SERVICE_REQUEST'),
      membershipInterest: get('MEMBERSHIP_INTEREST'),
      driverInterest: get('DRIVER_INTEREST'),
      businessAccount: get('BUSINESS_ACCOUNT'),
      generalContact: get('GENERAL_CONTACT'),
      launchList: get('LAUNCH_LIST'),
    };
  }, [summary]);

  const requestFunnel = summary?.funnels?.request;
  const membershipFunnel = summary?.funnels?.membership;
  const driverFunnel = summary?.funnels?.driver;

  return (
    <OtwPageShell>
      <OtwSectionHeader title="OTW Command™" subtitle="Executive revenue pipeline and customer acquisition analytics." />

      {loading ? (
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <OtwCard key={i} className="p-5 sm:p-6">
              <div className="animate-pulse space-y-3">
                <div className="h-3 w-1/3 rounded bg-white/10" />
                <div className="h-7 w-1/2 rounded bg-white/5" />
                <div className="h-3 w-2/3 rounded bg-white/10" />
              </div>
            </OtwCard>
          ))}
        </div>
      ) : null}

      {error ? (
        <OtwCard className="mt-4 border border-red-500/30 bg-red-500/10 p-5 sm:p-6">
          <div className="text-sm font-semibold text-red-200">Unable to load analytics</div>
          <div className="mt-1 text-xs text-red-100/80">{error}</div>
        </OtwCard>
      ) : null}

      {summary && !loading && !error ? (
        <div className="mt-4 space-y-6">
          {summary.financialEvidence && <OtwCard className="p-5 sm:p-6">
            <h2 className="text-lg font-semibold">Recorded receipts and fleet maintenance</h2>
            <p className="text-sm text-white/70">
              Last {summary.financialEvidence.windowDays} days. Receipts use their recorded dates.
              Succeeded USD platform refunds use their Stripe creation dates. Fees remain unreconciled.
              Maintenance costs come from completed work orders.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <OtwStatPill label="Gross live Stripe receipts" value={money(summary.financialEvidence.grossLiveReceiptCents)} tone="gold" />
              <OtwStatPill label="Recorded live refunds" value={money(summary.financialEvidence.liveRefundCents)} tone="neutral" />
              <OtwStatPill label="Live receipts less recorded refunds" value={money(summary.financialEvidence.liveReceiptsLessRefundsCents)} tone="neutral" />
              <OtwStatPill label="Recorded maintenance cost" value={money(summary.financialEvidence.maintenance.costCents)} tone="neutral" />
            </div>
            {summary.financialEvidence.unclassifiedReceiptCount > 0 && (
              <p className="mt-3 text-sm text-white/70">
                Verify the payment mode of {summary.financialEvidence.unclassifiedReceiptCount} receipts totaling {money(summary.financialEvidence.unclassifiedReceiptCents)} before including them in collections.
              </p>
            )}
            {summary.financialEvidence.maintenance.missingCost > 0 && (
              <p className="mt-3 text-sm text-white/70">
                {summary.financialEvidence.maintenance.missingCost} completed maintenance records have no amount.
              </p>
            )}
            {summary.financialEvidence.maintenance.byVehicle.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr><th scope="col">Vehicle</th><th scope="col">Completed</th><th scope="col">Missing cost</th><th scope="col">Recorded cost</th></tr>
                  </thead>
                  <tbody>
                    {summary.financialEvidence.maintenance.byVehicle.map((vehicle) => (
                      <tr key={vehicle.vehicleId} className="border-t border-white/10">
                        <th scope="row" className="py-2 font-medium">{vehicle.code}{vehicle.label && ` · ${vehicle.label}`}</th>
                        <td>{vehicle.completed}</td>
                        <td>{vehicle.missingCost}</td>
                        <td>{money(vehicle.costCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </OtwCard>}
          {summary.command && <OtwCard className="p-5 sm:p-6">
            <h2 className="text-lg font-semibold">Recurring revenue pipeline</h2>
            <p className="mt-2 text-xs text-white/60">{summary.command.unverifiedBookingLeads} booking-source leads lack server qualification and are excluded from these forecasts. Review and requalify legacy leads before relying on their estimates.</p>
            <p className="text-xs text-white/60">Last 30 days of booking leads. Forecasts, not contracted or collected revenue. Highest forecast per customer email; {summary.command.truncated?'limited to latest 1,000 bookings.':'up to 1,000 bookings.'}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <OtwStatPill label="Unique prospects" value={String(summary.command.uniqueProspects)} tone="neutral"/>
              <OtwStatPill label="Due follow-ups" value={String(summary.command.dueFollowUps)} tone="gold"/>
              <OtwStatPill label="High priority" value={String(summary.command.highPriority)} tone="gold"/>
              <OtwStatPill label="Potential monthly revenue" value={money(summary.command.forecastCents)} tone="gold"/>
              <OtwStatPill label="Potential monthly profit" value={money(summary.command.forecastProfitCents)} tone="neutral"/>
            </div>
            <div className="mt-4 space-y-3">
              {summary.command.prospects.length===0 && <p>No qualified booking leads yet.</p>}
              {summary.command.prospects.map(p=><div key={p.id} className="rounded border border-white/10 p-3">
                <div className="font-semibold">{p.businessName || p.name || 'Customer'} · {p.priority} ({p.score}/100)</div>
                <div className="text-sm">{p.email || 'No email'} · {p.recommendation.replaceAll('_',' ').toLowerCase()}</div>
                <div className="text-sm">{money(p.forecastCents)}/month potential · {p.requiresQuoteReview?'Quote review required':'Road route calculated'}</div>
                <SalesEditor lead={p}/>
                <ProposalDraft prospect={p}/>
              </div>)}
            </div>
          </OtwCard>}
          <div className="grid gap-4 md:grid-cols-3">
            <OtwCard className="p-5 sm:p-6">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/55">Totals</div>
              <div className="mt-3 space-y-2">
                <OtwStatPill label="Leads" value={String(summary.totals.leads)} tone="gold" />
                <OtwStatPill label="Events" value={String(summary.totals.events)} tone="neutral" />
              </div>
            </OtwCard>

            <OtwCard className="p-5 sm:p-6">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/55">Request Funnel</div>
              <div className="mt-3 space-y-2">
                <OtwStatPill label="Starts" value={String(requestFunnel?.requestStarts ?? 0)} tone="neutral" />
                <OtwStatPill label="Submits" value={String(requestFunnel?.requestSubmissions ?? 0)} tone="success" />
                <div className="text-xs text-white/55">
                  Start to submit: {ratio(requestFunnel?.requestSubmissions ?? 0, requestFunnel?.requestStarts ?? 0)}
                </div>
              </div>
            </OtwCard>

            <OtwCard className="p-5 sm:p-6">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/55">Membership Funnel</div>
              <div className="mt-3 space-y-2">
                <OtwStatPill label="Views" value={String(membershipFunnel?.membershipViews ?? 0)} tone="neutral" />
                <OtwStatPill
                  label="Checkout Starts"
                  value={String(membershipFunnel?.membershipCheckoutStarts ?? 0)}
                  tone="gold"
                />
                <OtwStatPill
                  label="Completed"
                  value={String(membershipFunnel?.membershipCheckoutCompleted ?? 0)}
                  tone="success"
                />
              </div>
            </OtwCard>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <OtwCard className="p-5 sm:p-6">
              <div className="text-sm font-semibold">Conversion Snapshot</div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <OtwStatPill label="Total leads" value={String(conversionSnapshot.total)} tone="gold" />
                <OtwStatPill label="Service request" value={String(conversionSnapshot.serviceRequest)} tone="neutral" />
                <OtwStatPill
                  label="Membership interest"
                  value={String(conversionSnapshot.membershipInterest)}
                  tone="neutral"
                />
                <OtwStatPill label="Driver interest" value={String(conversionSnapshot.driverInterest)} tone="neutral" />
                <OtwStatPill
                  label="Business accounts"
                  value={String(conversionSnapshot.businessAccount)}
                  tone="neutral"
                />
                <OtwStatPill label="General contact" value={String(conversionSnapshot.generalContact)} tone="neutral" />
                <OtwStatPill label="Launch list" value={String(conversionSnapshot.launchList)} tone="neutral" />
              </div>
            </OtwCard>

            <OtwCard className="p-5 sm:p-6">
              <div className="text-sm font-semibold">Friction Signals</div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <OtwStatPill
                  label="Login required"
                  value={String(requestFunnel?.loginRequiredCount ?? 0)}
                  tone="neutral"
                />
                <OtwStatPill
                  label="Abandoned signals"
                  value={String(requestFunnel?.abandonedSignals ?? 0)}
                  tone="neutral"
                />
                <OtwStatPill
                  label="Driver starts"
                  value={String(driverFunnel?.driverApplicationStarts ?? 0)}
                  tone="neutral"
                />
                <OtwStatPill
                  label="Driver submits"
                  value={String(driverFunnel?.driverApplicationSubmissions ?? 0)}
                  tone="success"
                />
              </div>
            </OtwCard>
          </div>

          <OtwCard className="p-5 sm:p-6">
            <div className="text-sm font-semibold">Service Demand</div>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-[640px] w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-white/50">
                    <th className="py-2 pr-4">Service</th>
                    <th className="py-2 pr-4">Views</th>
                    <th className="py-2 pr-4">Selected</th>
                    <th className="py-2 pr-4">Leads</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {Array.from(
                    new Set([
                      ...Object.keys(summary.serviceDemand.serviceViewsByServiceType ?? {}),
                      ...Object.keys(summary.serviceDemand.serviceSelectedByServiceType ?? {}),
                      ...Object.keys(summary.serviceDemand.leadsByServiceType ?? {}),
                    ]),
                  )
                    .sort()
                    .map((key) => (
                      <tr key={key} className="text-white/85">
                        <td className="py-2 pr-4 font-medium">{key}</td>
                        <td className="py-2 pr-4">{summary.serviceDemand.serviceViewsByServiceType[key] ?? 0}</td>
                        <td className="py-2 pr-4">{summary.serviceDemand.serviceSelectedByServiceType[key] ?? 0}</td>
                        <td className="py-2 pr-4">{summary.serviceDemand.leadsByServiceType[key] ?? 0}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </OtwCard>

          <div className="grid gap-4 md:grid-cols-2">
            <OtwCard className="p-5 sm:p-6">
              <div className="text-sm font-semibold">Recent Leads</div>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-[720px] w-full text-xs">
                  <thead>
                    <tr className="text-left uppercase tracking-wide text-white/50">
                      <th className="py-2 pr-4">Created</th>
                      <th className="py-2 pr-4">Type</th>
                      <th className="py-2 pr-4">Service</th>
                      <th className="py-2 pr-4">Name</th>
                      <th className="py-2 pr-4">Email</th>
                      <th className="py-2 pr-4">Phone</th>
                      <th className="py-2 pr-4">Source</th>
                      <th className="py-2 pr-4">Details</th>
                      <th className="py-2 pr-4">Email alert</th>
                      <th className="py-2 pr-4">Follow-up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {summary.recent.leads.map((lead) => (
                      <tr key={lead.id} className="text-white/80">
                        <td className="py-2 pr-4 whitespace-nowrap">
                          {new Date(lead.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.kind}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.serviceType ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.name ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.email ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.phone ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.sourcePage ?? '-'}</td>
                        <td className="py-2 pr-4 min-w-[260px] whitespace-pre-wrap">
                          {[...lead.details, ...lead.instructions, ...(lead.message ? [`Message: ${lead.message}`] : [])].join('\n') || '-'}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap">{lead.ownerNotified ? 'Sent' : 'Not sent'}</td>
                        <td className="py-2 pr-4 min-w-[220px]">
                          <details>
                            <summary className="cursor-pointer">{lead.sales.stage}</summary>
                            <SalesEditor lead={{ id: lead.id, ...lead.sales }} />
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </OtwCard>

            <OtwCard className="p-5 sm:p-6">
              <div className="text-sm font-semibold">Recent Events</div>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-[720px] w-full text-xs">
                  <thead>
                    <tr className="text-left uppercase tracking-wide text-white/50">
                      <th className="py-2 pr-4">Created</th>
                      <th className="py-2 pr-4">Event</th>
                      <th className="py-2 pr-4">Service</th>
                      <th className="py-2 pr-4">Page</th>
                      <th className="py-2 pr-4">Session</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {summary.recent.events.map((event) => (
                      <tr key={event.id} className="text-white/80">
                        <td className="py-2 pr-4 whitespace-nowrap">
                          {new Date(event.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap">{event.eventType}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{event.serviceType ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{event.page ?? '-'}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{shortSession(event.sessionId)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </OtwCard>
          </div>

          <OtwCard className="p-5 sm:p-6">
            <div className="text-sm font-semibold">Events By Type</div>
            <div className="mt-3 grid gap-2 md:grid-cols-3">
              {sortCountEntries(summary.eventsByEventType).map(([key, count]) => (
                <OtwStatPill key={key} label={key} value={String(count)} tone="neutral" />
              ))}
            </div>
          </OtwCard>
        </div>
      ) : null}
    </OtwPageShell>
  );
}
