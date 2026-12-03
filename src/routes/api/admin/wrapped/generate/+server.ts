import { error } from '@sveltejs/kit';
import { superAdminEndpoint } from '$lib/server/apiEndpoint';
import { generateWrapped } from '$lib/server/wrappedGenerate';
import type { RequestHandler } from './$types';

// Rebuild a year's Volition Wrapped snapshots (docs/WRAPPED.md). Super admins only; POST
// because it rewrites the whole year. ?year=2026 (default: the current year);
// ?skipDb=1 redoes only the WiseOldMan step.
export const POST: RequestHandler = superAdminEndpoint(async (_user, { url }) => {
	const now = new Date().getUTCFullYear();
	const year = Number(url.searchParams.get('year') ?? now);
	if (!Number.isInteger(year) || year < 2025 || year > now) throw error(400, 'Pick a year from 2025 on.');
	return generateWrapped(year, { skipDb: url.searchParams.get('skipDb') === '1' });
});
