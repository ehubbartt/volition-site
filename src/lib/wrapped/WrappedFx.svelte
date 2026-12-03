<script lang="ts">
	// The decorative layer behind a Wrapped slide: hitsplats for bossing, XP drops for
	// XP, falling discs for events… Pure CSS animation over a fixed, seeded set of
	// particles (no per-frame JS). Hidden entirely under prefers-reduced-motion.
	import type { FxKind } from './slides';

	let { kind, seed = 1 }: { kind: FxKind; seed?: number } = $props();

	type P = { x: number; y: number; delay: number; dur: number; size: number; rot: number; text: string; hue: number };

	// Small seeded PRNG so a slide's particles are stable across re-renders.
	function rng(s: number) {
		let a = (s * 2654435761) >>> 0;
		return () => {
			a = (a + 0x6d2b79f5) >>> 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	const COUNT: Record<FxKind, number> = {
		confetti: 26,
		hitsplats: 9,
		xpdrops: 8,
		discs: 12,
		cards: 9,
		eq: 22,
		coins: 16,
		swords: 8,
		crates: 7,
		stars: 16
	};

	const particles = $derived.by(() => {
		const r = rng(seed + kind.length * 31);
		const out: P[] = [];
		for (let i = 0; i < COUNT[kind]; i++) {
			const text =
				kind === 'hitsplats'
					? String(1 + Math.floor(r() * 73))
					: kind === 'xpdrops'
						? `+${(200 + Math.floor(r() * 9000)).toLocaleString('en-US')}`
						: '';
			// Hitsplats keep to the edges so they never land on the numbers.
			const edge = r() < 0.5 ? r() * 12 : 80 + r() * 10;
			out.push({
				x: kind === 'hitsplats' ? edge : r() * 100,
				y: r() * 100,
				delay: r() * 4,
				dur: 3 + r() * 4,
				size: 0.6 + r() * 0.8,
				rot: r() * 360,
				hue: Math.floor(r() * 5),
				text
			});
		}
		return out;
	});
</script>

<div class="fx fx-{kind}" aria-hidden="true">
	{#each particles as p, i (i)}
		<span
			class="p h{p.hue}"
			style="--x:{p.x}%; --y:{p.y}%; --d:{p.delay}s; --t:{p.dur}s; --s:{p.size}; --r:{p.rot}deg; --n:{i}"
		>{p.text}</span>
	{/each}
</div>

<style>
	.fx {
		position: absolute;
		inset: 0;
		overflow: hidden;
		pointer-events: none;
		z-index: 0;
	}
	.p {
		position: absolute;
		left: var(--x);
		display: block;
		opacity: 0;
		animation-delay: var(--d);
		animation-iteration-count: infinite;
		animation-timing-function: linear;
		will-change: transform, opacity;
	}

	/* ── falling things ── */
	.fx-confetti .p,
	.fx-discs .p,
	.fx-coins .p,
	.fx-cards .p,
	.fx-crates .p {
		top: -12%;
		animation-name: wr-fall;
		animation-duration: var(--t);
	}
	.fx-confetti .p {
		width: calc(9px * var(--s));
		height: calc(14px * var(--s));
		background: var(--accent);
	}
	.fx-confetti .h1 { background: #ffff00; }
	.fx-confetti .h2 { background: #3fc8d6; }
	.fx-confetti .h3 { background: #e34a2c; }
	.fx-confetti .h4 { background: #ffffff; }

	.fx-discs .p,
	.fx-coins .p {
		width: calc(26px * var(--s));
		height: calc(26px * var(--s));
		border-radius: 50%;
		box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.35), inset 0 2px 0 rgba(255, 255, 255, 0.35);
	}
	.fx-discs .p { background: #d92b2b; }
	.fx-discs .h1, .fx-discs .h3 { background: #f2c230; }
	.fx-coins .p {
		width: calc(16px * var(--s));
		height: calc(16px * var(--s));
		background: radial-gradient(circle at 35% 30%, #fff3a8, #f2b90f 55%, #a86f00);
	}
	.fx-cards .p {
		width: calc(34px * var(--s));
		height: calc(48px * var(--s));
		background: url('/cards/card-back.png') center / cover, #3a3024;
		border-radius: 3px;
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.6);
		animation-duration: calc(var(--t) * 1.5);
	}
	.fx-crates .p {
		width: calc(40px * var(--s));
		height: calc(40px * var(--s));
		background: url('/loot-box.png') center / contain no-repeat;
		animation-duration: calc(var(--t) * 1.4);
	}

	/* ── OSRS hitsplats: pop in, hang, vanish ── */
	.fx-hitsplats .p {
		top: var(--y);
		min-width: 2.1em;
		padding: 0.28em 0.3em;
		font-family: var(--font-heading);
		font-size: calc(1.15rem * var(--s));
		line-height: 1;
		text-align: center;
		color: #fff;
		text-shadow: 1px 1px #000;
		background: #a01414;
		border: 2px solid #5c0707;
		clip-path: polygon(50% 0, 64% 14%, 86% 8%, 86% 30%, 100% 50%, 86% 70%, 86% 92%, 64% 86%, 50% 100%, 36% 86%, 14% 92%, 14% 70%, 0 50%, 14% 30%, 14% 8%, 36% 14%);
		animation-name: wr-pop;
		animation-duration: calc(var(--t) * 0.7);
		animation-timing-function: ease-out;
	}
	.fx-hitsplats .h0 { background: #2f5fd0; border-color: #142a66; }

	/* ── XP drops: float up the right-hand side ── */
	.fx-xpdrops .p {
		left: auto;
		right: calc(2% + var(--x) * 0.1);
		bottom: 8%;
		font-family: var(--font-body);
		font-size: calc(1.05rem * var(--s));
		color: #fff;
		text-shadow: 1px 1px #000;
		white-space: nowrap;
		animation-name: wr-rise-far;
		animation-duration: calc(var(--t) * 0.9);
	}
	.fx-xpdrops .p::after { content: ' xp'; color: var(--accent); }

	.fx-swords .p {
		bottom: -8%;
		font-size: calc(1.7rem * var(--s));
		animation-name: wr-rise-far;
		animation-duration: calc(var(--t) * 1.4);
	}
	.fx-swords .p::before { content: '⚔'; color: var(--accent); }

	/* ── twinkling stars ── */
	.fx-stars .p {
		top: var(--y);
		font-size: calc(1.2rem * var(--s));
		color: var(--accent);
		animation-name: wr-twinkle;
		animation-duration: calc(var(--t) * 0.6);
		animation-timing-function: ease-in-out;
	}
	.fx-stars .p::before { content: '✦'; }
	.fx-stars .h1::before, .fx-stars .h3::before { content: '✧'; }

	/* ── voice: an equalizer along the bottom ── */
	.fx-eq {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		padding: 0 6px;
	}
	.fx-eq .p {
		position: static;
		flex: 1;
		height: 34%;
		opacity: 0.28;
		background: linear-gradient(to top, var(--accent), transparent);
		transform-origin: bottom;
		animation-name: wr-eq;
		animation-duration: calc(0.5s + var(--t) * 0.18);
		animation-direction: alternate;
		animation-timing-function: ease-in-out;
		animation-delay: calc(var(--d) * -1);
	}

	@keyframes wr-fall {
		0% { transform: translateY(0) rotate(var(--r)); opacity: 0; }
		8% { opacity: 0.55; }
		90% { opacity: 0.55; }
		100% { transform: translateY(125vh) rotate(calc(var(--r) + 540deg)); opacity: 0; }
	}
	@keyframes wr-pop {
		0% { transform: scale(0); opacity: 0; }
		10% { transform: scale(1.25); opacity: 0.9; }
		18% { transform: scale(1); opacity: 0.8; }
		55% { transform: scale(1); opacity: 0.8; }
		70%, 100% { transform: scale(0.8); opacity: 0; }
	}
	@keyframes wr-rise-far {
		0% { transform: translateY(0); opacity: 0; }
		12% { opacity: 0.45; }
		80% { opacity: 0.45; }
		100% { transform: translateY(-80vh); opacity: 0; }
	}
	@keyframes wr-twinkle {
		0%, 100% { transform: scale(0.3) rotate(0); opacity: 0; }
		50% { transform: scale(1) rotate(45deg); opacity: 0.8; }
	}
	@keyframes wr-eq {
		from { transform: scaleY(0.15); }
		to { transform: scaleY(1); }
	}

	@media (prefers-reduced-motion: reduce) {
		.fx { display: none; }
	}
</style>
