import { DEFAULT_OTW_CONFIG, type OtwConfig } from '@/lib/otw-config';

/** Invented costs for tests. They are not OTW's real figures. */
export const config: OtwConfig = {
  ...structuredClone(DEFAULT_OTW_CONFIG),
  costs: { ...DEFAULT_OTW_CONFIG.costs, vehicleCentsPerMile: 40, laborCentsPerHour: 2000, averageMph: 30, repositionRate: 0.25, minimumMargin: 0.1, targetMargin: 0.2, rescueTargetMargin: 0.3, minimumContributionCents: 300 },
};
