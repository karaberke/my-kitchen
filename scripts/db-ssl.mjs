/**
 * postgres.js disables certificate verification for the string 'require'.
 * Use an options object so only an explicit 'no-verify' disables it.
 * @param {string | undefined} value DATABASE_SSL
 */
export function sslOptions(value) {
	const mode = value?.trim().toLowerCase();
	if (!mode) return undefined;
	return { rejectUnauthorized: mode !== 'no-verify' };
}
