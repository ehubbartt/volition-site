import { error } from '@sveltejs/kit';
import { isAdmin } from '$lib/server/auth';
import { memberEndpoint } from '$lib/server/apiEndpoint';
import { buildWrappedData, canSeeWrapped } from '$lib/server/wrapped';
import type { RequestHandler } from './$types';

// The signed-in member's Wrapped + the clan's, read from the pregenerated snapshot
// rows (see docs/WRAPPED.md). `?year=` defaults to the newest generated year;
// `?member=<discord id>` is honoured for admins only (checked in the builder).
// Limited to the testers in canSeeWrapped until it opens to everyone.
export const GET: RequestHandler = memberEndpoint((user, event) => {
	// Admins may always open ANOTHER member's Wrapped (the button on /u/[rsn]) to check
	// what members will see; their own follows the same tester gate as everyone's.
	const member = event.url.searchParams.get('member');
	const previewing = !!member && member !== user.discord_id && isAdmin(user);
	if (!canSeeWrapped(user) && !previewing) throw error(403, 'Wrapped is not open yet');
	const year = Number(event.url.searchParams.get('year'));
	return buildWrappedData(user, {
		year: Number.isInteger(year) ? year : null,
		memberId: member
	});
});
