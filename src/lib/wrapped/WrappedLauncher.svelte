<script lang="ts">
	// The home-page door into Volition Wrapped. Nothing is fetched until it's pressed:
	// the press plays an OSRS-style loading bar while the snapshot and its images load,
	// then hands over to the modal. `/?wrapped` opens it straight away (a link from
	// Discord), and admins can add `&member=<discord id>` to check someone else's.
	import { page } from '$app/state';
	import type { WrappedData } from '$lib/server/wrapped';
	import WrappedExperience from './WrappedExperience.svelte';
	import { preloadList } from './slides';

	let {
		year,
		stamp,
		viewer,
		member = null
	}: {
		year: number;
		/** When the year was last generated — the browser copy is good until this changes. */
		stamp: string;
		/** The signed-in member's Discord id, so one browser never shows another's copy. */
		viewer: string;
		/** Admin preview: open THIS member's Wrapped instead of the viewer's (see /u/[rsn]). */
		member?: { discordId: string; name: string } | null;
	} = $props();

	// Whose Wrapped to load: the profile being previewed, else ?member= on the URL, else
	// the viewer's own (null).
	const target = $derived(member?.discordId ?? page.url.searchParams.get('member'));

	type Phase = 'idle' | 'loading' | 'error' | 'open';
	let phase = $state<Phase>('idle');
	let progress = $state(0);
	let message = $state('');
	let payload = $state<WrappedData | null>(null);
	let run = 0;

	const MESSAGES = [
		'Asking the Wise Old Man',
		'Counting your cowhides',
		'Tallying boss kills',
		'Shuffling the deck',
		'Rewinding the voice channels',
		'Weighing the loot',
		'Checking the Duel Arena records',
		'Wrapping it up'
	];
	const MIN_MS = 2600;

	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	// Decode the images the first slides need, so nothing pops in mid-animation.
	// Capped — a slow image must never hold the show.
	function preload(urls: string[]): Promise<unknown> {
		const all = urls.map(
			(src) =>
				new Promise<void>((resolve) => {
					const img = new Image();
					img.onload = img.onerror = () => resolve();
					img.src = src;
				})
		);
		return Promise.race([Promise.all(all), sleep(2500)]);
	}

	// The snapshot only changes when the year is regenerated, so the browser keeps the
	// last payload (per member, per year) and reuses it until `stamp` moves on — reopening
	// Wrapped costs no request. Storage can be unavailable; then it just fetches.
	function cacheKey(member: string | null): string {
		return `volition:wrapped:${viewer}:${year}:${member ?? ''}`;
	}
	function readCache(member: string | null): WrappedData | null {
		try {
			const raw = localStorage.getItem(cacheKey(member));
			if (!raw) return null;
			const hit = JSON.parse(raw) as { data: WrappedData };
			// The payload carries the stamp of the rows it was built from; it is only good
			// while that is still the newest one.
			return hit.data?.stamp === stamp && hit.data?.year === year ? hit.data : null;
		} catch {
			return null;
		}
	}
	function writeCache(member: string | null, data: WrappedData) {
		try {
			localStorage.setItem(cacheKey(member), JSON.stringify({ data }));
		} catch {
			// Private mode / quota — nothing to do, the next open fetches again.
		}
	}

	async function load(): Promise<WrappedData> {
		const member = target;
		let data = readCache(member);
		if (!data) {
			const q = new URLSearchParams({ year: String(year) });
			if (member) q.set('member', member);
			const res = await fetch(`/api/wrapped?${q}`);
			if (!res.ok) throw new Error(String(res.status));
			data = (await res.json()) as WrappedData;
			if (data.year === year) writeCache(member, data);
		}
		await preload(preloadList(data));
		return data;
	}

	async function start() {
		if (phase === 'loading' || phase === 'open') return;
		// Already in this browser (opened before, not regenerated since): no request and
		// no loading screen — straight into the modal.
		const kept = readCache(target);
		if (kept) {
			run++;
			void preload(preloadList(kept));
			payload = kept;
			phase = 'open';
			return;
		}
		const mine = ++run;
		phase = 'loading';
		progress = 0;
		message = MESSAGES[0];
		const began = Date.now();
		let done = false;

		// The bar creeps toward 90% while the work runs, then is released to 100%.
		const tick = setInterval(() => {
			const cap = done ? 100 : 90;
			progress = Math.min(cap, progress + Math.max(0.6, (cap - progress) * 0.07));
			const step = Math.min(MESSAGES.length - 1, Math.floor((progress / 100) * MESSAGES.length));
			message = MESSAGES[step];
		}, 60);

		try {
			const [data] = await Promise.all([load(), sleep(MIN_MS)]);
			if (mine !== run) return;
			done = true;
			while (progress < 100 && Date.now() - began < MIN_MS + 2000) await sleep(60);
			await sleep(250);
			if (mine !== run) return;
			payload = data;
			phase = 'open';
		} catch {
			if (mine === run) phase = 'error';
		} finally {
			clearInterval(tick);
		}
	}

	function close() {
		run++;
		phase = 'idle';
		payload = null;
	}

	// Deep link: /?wrapped opens it on arrival. Once per mount.
	let autoOpened = false;
	$effect(() => {
		if (autoOpened || !page.url.searchParams.has('wrapped')) return;
		autoOpened = true;
		start();
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && (phase === 'loading' || phase === 'error')) close();
	}}
/>

<button class="wr-launch" onclick={start} aria-haspopup="dialog">
	<span class="shine" aria-hidden="true"></span>
	<img src="/logo.png" alt="" />
	<span class="text">
		<span class="label">Volition Wrapped {year}</span>
		<span class="sub">
			{#if member}See {member.name}'s year as they will see it (admin preview).{:else}Your year in the clan is ready. Unwrap it.{/if}
		</span>
	</span>
	<span class="go" aria-hidden="true">▶</span>
</button>

{#if phase === 'loading' || phase === 'error'}
	<div class="wr-loading" role="dialog" aria-modal="true" aria-label="Loading Volition Wrapped">
		<img class="spin" src="/logo.png" alt="" />
		<div class="box">
			{#if phase === 'error'}
				<p class="msg" role="alert">Couldn’t load your Wrapped.</p>
				<div class="actions">
					<button onclick={start}>Try again</button>
					<button onclick={close}>Close</button>
				</div>
			{:else}
				<p class="msg" aria-live="polite">{message} - {Math.floor(progress)}%</p>
				<div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.floor(progress)}>
					<div class="fill" style="width:{progress}%"></div>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#if phase === 'open' && payload}
	<WrappedExperience data={payload} onclose={close} />
{/if}

<style>
	.wr-launch {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.9rem;
		width: 100%;
		margin: 0 0 1rem;
		padding: 0.8rem 1rem;
		overflow: hidden;
		text-align: left;
		color: var(--text);
		background-color: var(--surface-alt);
		background-image:
			linear-gradient(100deg, rgba(255, 198, 58, 0.22), rgba(176, 107, 255, 0.2) 55%, rgba(63, 200, 214, 0.18)),
			url('/osrs/tile-dark.png');
		border: 4px solid transparent;
		border-image: url('/osrs/border-tiny.png') 4 / 4px round;
		cursor: pointer;
		animation: wr-breathe 3s ease-in-out infinite;
	}
	.wr-launch:hover {
		filter: brightness(1.15);
	}
	.wr-launch img {
		position: relative;
		flex: none;
		width: 52px;
		height: 52px;
		object-fit: contain;
		animation: wr-bob 2.4s ease-in-out infinite;
	}
	.text {
		position: relative;
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.label {
		font-family: var(--font-heading);
		font-size: 1.45rem;
		line-height: 1.15;
		color: var(--yellow);
		text-shadow: var(--ts-strong);
	}
	.sub {
		color: rgba(255, 255, 255, 0.8);
	}
	.go {
		position: relative;
		flex: none;
		display: grid;
		place-items: center;
		width: 42px;
		height: 42px;
		padding-left: 3px;
		color: #000;
		text-shadow: none;
		background: var(--accent);
		border-radius: 50%;
		box-shadow: 0 0 16px var(--accent);
	}
	.shine {
		position: absolute;
		inset: 0;
		/* One band, half the banner wide, that never repeats: it starts fully off the left
		   edge and ends fully off the right, so the loop point is invisible. */
		background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, 0.22) 50%, transparent 75%) no-repeat;
		background-size: 50% 100%;
		animation: wr-launch-shine 3.2s linear infinite;
		pointer-events: none;
	}

	/* ── the loading screen ── */
	.wr-loading {
		position: fixed;
		inset: 0;
		z-index: 1000;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 1.6rem;
		padding: 1rem;
		background: rgba(0, 0, 0, 0.9);
		animation: wr-load-in 0.25s both;
	}
	.spin {
		width: 120px;
		height: 120px;
		object-fit: contain;
		filter: drop-shadow(0 0 24px var(--accent));
		animation: wr-pulse 1.2s ease-in-out infinite;
	}
	/* The OSRS client's loading box: black, red frame, red bar, white text. */
	.box {
		width: min(100%, 340px);
		padding: 0.7rem;
		background: #000;
		border: 1px solid #8c1111;
		text-align: center;
	}
	.msg {
		margin: 0 0 0.5rem;
		font-family: var(--font-heading);
		color: #fff;
	}
	.track {
		height: 26px;
		padding: 2px;
		border: 1px solid #8c1111;
	}
	.fill {
		height: 100%;
		background: #8c1111;
		transition: width 0.1s linear;
	}
	.actions {
		display: flex;
		justify-content: center;
		gap: 0.5rem;
	}
	.actions button {
		cursor: pointer;
	}

	@keyframes wr-breathe {
		50% { box-shadow: 0 0 26px rgba(255, 198, 58, 0.35); }
	}
	@keyframes wr-bob {
		50% { transform: translateY(-3px) rotate(-4deg); }
	}
	@keyframes wr-launch-shine {
		from { background-position: -100% 0; }
		to { background-position: 200% 0; }
	}
	@keyframes wr-load-in {
		from { opacity: 0; }
	}
	@keyframes wr-pulse {
		50% { transform: scale(1.08) rotate(4deg); }
	}

	@media (max-width: 480px) {
		.label { font-size: 1.2rem; }
		.sub { font-size: 0.9rem; }
	}
	@media (prefers-reduced-motion: reduce) {
		.wr-launch, .wr-launch img, .shine, .spin { animation: none; }
	}
</style>
