import { z } from 'zod';
export const rewriteLimitsSchema = z
  .object({
    rewriteMaxCandidates: z.number().int().min(20).max(200),
    rewriteMinSimilarity: z.number().int().min(0).max(100).nullable(),
  })
  .strict();
