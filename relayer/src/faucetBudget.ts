/**
 * Global daily cap on faucet onboardings, all clients together. The per-IP limit slows a
 * single visitor down; this bounds the relayer's worst-case gas spend per day even against
 * many IPs. The window is the UTC calendar day. The count lives in memory like the rest of
 * the relayer's state: a restart resets it, which costs at most one extra day's budget.
 */
export class FaucetBudget {
  private readonly perDay: number;
  private day = "";
  private used = 0;

  constructor(perDay: number) {
    this.perDay = perDay;
  }

  /** Reserves one onboarding for today; false once today's cap is reached. */
  tryConsume(now: Date = new Date()): boolean {
    this.roll(now);
    if (this.used >= this.perDay) return false;
    this.used += 1;
    return true;
  }

  /** Gives back a reservation whose transaction was never submitted (no gas spent). */
  release(now: Date = new Date()): void {
    this.roll(now);
    if (this.used > 0) this.used -= 1;
  }

  /** Onboardings still available today. */
  remaining(now: Date = new Date()): number {
    this.roll(now);
    return this.perDay - this.used;
  }

  private roll(now: Date): void {
    const day = now.toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.used = 0;
    }
  }
}
