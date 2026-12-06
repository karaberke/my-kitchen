export function redirect(location: string): Response {
	return new Response(null, { status: 301, headers: { location } });
}

export function queue(...responses: Response[]) {
	const asked: string[] = [];
	const impl = async (url: string) => {
		asked.push(url);
		const next = responses.shift();
		if (!next) throw new Error(`no queued response for ${url}`);
		return next;
	};
	return { impl, asked };
}
