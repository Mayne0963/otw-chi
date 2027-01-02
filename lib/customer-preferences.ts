import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).default('');
export const preferencesSchema = z.object({
  contactBy: z.enum(['ANY', 'TEXT', 'CALL', 'EMAIL']).default('ANY'),
  preferredRepresentative: text(120),
  stores: text(1000),
  substitutions: z.enum(['ASK', 'SIMILAR', 'NONE']).default('ASK'),
  deliveryInstructions: text(1000),
  recurringRequests: text(1000),
  specialInstructions: text(1000),
  householdContacts: text(1000),
}).strict();
export type CustomerPreferences = z.infer<typeof preferencesSchema>;

export const readPreferences = (value: unknown): CustomerPreferences => {
  const parsed = preferencesSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : preferencesSchema.parse({});
};
export const hasHouseholdProfiles = (planName?: string | null) => planName === 'OTW ELITE' || planName === 'OTW BLACK';
