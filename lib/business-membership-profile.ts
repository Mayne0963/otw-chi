import { z } from 'zod';
import { countPhoneDigits, formatPhoneNumber } from '@/lib/phone';
import type { GeocodedAddress } from '@/lib/geocoding';

export const BUSINESS_COUNTRY_VALUES = [
  'US',
  'CA',
  'MX',
  'GB',
  'IE',
  'AU',
  'NZ',
  'DE',
  'FR',
  'ES',
  'IT',
  'NL',
  'BE',
  'SE',
  'NO',
  'DK',
  'FI',
  'CH',
  'AT',
  'PL',
  'IN',
  'JP',
  'SG',
  'AE',
  'OTHER',
] as const;

export type BusinessCountryValue = (typeof BUSINESS_COUNTRY_VALUES)[number];

export const BUSINESS_COUNTRY_LABELS: Record<BusinessCountryValue, string> = {
  US: 'United States',
  CA: 'Canada',
  MX: 'Mexico',
  GB: 'United Kingdom',
  IE: 'Ireland',
  AU: 'Australia',
  NZ: 'New Zealand',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  IT: 'Italy',
  NL: 'Netherlands',
  BE: 'Belgium',
  SE: 'Sweden',
  NO: 'Norway',
  DK: 'Denmark',
  FI: 'Finland',
  CH: 'Switzerland',
  AT: 'Austria',
  PL: 'Poland',
  IN: 'India',
  JP: 'Japan',
  SG: 'Singapore',
  AE: 'United Arab Emirates',
  OTHER: 'Other',
};

export const BUSINESS_COUNTRY_OPTIONS = BUSINESS_COUNTRY_VALUES.map((value) => ({
  value,
  label: BUSINESS_COUNTRY_LABELS[value],
}));

export const BUSINESS_INDUSTRY_VALUES = [
  'PROFESSIONAL_SERVICES',
  'REAL_ESTATE',
  'HEALTHCARE',
  'LEGAL',
  'CONSTRUCTION',
  'HOSPITALITY',
  'RETAIL',
  'MANUFACTURING',
  'LOGISTICS',
  'AUTOMOTIVE',
  'EDUCATION',
  'NONPROFIT',
  'GOVERNMENT',
  'FINANCIAL_SERVICES',
  'TECHNOLOGY',
  'PROPERTY_MANAGEMENT',
  'RELIGIOUS_ORGANIZATION',
  'OTHER',
] as const;

export type BusinessIndustryValue = (typeof BUSINESS_INDUSTRY_VALUES)[number];

export const BUSINESS_INDUSTRY_LABELS: Record<BusinessIndustryValue, string> = {
  PROFESSIONAL_SERVICES: 'Professional Services',
  REAL_ESTATE: 'Real Estate',
  HEALTHCARE: 'Healthcare',
  LEGAL: 'Legal',
  CONSTRUCTION: 'Construction',
  HOSPITALITY: 'Hospitality',
  RETAIL: 'Retail',
  MANUFACTURING: 'Manufacturing',
  LOGISTICS: 'Logistics',
  AUTOMOTIVE: 'Automotive',
  EDUCATION: 'Education',
  NONPROFIT: 'Nonprofit',
  GOVERNMENT: 'Government',
  FINANCIAL_SERVICES: 'Financial Services',
  TECHNOLOGY: 'Technology',
  PROPERTY_MANAGEMENT: 'Property Management',
  RELIGIOUS_ORGANIZATION: 'Religious Organization',
  OTHER: 'Other',
};

export const BUSINESS_INDUSTRY_OPTIONS = BUSINESS_INDUSTRY_VALUES.map((value) => ({
  value,
  label: BUSINESS_INDUSTRY_LABELS[value],
}));

const businessCountryValueSet = new Set<string>(BUSINESS_COUNTRY_VALUES);
const businessIndustryValueSet = new Set<string>(BUSINESS_INDUSTRY_VALUES);
const MAX_EMPLOYEE_COUNT = 1_000_000;
const MAX_WEBSITE_LENGTH = 200;
const MAX_TAX_ID_LENGTH = 64;

function normalizeOptionalText(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeWebsiteUrl(value: string | null | undefined): string | null {
  const trimmed = normalizeOptionalText(value);
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const businessMembershipProfileFormSchema = z.object({
  businessLegalName: z
    .string()
    .trim()
    .min(2, 'Enter the full legal business name.')
    .max(160, 'Business legal name is too long.'),
  employeeCount: z
    .string()
    .trim()
    .min(1, 'Enter the number of employees.')
    .refine((value) => /^\d+$/.test(value), 'Employee count must be a whole number.')
    .transform((value) => Number(value))
    .refine((value) => value >= 1, 'Employee count must be at least 1.')
    .refine((value) => value <= MAX_EMPLOYEE_COUNT, 'Employee count is too large.'),
  primaryBusinessStreetAddress: z
    .string()
    .trim()
    .min(3, 'Enter the primary business street address.')
    .max(160, 'Street address is too long.'),
  primaryBusinessCity: z.string().trim().min(2, 'Enter the city.').max(100, 'City is too long.'),
  primaryBusinessStateProvince: z
    .string()
    .trim()
    .min(2, 'Enter the state or province.')
    .max(100, 'State or province is too long.'),
  primaryBusinessPostalCode: z
    .string()
    .trim()
    .min(3, 'Enter the postal code.')
    .max(20, 'Postal code is too long.'),
  primaryBusinessCountry: z
    .string()
    .trim()
    .min(1, 'Select a country.')
    .refine((value) => businessCountryValueSet.has(value), 'Select a valid country.')
    .transform((value) => value as BusinessCountryValue),
  industryType: z
    .string()
    .trim()
    .min(1, 'Select an industry type.')
    .refine((value) => businessIndustryValueSet.has(value), 'Select a valid industry type.')
    .transform((value) => value as BusinessIndustryValue),
  primaryContactFullName: z
    .string()
    .trim()
    .min(2, 'Enter the full name for the primary membership contact.')
    .max(120, 'Contact name is too long.'),
  primaryContactEmail: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .max(160, 'Email address is too long.'),
  primaryContactPhone: z
    .string()
    .trim()
    .min(7, 'Enter a valid phone number.')
    .max(32, 'Phone number is too long.')
    .transform((value) => formatPhoneNumber(value))
    .refine((value) => countPhoneDigits(value) >= 10, 'Phone number must include at least 10 digits.'),
  businessWebsiteUrl: z
    .string()
    .trim()
    .max(MAX_WEBSITE_LENGTH, 'Website URL is too long.')
    .optional()
    .or(z.literal(''))
    .transform((value) => normalizeWebsiteUrl(value))
    .refine((value) => value === null || URL.canParse(value), 'Enter a valid website URL.'),
  taxIdVatNumber: z
    .string()
    .trim()
    .max(MAX_TAX_ID_LENGTH, 'Tax ID / VAT number is too long.')
    .optional()
    .or(z.literal(''))
    .transform((value) => normalizeOptionalText(value)),
});

export type BusinessMembershipProfileFormInput = z.input<typeof businessMembershipProfileFormSchema>;
export type BusinessMembershipProfileFormValues = z.output<typeof businessMembershipProfileFormSchema>;

export const selectedBusinessAddressSchema = z.object({
  formattedAddress: z.string().trim().min(5).max(500),
  placeName: z.string().trim().max(160).optional(),
  streetAddress: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  zipCode: z.string().trim().min(1).max(20),
  latitude: z.number().finite(),
  longitude: z.number().finite(),
  serviceAreaName: z.string().trim().max(120),
  distanceFromServiceArea: z.number().finite(),
  distanceFromFortWayne: z.number().finite(),
  isWithinServiceArea: z.boolean(),
});

export type SelectedBusinessAddress = z.output<typeof selectedBusinessAddressSchema>;

export const businessMembershipInvoiceRequestSchema = businessMembershipProfileFormSchema.extend({
  sourceLeadId: z.string().trim().min(1).max(100).nullable().optional(),
  planName: z
    .string()
    .trim()
    .min(2, 'Select a business membership plan.')
    .max(120, 'Plan name is too long.'),
  planId: z
    .string()
    .trim()
    .optional()
    .or(z.literal(''))
    .transform((value) => normalizeOptionalText(value)),
});

export type BusinessMembershipInvoiceRequestInput = z.input<typeof businessMembershipInvoiceRequestSchema>;
export type BusinessMembershipInvoiceRequestValues = z.output<typeof businessMembershipInvoiceRequestSchema>;

export function getBusinessMembershipProfileFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors = error.flatten().fieldErrors as Record<string, string[] | undefined>;
  return Object.fromEntries(
    Object.entries(fieldErrors)
      .map(([key, messages]) => [key, messages?.[0] ?? 'Invalid value.'])
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0),
  );
}

export function formatBusinessIndustryLabel(value: string | null | undefined): string {
  if (!value) return 'Unspecified';
  return BUSINESS_INDUSTRY_LABELS[value as BusinessIndustryValue] ?? value.replaceAll('_', ' ');
}

export function formatBusinessCountryLabel(value: string | null | undefined): string {
  if (!value) return 'Unspecified';
  return BUSINESS_COUNTRY_LABELS[value as BusinessCountryValue] ?? value;
}

export function buildBusinessAddressSummary(values: {
  primaryBusinessStreetAddress: string | null | undefined;
  primaryBusinessCity: string | null | undefined;
  primaryBusinessStateProvince: string | null | undefined;
  primaryBusinessPostalCode: string | null | undefined;
  primaryBusinessCountry: string | null | undefined;
}): string {
  return [
    values.primaryBusinessStreetAddress,
    `${values.primaryBusinessCity}, ${values.primaryBusinessStateProvince} ${values.primaryBusinessPostalCode}`.trim(),
    formatBusinessCountryLabel(values.primaryBusinessCountry),
  ]
    .filter(Boolean)
    .join(', ');
}

function normalizeComparableAddressValue(value: string | null | undefined) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function deriveStreetAddressFromFormattedAddress(address: GeocodedAddress) {
  const formattedParts = address.formattedAddress
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (formattedParts.length === 0) {
    return address.streetAddress?.trim() || address.formattedAddress;
  }

  const firstPart = formattedParts[0] ?? '';
  const secondPart = formattedParts[1] ?? '';
  const placeName = address.placeName?.trim();

  if (placeName && normalizeComparableAddressValue(firstPart) === normalizeComparableAddressValue(placeName)) {
    return secondPart || firstPart;
  }

  return firstPart;
}

export function getBusinessAddressFieldsFromGeocodedAddress(address: GeocodedAddress) {
  const rawStreetAddress = address.streetAddress?.trim() || '';
  const fallbackStreetAddress = deriveStreetAddressFromFormattedAddress(address);
  const shouldUseFallbackStreetAddress =
    rawStreetAddress.length < 5 || !/[a-z]/i.test(rawStreetAddress);

  return {
    primaryBusinessStreetAddress: shouldUseFallbackStreetAddress
      ? fallbackStreetAddress
      : rawStreetAddress,
    primaryBusinessCity: address.city?.trim() || '',
    primaryBusinessStateProvince: address.state?.trim() || '',
    primaryBusinessPostalCode: address.zipCode?.trim() || '',
    primaryBusinessCountry: 'US' as const,
  };
}

export function selectedBusinessAddressMatchesForm(
  values: {
    primaryBusinessStreetAddress: string | null | undefined;
    primaryBusinessCity: string | null | undefined;
    primaryBusinessStateProvince: string | null | undefined;
    primaryBusinessPostalCode: string | null | undefined;
    primaryBusinessCountry: string | null | undefined;
  },
  selectedAddress: SelectedBusinessAddress | null | undefined,
) {
  if (!selectedAddress || !selectedAddress.isWithinServiceArea) {
    return false;
  }

  if (values.primaryBusinessCountry !== 'US') {
    return false;
  }

  const streetMatches =
    normalizeComparableAddressValue(values.primaryBusinessStreetAddress) ===
    normalizeComparableAddressValue(selectedAddress.streetAddress);
  const cityMatches =
    normalizeComparableAddressValue(values.primaryBusinessCity) ===
    normalizeComparableAddressValue(selectedAddress.city);
  const stateMatches =
    normalizeComparableAddressValue(values.primaryBusinessStateProvince) ===
    normalizeComparableAddressValue(selectedAddress.state);
  const postalMatches =
    normalizeComparableAddressValue(values.primaryBusinessPostalCode) ===
    normalizeComparableAddressValue(selectedAddress.zipCode);

  return streetMatches && cityMatches && stateMatches && postalMatches;
}

export function shouldValidateBusinessAddress(country: BusinessCountryValue): boolean {
  return country === 'US';
}
