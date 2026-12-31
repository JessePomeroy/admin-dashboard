const QUICK_CHECKS_MS = 120_000;
const QUICK_CHECK_INTERVAL_MS = 5_000;
const SLOW_CHECK_INTERVAL_MS = 15_000;

/** How long the editor keeps asking by itself whether an uploaded file is verified. */
export const VERIFICATION_WINDOW_MS = 305_000;

/** Ask often while most files finish, then less often. The server may ask for a longer wait. */
export function verificationDelayMs(waitedMs: number, retryAfterMs: number) {
	const interval = waitedMs < QUICK_CHECKS_MS ? QUICK_CHECK_INTERVAL_MS : SLOW_CHECK_INTERVAL_MS;
	return Math.max(interval, retryAfterMs);
}
