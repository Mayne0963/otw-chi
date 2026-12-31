export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { describeLead, leadDetails } from '@/lib/lead-notification';
import { NextResponse } from 'next/server';
import { getPrisma } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { readCommandFinancialEvidence } from '@/lib/command-financial-evidence';

function readAllCount(row: { _count: unknown }): number {
  const count = row._count as { _all?: number } | true | null | undefined;
  if (!count || count === true) return 0;
  return typeof count._all === 'number' ? count._all : 0;
}

function toCountMap<T extends string>(rows: Array<{ key: T | null; count: number }>) {
  const out: Partial<Record<T, number>> = {};
  for (const row of rows) {
    if (!row.key) continue;
    out[row.key] = row.count;
  }
  return out;
}

export async function GET() {
  try {
    await requireRole(['ADMIN']);
  } catch (_error) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const prisma = getPrisma();

  const [
    totalLeads,
    leadsByInterestTypeRows,
    leadsByServiceTypeRows,
    totalEvents,
    eventsByEventTypeRows,
    serviceViewsByServiceTypeRows,
    serviceSelectedByServiceTypeRows,
    requestStarts,
    requestSubmissions,
    requestAbandonedSignals,
    membershipViews,
    membershipSelections,
    membershipCheckoutStarts,
    membershipCheckoutCompleted,
    driverApplicationStarts,
    driverApplicationSubmissions,
    loginRequiredCount,
    recentLeads,
    recentEvents,
    financialEvidence,
  ] = await Promise.all([
    prisma.otwLead.count(),
    prisma.otwLead.groupBy({
      by: ['interestType'],
      _count: { _all: true },
    } as const),
    prisma.otwLead.groupBy({
      by: ['serviceType'],
      _count: { _all: true },
    } as const),
    prisma.otwSiteEvent.count(),
    prisma.otwSiteEvent.groupBy({
      by: ['eventType'],
      _count: { _all: true },
    } as const),
    prisma.otwSiteEvent.groupBy({
      by: ['serviceType'],
      where: { eventType: 'SERVICE_VIEW' },
      _count: { _all: true },
    } as const),
    prisma.otwSiteEvent.groupBy({
      by: ['serviceType'],
      where: { eventType: 'SERVICE_SELECTED' },
      _count: { _all: true },
    } as const),
    prisma.otwSiteEvent.count({ where: { eventType: 'REQUEST_STARTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'REQUEST_SUBMITTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'REQUEST_ABANDONED_SIGNAL' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'MEMBERSHIP_VIEW' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'MEMBERSHIP_SELECTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'MEMBERSHIP_CHECKOUT_STARTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'MEMBERSHIP_CHECKOUT_COMPLETED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'DRIVER_APPLICATION_STARTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'DRIVER_APPLICATION_SUBMITTED' } }),
    prisma.otwSiteEvent.count({ where: { eventType: 'LOGIN_REQUIRED' } }),
    prisma.otwLead.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        createdAt: true,
        interestType: true,
        serviceType: true,
        name: true,
        email: true,
        phone: true,
        sourcePage: true,
        message: true,
        qualificationSource: true,
        metadata: true,
      },
    }),
    prisma.otwSiteEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        createdAt: true,
        sessionId: true,
        eventType: true,
        page: true,
        serviceType: true,
        userId: true,
      },
    }),
    readCommandFinancialEvidence(prisma, new Date()),
  ]);

  const leadsByInterestType = toCountMap(
    leadsByInterestTypeRows.map((row) => ({
      key: row.interestType,
      count: readAllCount(row),
    })),
  );
  const leadsByServiceType = toCountMap(
    leadsByServiceTypeRows.map((row) => ({
      key: row.serviceType,
      count: readAllCount(row),
    })),
  );
  const eventsByEventType = toCountMap(
    eventsByEventTypeRows.map((row) => ({
      key: row.eventType,
      count: readAllCount(row),
    })),
  );
  const serviceViewsByServiceType = toCountMap(
    serviceViewsByServiceTypeRows.map((row) => ({
      key: row.serviceType,
      count: readAllCount(row),
    })),
  );
  const serviceSelectedByServiceType = toCountMap(
    serviceSelectedByServiceTypeRows.map((row) => ({
      key: row.serviceType,
      count: readAllCount(row),
    })),
  );

  const windowStart = new Date(Date.now()-30*86400000);
  const bookingLeads = await prisma.otwLead.findMany({
    where:{sourcePage:'/order',qualificationSource:'AUTHENTICATED_BOOKING_V1',createdAt:{gte:windowStart}},
    orderBy:{createdAt:'desc'},take:1001,
    select:{id:true,name:true,email:true,createdAt:true,metadata:true},
  });
  const unverifiedBookingLeads = await prisma.otwLead.count({
    where: { sourcePage: '/order', createdAt: { gte: windowStart }, OR: [
      { qualificationSource: null }, { qualificationSource: { not: 'AUTHENTICATED_BOOKING_V1' } },
    ] },
  });
  const record=(v:unknown):Record<string,unknown>=>v && typeof v==='object' && !Array.isArray(v)?v as Record<string,unknown>:{};
  const number=(v:unknown)=>typeof v==='number' && Number.isFinite(v) && v>=0?v:0;
  const prospects=bookingLeads.slice(0,1000).flatMap(lead=>{
    const m=record(lead.metadata), q=record(m.revenueQualification), sales=record(m.salesWorkflow);
    if(q.version!==1) return [];
    return [{id:lead.id,name:lead.name,email:lead.email,businessName:typeof m.businessName==='string'?m.businessName:null,score:number(q.score),priority:String(q.priority),recommendation:String(q.recommendation),forecastCents:number(q.forecastCents),forecastProfitCents:number(q.forecastProfitCents),requiresQuoteReview:q.requiresQuoteReview===true,stage:typeof sales.stage==='string'?sales.stage:'NEW',followUpAt:typeof sales.followUpAt==='string'?sales.followUpAt:null,salesNote:typeof sales.salesNote==='string'?sales.salesNote:''}];
  }).sort((a,b)=>b.score-a.score);
  // Use the highest forecast per email to avoid summing overlapping requests.
  const unique=new Map<string,typeof prospects[number]>();
  for(const p of prospects){const k=p.email?.trim().toLowerCase()||p.id; if(!unique.has(k)||unique.get(k)!.forecastCents<p.forecastCents)unique.set(k,p);}
  const pipeline=[...unique.values()];
  const open=pipeline.filter(p=>!['WON','LOST'].includes(p.stage));
  const command={windowDays:30,unverifiedBookingLeads,truncated:bookingLeads.length>1000,qualifiedLeads:prospects.length,uniqueProspects:pipeline.length,dueFollowUps:open.filter(p=>p.followUpAt && Date.parse(p.followUpAt)<=Date.now()).length,highPriority:open.filter(p=>p.priority==='HIGH').length,forecastCents:open.reduce((s,p)=>s+p.forecastCents,0),forecastProfitCents:open.reduce((s,p)=>s+p.forecastProfitCents,0),prospects:pipeline.sort((a,b)=>b.score-a.score).slice(0,50)};
  return NextResponse.json({
    command,
    financialEvidence,
    totals: {
      leads: totalLeads,
      events: totalEvents,
    },
    leadsByInterestType,
    leadsByServiceType,
    eventsByEventType,
    serviceDemand: {
      serviceViewsByServiceType,
      serviceSelectedByServiceType,
      leadsByServiceType,
    },
    funnels: {
      request: {
        requestStarts,
        requestSubmissions,
        abandonedSignals: requestAbandonedSignals,
        loginRequiredCount,
      },
      membership: {
        membershipViews,
        membershipSelections,
        membershipCheckoutStarts,
        membershipCheckoutCompleted,
      },
      driver: {
        driverApplicationStarts,
        driverApplicationSubmissions,
      },
    },
    recent: {
      leads: recentLeads.map(({ metadata, qualificationSource, ...lead }) => ({
        ...lead,
        kind: describeLead({ ...lead, qualificationSource, metadata }),
        details: leadDetails(metadata).flatMap(([label, value]) => value ? [`${label}: ${value}`] : []),
        sales: (() => {
          const sales = record(record(metadata).salesWorkflow);
          return {
            stage: typeof sales.stage === 'string' ? sales.stage : 'NEW',
            followUpAt: typeof sales.followUpAt === 'string' ? sales.followUpAt : null,
            salesNote: typeof sales.salesNote === 'string' ? sales.salesNote : '',
          };
        })(),
        instructions: ['pickupInstructions', 'dropoffInstructions'].flatMap((key) => {
          const value = record(metadata)[key];
          return typeof value === 'string' && value ? [`${key === 'pickupInstructions' ? 'Pickup' : 'Dropoff'} instructions: ${value}`] : [];
        }),
        ownerNotified: record(record(metadata).notification).owner === 'SENT',
      })),
      events: recentEvents,
    },
  });
}
