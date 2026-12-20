import { z } from 'zod';
import { DEFAULT_PROFIT_CONFIG, type ProfitConfig } from './otw-profit-engine';

const amount = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
const assumptions = z.object({
  vehicleCentsPerMile: amount.optional(),
  laborCentsPerHour: amount.optional(),
  adminCents: amount.int().optional(),
  processingRate: z.number().finite().nonnegative().lt(1).optional(),
  processingFixedCents: amount.int().optional(),
  targetMargin: z.number().finite().nonnegative().lt(1).optional(),
  minimumCents: amount.int().optional(),
}).strict();

/** Server-controlled planning assumptions. Each estimate retains the resolved snapshot. */
export function getProfitConfig(env: { OTW_PROFIT_CONFIG_JSON?: string } = {
  OTW_PROFIT_CONFIG_JSON: process.env.OTW_PROFIT_CONFIG_JSON,
}): ProfitConfig {
  const raw = env.OTW_PROFIT_CONFIG_JSON;
  if (raw === undefined || raw.trim() === '') return { ...DEFAULT_PROFIT_CONFIG };
  try {
    const config = { ...DEFAULT_PROFIT_CONFIG, ...assumptions.parse(JSON.parse(raw)) };
    if (config.processingRate + config.targetMargin >= 1) throw new Error();
    return config;
  } catch {
    throw new Error('Invalid OTW profit configuration');
  }
}
