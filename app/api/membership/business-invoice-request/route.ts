import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { validateAddress } from '@/lib/geocoding';
import {
  buildBusinessAddressSummary,
  businessMembershipInvoiceRequestSchema,
  getBusinessMembershipProfileFieldErrors,
  shouldValidateBusinessAddress,
} from '@/lib/business-membership-profile';
import { isBusinessMembershipPlanName } from '@/lib/membership';
import { proposalInvoiceIntake, ProposalReviewError } from '@/lib/business-invoice-proposal';

export const runtime = 'nodejs';

function received(invoiceRequest: { id: string; planName: string; validatedAddress: string | null }) {
  return NextResponse.json({ success: true,
    message: `Invoice request received for ${invoiceRequest.planName}. OTW will follow up with your business contact shortly.`,
    invoiceRequest: { id: invoiceRequest.id, planName: invoiceRequest.planName, validatedAddress: invoiceRequest.validatedAddress },
  });
}

export async function POST(req: Request) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const currentUser = await getCurrentUser();
    const body = await req.json().catch(() => null);
    const parsed = businessMembershipInvoiceRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Please correct the highlighted fields and try again.',
          fieldErrors: getBusinessMembershipProfileFieldErrors(parsed.error),
        },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const prisma = getPrisma();
    const planRecord = data.planId
      ? await prisma.membershipPlan.findUnique({
          where: { id: data.planId },
          select: { id: true, name: true },
        })
      : await prisma.membershipPlan.findFirst({
          where: { name: data.planName },
          select: { id: true, name: true },
        });

    const resolvedPlanName = planRecord?.name ?? data.planName;
    if (!isBusinessMembershipPlanName(resolvedPlanName)) {
      return NextResponse.json(
        { error: 'Select a valid business membership plan before requesting an invoice.' },
        { status: 400 },
      );
    }

    const intake = {
      userId: currentUser?.id ?? null, sourceLeadId: data.sourceLeadId ?? null,
      planName: resolvedPlanName, businessLegalName: data.businessLegalName, employeeCount: data.employeeCount,
      primaryBusinessStreetAddress: data.primaryBusinessStreetAddress, primaryBusinessCity: data.primaryBusinessCity,
      primaryBusinessStateProvince: data.primaryBusinessStateProvince, primaryBusinessPostalCode: data.primaryBusinessPostalCode,
      primaryBusinessCountry: data.primaryBusinessCountry, industryType: data.industryType,
      primaryContactFullName: data.primaryContactFullName, primaryContactEmail: data.primaryContactEmail,
      primaryContactPhone: data.primaryContactPhone, businessWebsiteUrl: data.businessWebsiteUrl, taxIdVatNumber: data.taxIdVatNumber,
    };
    const replay = await proposalInvoiceIntake(intake, 'lookup');
    if (replay) return received(replay);

    let validatedAddress: string | null = null;
    let addressValidatedAt: Date | null = null;

    if (shouldValidateBusinessAddress(data.primaryBusinessCountry)) {
        const validationCandidate = buildBusinessAddressSummary(data);
        const verifiedAddress = await validateAddress(validationCandidate).catch(() => null);
        if (!verifiedAddress) {
          return NextResponse.json(
            {
              error: 'We could not verify the business address provided.',
              fieldErrors: {
                primaryBusinessStreetAddress:
                  'We could not verify this U.S. address. Check the street, city, state, and postal code.',
              },
            },
            { status: 400 },
          );
        }

        validatedAddress = verifiedAddress.formattedAddress;
        addressValidatedAt = new Date();
    }

    const invoiceRequest = await proposalInvoiceIntake({ ...intake, validatedAddress, addressValidatedAt }, 'create');
    if (!invoiceRequest) throw new Error('Invoice intake unavailable');

    revalidatePath('/admin/memberships');
    revalidatePath('/dashboard/proposals');

    return received(invoiceRequest);
  } catch (error) {
    if (error instanceof ProposalReviewError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[BusinessMembershipInvoiceRequest] Failed to create invoice request:', error);
    return NextResponse.json(
      { error: 'Unable to submit your business invoice request right now. Please try again.' },
      { status: 500 },
    );
  }
}
