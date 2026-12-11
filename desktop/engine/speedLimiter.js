/**
 * Token-bucket rate limiter supporting dynamic limit updates and AbortSignal cancellation.
 * limitBytesPerSec = 0 means unlimited.
 */
class SpeedLimiter {
  constructor(limitBytesPerSec = 0) {
    this.limit = Math.max(0, Number(limitBytesPerSec) || 0);
    this.tokens = this.limit;
    this.lastRefill = Date.now();
  }

  setLimit(bytesPerSec) {
    this.limit = Math.max(0, Number(bytesPerSec) || 0);
    this.tokens = this.limit;
    this.lastRefill = Date.now();
  }

  _refill() {
    if (this.limit <= 0) return;
    const now = Date.now();
    const elapsedSec = (now - this.lastRefill) / 1000;
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.limit, this.tokens + elapsedSec * this.limit);
      this.lastRefill = now;
    }
  }

  async consume(byteCount, signal) {
    if (this.limit <= 0 || byteCount <= 0) return;

    let remaining = byteCount;
    while (remaining > 0) {
      if (signal && signal.aborted) {
        throw new Error('Aborted');
      }
      this._refill();
      if (this.tokens >= 1) {
        const take = Math.min(remaining, this.tokens);
        this.tokens -= take;
        remaining -= take;
        if (remaining <= 0) return;
      }
      const needed = Math.min(remaining, this.limit);
      const waitMs = Math.max(15, Math.min(250, Math.ceil((needed / this.limit) * 1000)));
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        const onAbort = () => {
          clearTimeout(t);
          reject(new Error('Aborted'));
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }
  }
}

module.exports = SpeedLimiter;
