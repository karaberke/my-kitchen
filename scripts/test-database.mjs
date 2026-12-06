export const TEST_DATABASE_NAME = 'recipe_test';

/** @param {string | undefined} value */
export function assertTestDatabaseUrl(value = '') {
	const url = URL.parse(value);
	if (
		!url ||
		!['postgres:', 'postgresql:'].includes(url.protocol) ||
		!url.hostname ||
		url.pathname !== `/${TEST_DATABASE_NAME}` ||
		[...url.searchParams.keys()].some((key) =>
			['database', 'db', 'dbname'].includes(key.toLowerCase())
		)
	) {
		throw new Error('Test commands require DATABASE_URL to select recipe_test.');
	}
	return value;
}

/** @param {unknown} name */
export function assertTestDatabaseName(name) {
	if (name !== TEST_DATABASE_NAME) {
		throw new Error('Test commands require the connected database to be recipe_test.');
	}
}
