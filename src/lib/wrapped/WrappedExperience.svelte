<script lang="ts">
	// The Volition Wrapped modal: a tap-through story, one slide per stat, each with its
	// own colour, background effect and reveal. It only renders — the slide list, copy
	// and skip rules come from ./slides (see docs/WRAPPED.md).
	import type { WrappedData } from '$lib/server/wrapped';
	import { RARITY_BY_KEY, DEFAULT_RARITY, type CardRarity } from '$lib/cards/rarity';
	import { FINISH_BY_KEY, type CardFinish } from '$lib/cards/finishes';
	import { itemImageUrl, nameInitials } from '$lib/wikiImage';
	import WikiImage from '$lib/WikiImage.svelte';
	import CountUp from './CountUp.svelte';
	import WrappedFx from './WrappedFx.svelte';
	import { buildSlides, type Feature } from './slides';

	let { data, onclose }: { data: WrappedData; onclose: () => void } = $props();

	const slides = $derived(buildSlides(data));
	let index = $state(0);
	let dir = $state(1);
	const slide = $derived(slides[Math.min(index, slides.length - 1)]);
	const last = $derived(index >= slides.length - 1);

	// Stagger slots: kicker, title, hero, then lines → minis → features → note.
	const lead = $derived(slide ? 1 + (slide.title ? 1 : 0) + (slide.hero ? 1 : 0) : 0);
	const miniAt = $derived(lead + (slide?.lines.length ?? 0));
	const featAt = $derived(miniAt + (slide?.minis.length ? 1 : 0));
	const noteAt = $derived(featAt + (slide?.features.length ?? 0) + 1);

	function go(to: number) {
		const next = Math.max(0, Math.min(slides.length - 1, to));
		if (next === index) return;
		dir = next > index ? 1 : -1;
		index = next;
	}
	const next = () => go(index + 1);
	const prev = () => go(index - 1);

	// ── Leaderboard tabs: cycle on their own until the viewer picks one ──
	let boardIdx = $state(0);
	let boardAuto = $state(true);
	const boardCount = $derived(
		slide?.features.find((f): f is Extract<Feature, { t: 'boards' }> => f.t === 'boards')?.boards.length ?? 0
	);
	$effect(() => {
		void index;
		boardIdx = 0;
		boardAuto = true;
	});
	$effect(() => {
		if (boardCount < 2 || !boardAuto) return;
		const id = setInterval(() => (boardIdx = (boardIdx + 1) % boardCount), 3400);
		return () => clearInterval(id);
	});

	// ── Input: tap left/right, swipe, keyboard ──
	let stage = $state<HTMLDivElement | null>(null);
	let touch: { x: number; y: number } | null = null;
	let swallowClickUntil = 0;

	function onStageClick(e: MouseEvent) {
		if (Date.now() < swallowClickUntil || !stage) return;
		if ((e.target as HTMLElement).closest('button, a')) return;
		const rect = stage.getBoundingClientRect();
		if (e.clientX - rect.left < rect.width * 0.3) prev();
		else next();
	}
	function onTouchStart(e: TouchEvent) {
		touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
	}
	function onTouchEnd(e: TouchEvent) {
		if (!touch) return;
		const dx = e.changedTouches[0].clientX - touch.x;
		const dy = e.changedTouches[0].clientY - touch.y;
		touch = null;
		if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
		swallowClickUntil = Date.now() + 400;
		if (dx < 0) next();
		else prev();
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
		else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
			// Space on a focused button should press that button, not also advance.
			if (e.key === ' ' && (e.target as HTMLElement).closest('button')) return;
			e.preventDefault();
			next();
		} else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
			e.preventDefault();
			prev();
		}
	}

	// Lock the page behind the modal and hand focus back when it closes.
	$effect(() => {
		const before = document.activeElement as HTMLElement | null;
		const overflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		stage?.focus();
		return () => {
			document.body.style.overflow = overflow;
			before?.focus?.();
		};
	});

	const rarityOf = (key: string) => RARITY_BY_KEY[key as CardRarity] ?? RARITY_BY_KEY[DEFAULT_RARITY];
	const finishOf = (key: string) => FINISH_BY_KEY[key as CardFinish] ?? FINISH_BY_KEY.normal;
	const isYou = (name: string) =>
		!!data.member && name.trim().toLowerCase() === data.member.name.trim().toLowerCase();
</script>

<svelte:window onkeydown={onKey} />

<div class="wr-overlay">
	{#if slide}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
		<div
			class="wr-stage"
			bind:this={stage}
			role="dialog"
			aria-modal="true"
			aria-label="Volition Wrapped {data.year}"
			tabindex="-1"
			style="--accent:{slide.accent}"
			onclick={onStageClick}
			ontouchstart={onTouchStart}
			ontouchend={onTouchEnd}
		>
			<div class="wr-glow"></div>
			{#key slide.id}
				<WrappedFx kind={slide.fx} seed={index + 1} />
			{/key}

			<header class="wr-top">
				<div class="wr-progress" aria-hidden="true">
					{#each slides as s, i (s.id)}
						<span class="seg" class:done={i < index} class:now={i === index}></span>
					{/each}
				</div>
				<div class="wr-bar">
					<span class="wr-brand">
						<img src="/logo.png" alt="" />
						Wrapped {data.year}{slide.section === 'clan' ? ' · the clan' : ''}
					</span>
					<button class="wr-close" onclick={onclose} aria-label="Close Wrapped">✕</button>
				</div>
			</header>

			{#key slide.id}
				<section class="wr-slide" class:back={dir < 0} aria-live="polite">
					<p class="kicker rise" style="--i:0">{slide.kicker}</p>

					{#if slide.id === 'intro'}
						<img class="intro-logo" src="/logo.png" alt="" />
					{/if}

					{#if slide.title}
						<h2 class="title rise" class:big={slide.id === 'title'} style="--i:1">{slide.title}</h2>
					{/if}

					{#if slide.hero}
						<div class="hero rise" style="--i:{lead - 1}">
							<span class="hero-num">
								<CountUp value={slide.hero.value} format={slide.hero.format} delay={350} />
							</span>
							<span class="hero-label">{slide.hero.label}</span>
						</div>
					{/if}

					{#each slide.lines as line, i (i)}
						<p class="line rise" class:first={i === 0 && !!slide.hero} style="--i:{lead + i}">{line}</p>
					{/each}

					{#if slide.minis.length}
						<div class="minis rise" style="--i:{miniAt}">
							{#each slide.minis as m (m.label)}
								<div class="mini">
									<span class="mini-num">{m.value}</span>
									<span class="mini-label">{m.label}</span>
									<span class="mini-detail">{m.detail}</span>
								</div>
							{/each}
						</div>
					{/if}

					{#each slide.features as f, fi (fi)}
						<div class="feature rise f-{f.t}" style="--i:{featAt + fi}">
							{#if f.t === 'chips'}
								<h3 class="f-title">{f.title}</h3>
								<ul class="chips">
									{#each f.items as it, j (j)}
										<li class="chip" style="--j:{j}">
											{it.name}{#if it.tag}<small>{it.tag}</small>{/if}
										</li>
									{/each}
									{#if f.more > 0}
										<li class="chip more" style="--j:{f.items.length}">+{f.more} more</li>
									{/if}
								</ul>
							{:else if f.t === 'item'}
								<div class="item" class:beam={f.beam}>
									<div class="item-icon">
										<WikiImage src={itemImageUrl(f.item)} alt="" size={52} fallback={nameInitials(f.item)} />
									</div>
									<div class="item-text">
										<span class="f-title">{f.title}</span>
										<span class="item-name">{f.item}</span>
										<span class="item-value">{f.value}{#if f.sub}<small> · {f.sub}</small>{/if}</span>
									</div>
								</div>
							{:else if f.t === 'card'}
								{@const r = rarityOf(f.rarity)}
								{@const fin = finishOf(f.finish)}
								<div class="pull" style="--rarity:{r.color}">
									<div class="flip">
										<div class="flip-inner">
											<div class="face back"><img src="/cards/card-back.png" alt="" /></div>
											<div class="face front" class:holo={fin.key !== 'normal'}>
												{#if f.art}
													<img class="art" src={f.art} alt="" />
												{:else}
													<img class="art placeholder" src="/logo.png" alt="" />
												{/if}
												<span class="sheen"></span>
											</div>
										</div>
									</div>
									<div class="pull-text">
										<span class="f-title">Your rarest pull</span>
										<span class="pull-name">{f.card}</span>
										<span class="pull-rarity">
											{r.label}{#if fin.key !== 'normal'} · {fin.label}{/if}
										</span>
									</div>
								</div>
							{:else if f.t === 'fact'}
								<div class="fact">
									<span class="f-title">{f.title}</span>
									<span class="fact-value">{f.value}</span>
									{#if f.sub}<span class="fact-sub">{f.sub}</span>{/if}
								</div>
							{:else if f.t === 'buddy'}
								<div class="buddy">
									<span class="f-title">Your LFG buddy</span>
									<div class="duo">
										<span class="plate left">{f.you}</span>
										<span class="amp">&amp;</span>
										<span class="plate right" class:gone={f.gone}>{f.name}</span>
									</div>
									<span class="fact-sub">{f.sub}</span>
								</div>
							{:else if f.t === 'crate'}
								<div class="crate">
									<div class="crate-box">
										<img src="/loot-box.png" alt="" />
										<span class="burst"></span>
									</div>
									<div class="crate-text">
										<span class="crate-win">{f.win}</span>
										<span class="fact-sub">{f.sub}</span>
									</div>
								</div>
							{:else if f.t === 'totals'}
								<div class="totals">
									{#each f.items as t, j (t.label)}
										<div class="total" style="--j:{j}">
											<span class="total-num">
												<CountUp value={t.value} format={t.format} delay={500 + j * 130} duration={1300} />
											</span>
											<span class="total-label">{t.label}</span>
										</div>
									{/each}
								</div>
							{:else if f.t === 'boards'}
								{@const board = f.boards[Math.min(boardIdx, f.boards.length - 1)]}
								<div class="boards">
									<div class="tabs" role="tablist">
										{#each f.boards as b, j (b.label)}
											<button
												role="tab"
												aria-selected={j === boardIdx}
												class:on={j === boardIdx}
												onclick={() => {
													boardIdx = j;
													boardAuto = false;
												}}>{b.label}</button
											>
										{/each}
									</div>
									{#key board.label}
										<ol class="board">
											{#each board.rows as row, j (j)}
												<li class:you={isYou(row.name)} style="--j:{j}">
													<span class="pos p{j + 1}">{j + 1}</span>
													<span class="who">{row.name}{#if isYou(row.name)}<small>you</small>{/if}</span>
													<span class="val">{row.value}</span>
												</li>
											{/each}
										</ol>
									{/key}
								</div>
							{:else if f.t === 'moments'}
								<ul class="moments">
									{#each f.items as mo, j (mo.title)}
										<li style="--j:{j}">
											<span class="mo-icon" aria-hidden="true">{mo.icon}</span>
											<div>
												<span class="f-title">{mo.title}</span>
												<span class="mo-body">{mo.body}</span>
											</div>
										</li>
									{/each}
								</ul>
							{:else if f.t === 'summary'}
								<div class="summary osrs-panel">
									<div class="sum-head">
										<img src="/logo.png" alt="" />
										<div>
											<span class="sum-brand">Volition Wrapped {f.year}</span>
											<span class="sum-name">{f.name}</span>
											{#if f.title}<span class="sum-title">{f.title}</span>{/if}
										</div>
									</div>
									<div class="sum-grid">
										{#each f.rows as row (row.label)}
											<div class="sum-cell">
												<span class="sum-num">{row.value}</span>
												<span class="sum-label">{row.label}</span>
												<span class="sum-place">{row.detail}</span>
											</div>
										{/each}
									</div>
								</div>
								<div class="sum-actions">
									<button onclick={() => go(0)}>Watch again</button>
									<button class="primary" onclick={onclose}>Done</button>
								</div>
							{/if}
						</div>
					{/each}

					{#if slide.note}
						<p class="note rise" style="--i:{noteAt}">{slide.note}</p>
					{/if}
				</section>
			{/key}

			<footer class="wr-nav">
				<button onclick={prev} disabled={index === 0} aria-label="Previous">‹</button>
				<span class="hint">
					{#if index === 0}Tap to begin{:else}{index + 1} / {slides.length}{/if}
				</span>
				<button onclick={next} disabled={last} aria-label="Next">›</button>
			</footer>
		</div>
	{:else}
		<div class="wr-stage empty" role="dialog" aria-modal="true" aria-label="Volition Wrapped">
			<p>Wrapped isn’t ready yet — check back soon.</p>
			<button onclick={onclose}>Close</button>
		</div>
	{/if}
</div>

<style>
	.wr-overlay {
		position: fixed;
		inset: 0;
		z-index: 1000;
		display: grid;
		place-items: center;
		background: rgba(0, 0, 0, 0.86);
		backdrop-filter: blur(3px);
		animation: wr-fade 0.3s both;
	}
	.wr-stage {
		position: relative;
		display: flex;
		flex-direction: column;
		width: min(100vw, 440px);
		height: min(100dvh, 800px);
		overflow: hidden;
		background-color: var(--bg-solid);
		background-image: url('/osrs/tile-dark.png');
		border: 4px solid transparent;
		border-image: url('/osrs/border-tiny.png') 4 / 4px round;
		box-shadow: 0 0 60px color-mix(in srgb, var(--accent) 30%, transparent);
		outline: none;
		cursor: pointer;
		user-select: none;
		-webkit-tap-highlight-color: transparent;
		transition: box-shadow 0.5s;
		animation: wr-stage-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
	}
	.wr-stage.empty {
		height: auto;
		padding: 2rem;
		align-items: center;
		gap: 1rem;
		cursor: default;
	}
	.wr-glow {
		position: absolute;
		inset: 0;
		background:
			radial-gradient(ellipse 90% 55% at 50% 0%, color-mix(in srgb, var(--accent) 34%, transparent), transparent 70%),
			radial-gradient(ellipse 80% 40% at 50% 105%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 70%);
		transition: background 0.5s;
		pointer-events: none;
	}

	/* ── top: progress + brand + close ── */
	.wr-top {
		position: relative;
		z-index: 2;
		padding: 0.6rem 0.7rem 0;
	}
	.wr-progress {
		display: flex;
		gap: 3px;
	}
	.seg {
		flex: 1;
		height: 4px;
		background: rgba(255, 255, 255, 0.18);
		border-radius: 2px;
		transition: background 0.3s;
	}
	.seg.done {
		background: rgba(255, 255, 255, 0.75);
	}
	.seg.now {
		background: var(--accent);
		box-shadow: 0 0 6px var(--accent);
	}
	.wr-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: 0.4rem;
	}
	.wr-brand {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-family: var(--font-heading);
		font-size: 0.9rem;
		color: var(--muted);
	}
	.wr-brand img {
		width: 22px;
		height: 22px;
		object-fit: contain;
	}
	.wr-close {
		min-height: 0;
		width: 34px;
		height: 34px;
		padding: 0;
		background: rgba(0, 0, 0, 0.4);
		color: var(--text);
		cursor: pointer;
	}

	/* ── slide body ── */
	.wr-slide {
		position: relative;
		z-index: 1;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.55rem;
		padding: 1rem 1.15rem 0.5rem;
		overflow-y: auto;
		scrollbar-width: none;
		text-align: center;
		animation: wr-slide-in 0.4s ease-out both;
		--from: 28px;
	}
	.wr-slide.back {
		--from: -28px;
	}
	/* Auto margins centre the stack when it fits and collapse when it has to scroll. */
	.wr-slide > :global(:first-child) {
		margin-top: auto;
	}
	.wr-slide > :global(:last-child) {
		margin-bottom: auto;
	}
	.wr-slide::-webkit-scrollbar {
		display: none;
	}
	.rise {
		animation: wr-rise 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both;
		animation-delay: calc(var(--i) * 170ms + 120ms);
	}
	.kicker {
		margin: 0.4rem 0 0;
		font-family: var(--font-heading);
		font-size: 1.15rem;
		letter-spacing: 1px;
		color: var(--accent);
		text-shadow: var(--ts-strong);
	}
	.title {
		margin: 0;
		font-size: clamp(1.7rem, 8vw, 2.3rem);
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.title.big {
		font-size: clamp(2.4rem, 12vw, 3.4rem);
		color: var(--accent);
		text-shadow: 3px 3px #000, 0 0 28px color-mix(in srgb, var(--accent) 60%, transparent);
		animation: wr-stamp 0.7s cubic-bezier(0.2, 1.4, 0.4, 1) both;
		animation-delay: 0.5s;
	}
	.intro-logo {
		width: min(46%, 190px);
		margin: 0.5rem 0;
		filter: drop-shadow(0 0 22px color-mix(in srgb, var(--accent) 55%, transparent));
		animation: wr-logo 1.1s cubic-bezier(0.2, 0.9, 0.3, 1.1) both;
	}
	.hero {
		display: flex;
		flex-direction: column;
		align-items: center;
		line-height: 1;
	}
	.hero-num {
		font-family: var(--font-heading);
		font-size: clamp(3.6rem, 19vw, 5.4rem);
		color: var(--accent);
		text-shadow: 3px 3px #000, 0 0 30px color-mix(in srgb, var(--accent) 55%, transparent);
		animation: wr-thump 0.5s ease-out both;
		animation-delay: 1.85s;
	}
	.hero-label {
		margin-top: 0.2rem;
		font-family: var(--font-heading);
		font-size: 1.35rem;
		color: var(--text);
		text-shadow: var(--ts-strong);
	}
	.line {
		margin: 0;
		max-width: 24rem;
		font-size: 1.05rem;
		color: rgba(255, 255, 255, 0.82);
	}
	.line.first {
		color: var(--yellow);
	}
	.note {
		margin: 0;
		padding-top: 0.4rem;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.f-title {
		display: block;
		margin: 0;
		font-family: var(--font-body);
		font-size: 0.82rem;
		letter-spacing: 1px;
		text-transform: uppercase;
		color: var(--muted);
		text-shadow: var(--ts);
	}
	.feature {
		width: 100%;
	}

	/* ── mini stats ── */
	.minis {
		display: flex;
		gap: 0.5rem;
		width: 100%;
	}
	.mini {
		flex: 1;
		display: flex;
		flex-direction: column;
		padding: 0.5rem 0.4rem;
		background: rgba(0, 0, 0, 0.42);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	.mini-num {
		font-family: var(--font-heading);
		font-size: 1.6rem;
		line-height: 1.1;
		color: var(--accent);
	}
	.mini-label {
		font-size: 0.95rem;
	}
	.mini-detail {
		margin-top: 0.15rem;
		font-size: 0.78rem;
		color: var(--muted);
	}

	/* ── shared block look ── */
	.item,
	.pull,
	.fact,
	.buddy,
	.crate {
		background: rgba(0, 0, 0, 0.42);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 0.6rem 0.75rem;
	}
	.fact-value {
		display: block;
		font-family: var(--font-heading);
		font-size: 1.35rem;
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.fact-sub {
		display: block;
		font-size: 0.9rem;
		color: rgba(255, 255, 255, 0.7);
	}

	/* ── event chips ── */
	.chips {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.35rem;
		margin: 0.35rem 0 0;
		padding: 0;
		list-style: none;
	}
	.chip {
		padding: 0.25rem 0.55rem;
		background: color-mix(in srgb, var(--accent) 16%, rgba(0, 0, 0, 0.5));
		border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
		border-radius: 999px;
		font-size: 0.9rem;
		animation: wr-chip 0.4s cubic-bezier(0.2, 1.5, 0.4, 1) both;
		animation-delay: calc(1.1s + var(--j) * 110ms);
	}
	.chip small {
		margin-left: 0.35rem;
		color: var(--muted);
	}
	.chip.more {
		background: none;
		border-style: dashed;
		color: var(--muted);
	}

	/* ── item drop with a loot beam ── */
	.item {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		text-align: left;
		overflow: hidden;
	}
	.item-icon {
		position: relative;
		z-index: 1;
		flex: none;
		display: grid;
		place-items: center;
		width: 60px;
		height: 60px;
		animation: wr-drop 0.6s cubic-bezier(0.3, 1.6, 0.5, 1) both;
		animation-delay: 1.3s;
	}
	.item.beam::before {
		content: '';
		position: absolute;
		left: 0.75rem;
		top: -40%;
		width: 60px;
		height: 180%;
		background: linear-gradient(to top, color-mix(in srgb, var(--accent) 75%, transparent), transparent 85%);
		filter: blur(7px);
		transform-origin: bottom;
		animation: wr-beam 2.4s ease-in-out 1.2s infinite alternate both;
	}
	.item-text {
		position: relative;
		z-index: 1;
		min-width: 0;
	}
	.item-name {
		display: block;
		font-family: var(--font-heading);
		font-size: 1.25rem;
		overflow-wrap: anywhere;
	}
	.item-value {
		color: var(--yellow);
	}
	.item-value small {
		color: var(--muted);
		font-size: 0.85rem;
	}

	/* ── rarest pull: the card flips over ── */
	.pull {
		display: flex;
		align-items: center;
		gap: 0.9rem;
		text-align: left;
		border-color: color-mix(in srgb, var(--rarity) 60%, transparent);
	}
	.flip {
		flex: none;
		width: 104px;
		aspect-ratio: 5 / 7;
		perspective: 700px;
	}
	.flip-inner {
		position: relative;
		width: 100%;
		height: 100%;
		transform-style: preserve-3d;
		animation: wr-flip 1.5s cubic-bezier(0.3, 0.8, 0.3, 1) both;
		animation-delay: 1.3s;
	}
	.face {
		position: absolute;
		inset: 0;
		border-radius: 6px;
		overflow: hidden;
		backface-visibility: hidden;
		background: var(--surface-alt);
	}
	.face img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.face.back {
		transform: rotateY(180deg);
	}
	.face.front {
		border: 2px solid var(--rarity);
		box-shadow: 0 0 18px var(--rarity);
	}
	.face .placeholder {
		object-fit: contain;
		padding: 14%;
		opacity: 0.8;
	}
	.sheen {
		position: absolute;
		inset: 0;
		background: linear-gradient(115deg, transparent 20%, rgba(255, 255, 255, 0.5) 50%, transparent 80%) no-repeat;
		background-size: 60% 100%;
		background-position: -150% 0;
		animation: wr-sheen 2.8s linear 2.6s infinite;
		opacity: 0.55;
	}
	.front.holo .sheen {
		background-image: linear-gradient(115deg, transparent 20%, #ff6fae88 38%, #3fc8d688 50%, #ffff0088 62%, transparent 80%);
		opacity: 0.85;
	}
	.pull-name {
		display: block;
		font-family: var(--font-heading);
		font-size: 1.35rem;
		overflow-wrap: anywhere;
	}
	.pull-rarity {
		font-family: var(--font-heading);
		color: var(--rarity);
	}

	/* ── LFG buddy ── */
	.duo {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		margin: 0.3rem 0;
	}
	.plate {
		max-width: 44%;
		padding: 0.3rem 0.6rem;
		font-family: var(--font-heading);
		font-size: 1.1rem;
		background: color-mix(in srgb, var(--accent) 22%, rgba(0, 0, 0, 0.5));
		border: 1px solid var(--accent);
		border-radius: var(--radius);
		overflow-wrap: anywhere;
		animation: wr-meet 0.7s cubic-bezier(0.2, 1.3, 0.4, 1) both;
		animation-delay: 1.4s;
		--meet: -70px;
	}
	.plate.right {
		--meet: 70px;
	}
	.plate.gone {
		border-style: dashed;
		background: rgba(0, 0, 0, 0.5);
		color: rgba(255, 255, 255, 0.7);
	}
	.amp {
		font-family: var(--font-heading);
		font-size: 1.3rem;
		color: var(--accent);
	}

	/* ── luckiest crate ── */
	.crate {
		display: flex;
		align-items: center;
		gap: 0.8rem;
		text-align: left;
	}
	.crate-box {
		position: relative;
		flex: none;
		width: 72px;
		height: 72px;
	}
	.crate-box img {
		position: relative;
		z-index: 1;
		width: 100%;
		height: 100%;
		object-fit: contain;
		animation: wr-shake 1.4s ease-in-out 1s both;
	}
	.burst {
		position: absolute;
		inset: -30%;
		border-radius: 50%;
		background: radial-gradient(circle, var(--accent), transparent 65%);
		animation: wr-burst 0.9s ease-out 2.3s both;
	}
	.crate-win {
		display: block;
		font-family: var(--font-heading);
		font-size: 1.6rem;
		color: var(--yellow);
		animation: wr-chip 0.5s cubic-bezier(0.2, 1.6, 0.4, 1) 2.35s both;
	}

	/* ── clan totals ── */
	.totals {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	.total {
		display: flex;
		flex-direction: column;
		padding: 0.6rem 0.3rem;
		background: rgba(0, 0, 0, 0.45);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		animation: wr-chip 0.45s cubic-bezier(0.2, 1.4, 0.4, 1) both;
		animation-delay: calc(0.5s + var(--j) * 130ms);
	}
	.total-num {
		font-family: var(--font-heading);
		font-size: 1.75rem;
		line-height: 1.1;
		color: var(--yellow);
	}
	.total-label {
		font-size: 0.9rem;
		color: rgba(255, 255, 255, 0.75);
	}

	/* ── leaderboards ── */
	.tabs {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.3rem;
		margin-bottom: 0.6rem;
	}
	.tabs button {
		min-height: 0;
		padding: 0.25rem 0.6rem;
		font-size: 0.9rem;
		color: var(--muted);
		background: rgba(0, 0, 0, 0.45);
		border-radius: 999px;
		cursor: pointer;
	}
	.tabs button.on {
		color: #000;
		text-shadow: none;
		background: var(--accent);
		border-color: var(--accent);
	}
	.board {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.board li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.5rem 0.65rem;
		background: rgba(0, 0, 0, 0.45);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		text-align: left;
		animation: wr-row 0.4s ease-out both;
		animation-delay: calc(var(--j) * 80ms);
	}
	.board li:first-child {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 16%, rgba(0, 0, 0, 0.5));
	}
	.board li.you {
		border-color: var(--yellow);
	}
	.pos {
		flex: none;
		width: 1.6rem;
		font-family: var(--font-heading);
		font-size: 1.2rem;
		text-align: center;
		color: var(--muted);
	}
	.pos.p1 { color: #ffc63a; }
	.pos.p2 { color: #cfd6de; }
	.pos.p3 { color: #c98a4b; }
	.who {
		flex: 1;
		min-width: 0;
		font-family: var(--font-heading);
		font-size: 1.1rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.who small {
		margin-left: 0.4rem;
		font-family: var(--font-body);
		color: var(--yellow);
	}
	.val {
		color: var(--yellow);
		white-space: nowrap;
	}

	/* ── moments ── */
	.moments {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.moments li {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding: 0.55rem 0.7rem;
		background: rgba(0, 0, 0, 0.45);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		text-align: left;
		animation: wr-row 0.5s ease-out both;
		animation-delay: calc(0.5s + var(--j) * 260ms);
	}
	.mo-icon {
		flex: none;
		font-size: 1.6rem;
		text-shadow: none;
	}
	.mo-body {
		display: block;
		font-size: 1rem;
	}

	/* ── the screenshot card ── */
	.summary {
		text-align: left;
		box-shadow: 0 0 34px color-mix(in srgb, var(--accent) 35%, transparent);
	}
	.sum-head {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding-bottom: 0.6rem;
		margin-bottom: 0.6rem;
		border-bottom: 2px solid rgba(0, 0, 0, 0.55);
		box-shadow: 0 2px 0 rgba(217, 182, 94, 0.22);
	}
	.sum-head img {
		width: 54px;
		height: 54px;
		object-fit: contain;
	}
	.sum-brand {
		display: block;
		font-size: 0.85rem;
		letter-spacing: 1px;
		text-transform: uppercase;
		color: var(--muted);
	}
	.sum-name {
		display: block;
		font-family: var(--font-heading);
		font-size: 1.5rem;
		line-height: 1.1;
		color: var(--heading);
		overflow-wrap: anywhere;
	}
	.sum-title {
		display: block;
		font-family: var(--font-heading);
		color: var(--yellow);
	}
	.sum-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem 0.5rem;
	}
	.sum-cell {
		display: flex;
		flex-direction: column;
		line-height: 1.15;
	}
	.sum-num {
		font-family: var(--font-heading);
		font-size: 1.55rem;
		color: var(--yellow);
	}
	.sum-label {
		font-size: 0.92rem;
	}
	.sum-place {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.sum-actions {
		display: flex;
		justify-content: center;
		gap: 0.6rem;
		margin-top: 0.8rem;
	}
	.sum-actions button {
		cursor: pointer;
	}
	.sum-actions .primary {
		color: #000;
		text-shadow: none;
		background: var(--accent);
		border-color: var(--accent);
	}

	/* ── bottom nav ── */
	.wr-nav {
		position: relative;
		z-index: 2;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.4rem 0.7rem 0.6rem;
	}
	.wr-nav button {
		min-height: 0;
		width: 40px;
		height: 36px;
		padding: 0;
		font-size: 1.4rem;
		line-height: 1;
		background: rgba(0, 0, 0, 0.4);
		color: var(--text);
		cursor: pointer;
	}
	.wr-nav button:disabled {
		opacity: 0.25;
		cursor: default;
	}
	.hint {
		font-size: 0.85rem;
		color: var(--muted);
	}

	@media (max-width: 480px) {
		.wr-stage {
			width: 100vw;
			height: 100dvh;
			border: none;
		}
	}

	/* Short screens (small phones, landscape laptops): tighten rather than scroll. */
	@media (max-height: 720px) {
		.wr-slide {
			gap: 0.4rem;
			padding-top: 0.5rem;
		}
		.kicker {
			margin-top: 0;
			font-size: 1.05rem;
		}
		.hero-num {
			font-size: clamp(2.8rem, 15vw, 3.8rem);
		}
		.hero-label {
			font-size: 1.15rem;
		}
		.line {
			font-size: 0.95rem;
		}
		.mini {
			padding: 0.35rem 0.3rem;
		}
		.mini-num {
			font-size: 1.3rem;
		}
		.flip {
			width: 82px;
		}
		.item-icon {
			width: 48px;
			height: 48px;
		}
		.intro-logo {
			width: min(36%, 140px);
		}
		.chip {
			padding: 0.15rem 0.5rem;
			font-size: 0.85rem;
		}
		.total {
			padding: 0.4rem 0.3rem;
		}
		.total-num {
			font-size: 1.45rem;
		}
		.board li,
		.moments li {
			padding: 0.38rem 0.6rem;
		}
	}

	@keyframes wr-fade {
		from { opacity: 0; }
	}
	@keyframes wr-stage-in {
		from { opacity: 0; transform: scale(0.86) translateY(20px); }
	}
	@keyframes wr-slide-in {
		from { opacity: 0; transform: translateX(var(--from)); }
	}
	@keyframes wr-rise {
		from { opacity: 0; transform: translateY(18px); }
	}
	@keyframes wr-thump {
		40% { transform: scale(1.12); }
	}
	@keyframes wr-stamp {
		from { opacity: 0; transform: scale(2.6) rotate(-8deg); }
	}
	@keyframes wr-logo {
		from { opacity: 0; transform: scale(0.2) rotate(-200deg); }
	}
	@keyframes wr-chip {
		from { opacity: 0; transform: scale(0.4); }
	}
	@keyframes wr-row {
		from { opacity: 0; transform: translateX(-22px); }
	}
	@keyframes wr-drop {
		from { opacity: 0; transform: translateY(-60px); }
	}
	@keyframes wr-beam {
		from { opacity: 0.35; transform: scaleX(0.7); }
		to { opacity: 0.9; transform: scaleX(1.15); }
	}
	@keyframes wr-flip {
		0% { transform: rotateY(180deg) scale(0.9); }
		25% { transform: rotateY(172deg) scale(0.94) rotateZ(-3deg); }
		40% { transform: rotateY(188deg) scale(0.94) rotateZ(3deg); }
		100% { transform: rotateY(0) scale(1); }
	}
	@keyframes wr-sheen {
		from { background-position: -150% 0; }
		to { background-position: 250% 0; }
	}
	@keyframes wr-meet {
		from { opacity: 0; transform: translateX(var(--meet)); }
	}
	@keyframes wr-shake {
		0%, 100% { transform: rotate(0); }
		15%, 45%, 75% { transform: rotate(-9deg) scale(1.05); }
		30%, 60%, 90% { transform: rotate(9deg) scale(1.05); }
	}
	@keyframes wr-burst {
		0% { opacity: 0; transform: scale(0.2); }
		30% { opacity: 0.9; }
		100% { opacity: 0.22; transform: scale(1); }
	}

	@media (prefers-reduced-motion: reduce) {
		.wr-overlay *,
		.wr-overlay {
			animation-duration: 0.01ms !important;
			animation-delay: 0s !important;
			animation-iteration-count: 1 !important;
		}
	}
</style>
