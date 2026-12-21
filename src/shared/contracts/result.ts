import type { DomainError, SketchFallback } from './errors';
export type { SketchFallback } from './errors';
export type DegradedReason =
  | SketchFallback
  | 'semantic_matches_unavailable'
  | 'refinement_unavailable'
  | 'intent_extraction_empty'
  | 'embedder_unavailable';
export type OkResult<T> = Readonly<{ ok: true; value: T; degraded?: readonly DegradedReason[] }>;
export type ErrResult<E = DomainError> = Readonly<{ ok: false; error: E }>;
export type Result<T, E = DomainError> = OkResult<T> | ErrResult<E>;

export const ok = <T>(value: T, degraded?: readonly DegradedReason[]): OkResult<T> =>
  degraded !== undefined && degraded.length > 0
    ? { ok: true, value, degraded }
    : { ok: true, value };
export const err = <E = DomainError>(error: E): ErrResult<E> => ({ ok: false, error });
