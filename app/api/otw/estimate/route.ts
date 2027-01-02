export const runtime = 'nodejs';

import { getOtwConfig } from '@/lib/otw-config';
import { getPrisma } from '@/lib/db';
import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/roles';
import { getActiveSubscription, getMembershipBenefits, getPlanCodeFromSubscription } from '@/lib/membership';
import { calculatePriceBreakdownCents } from '@/lib/pricing';
import { calculateServiceMiles } from '@/lib/service-miles';
import { ServiceType } from '@prisma/client';
import { isServiceTypeAllowedForPlan } from '@/lib/service-miles-access';

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const miles = Number(formData.get('miles')) || 1;
    const durationMinutes = Number(formData.get('durationMinutes')) || Math.ceil(miles * 5);
    const waitMinutes = Number(formData.get('waitMinutes')) || 10;
    const serviceTypeRaw = String(formData.get('serviceType') ?? 'FOOD').toUpperCase();
    const serviceType = (['FOOD', 'STORE', 'FRAGILE', 'CONCIERGE', 'RIDE'].includes(serviceTypeRaw)
      ? serviceTypeRaw
      : 'FOOD') as ServiceType;

    const user = await getCurrentUser();
    let membershipBenefits = getMembershipBenefits(null);

    if (user) {
      const sub = await getActiveSubscription(user.id);
      if (sub?.plan && !isServiceTypeAllowedForPlan(sub.plan.allowedServiceTypes, serviceType)) {
        return NextResponse.json(
          { error: `Service type ${serviceType} is not available on your plan.` },
          { status: 403 },
        );
      }
      const planCode = getPlanCodeFromSubscription(sub);
      membershipBenefits = getMembershipBenefits(planCode);
    }

    const { config } = await getOtwConfig(getPrisma());
    const pricing = calculatePriceBreakdownCents({
      miles,
      serviceType: serviceType as 'FOOD' | 'STORE' | 'FRAGILE' | 'CONCIERGE' | 'RIDE',
      discount: membershipBenefits.discount,
      waiveServiceFee: membershipBenefits.waiveServiceFee,
      services: config.services,
    });

    const milesQuote = calculateServiceMiles({
      travelMinutes: durationMinutes,
      serviceType,
      scheduledStart: new Date(),
      quotedAt: new Date(),
      waitMinutes,
    });

    return NextResponse.json({
      basePrice: pricing.basePriceCents,
      discountedPrice: pricing.totalCents,
      miles,
      discount: membershipBenefits.discount,
      waiveServiceFee: membershipBenefits.waiveServiceFee,
      serviceMiles: milesQuote.serviceMilesFinal,
    });
  } catch (error) {
    console.error('Estimate error:', error);
    return new NextResponse('Invalid request', { status: 400 });
  }
}
