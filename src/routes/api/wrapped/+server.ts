import { memberEndpoint } from '$lib/server/apiEndpoint';
import { buildWrappedData } from '$lib/server/wrapped';
import type { RequestHandler } from './$types';

// The signed-in member's Wrapped + the clan's, read from the pregenerated snapshot
// rows (see docs/WRAPPED.md). `?year=` defaults to the newest generated year;
// `?member=<discord id>` is honoured for admins only (checked in the builder).
export const GET: RequestHandler = memberEndpoint((user, event) => {
	const year = Number(event.url.searchParams.get('year'));
	return buildWrappedData(user, {
		year: Number.isInteger(year) ? year : null,
		memberId: event.url.searchParams.get('member')
	});
});
