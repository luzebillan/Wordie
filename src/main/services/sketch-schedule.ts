import type { DomainError } from '../../shared/contracts/errors';
import type { Evidence } from './revision-corpus';
import { sketchError } from './revision-corpus';

type SketchError = ReturnType<typeof sketchError>;

export function temporarySketchFailure(error: DomainError): boolean {
  if (error.code !== 'EXTERNAL_API_ERROR' || error.service !== 'sketch_engine') return false;
  const status = error.statusCode;
  return (
    error.timedOut === true ||
    (error.sketchReason === 'sketch_unavailable' &&
      (status === undefined || status === 408 || status >= 500))
  );
}

export class SketchSchedule {
  private blockedUntil = 0;
  private failures = 0;
  private probing = false;
  private probeUsed = false;
  active = 0;
  paused: SketchError | undefined;

  get automaticProbe() {
    return this.paused !== undefined && temporarySketchFailure(this.paused) && !this.probeUsed;
  }

  get cooldown() {
    return Math.max(0, this.blockedUntil - Date.now());
  }

  wait(foreground: boolean) {
    if (this.active && (this.probing || !foreground || this.active >= 2)) return Infinity;
    return this.cooldown;
  }

  resume() {
    this.paused = undefined;
    this.probing = true;
    this.probeUsed = true;
  }

  complete(evidence: Evidence): boolean {
    // An older lookup completing after the breaker opened cannot reopen the queue.
    if (this.paused) return false;
    const { fallback, statusCode, retryAfterMs } = evidence;
    if (!fallback || fallback === 'sketch_no_match') {
      const recovered = this.probing;
      this.failures = 0;
      this.probing = false;
      this.probeUsed = false;
      return recovered;
    }
    this.failed(sketchError(fallback, statusCode, retryAfterMs));
    return false;
  }
  private failed(error: SketchError) {
    const { statusCode, retryAfterMs } = error;
    const temporary = temporarySketchFailure(error);
    const limited = statusCode === 429;
    if (temporary) this.failures++;
    const delay = temporary ? 2000 * 2 ** Math.min(3, this.failures - 1) : 0;
    this.blockedUntil = Math.max(
      this.blockedUntil,
      Date.now() + Math.max(delay, retryAfterMs ?? (limited ? 60000 : 0)),
    );
    const denied = statusCode === 401 || statusCode === 402 || statusCode === 403;
    if (denied || limited || this.probing || this.failures >= 3) this.paused = error;
  }
}
