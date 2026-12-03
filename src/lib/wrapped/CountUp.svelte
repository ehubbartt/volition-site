<script lang="ts">
	// A number that counts up to its value when mounted (ease-out), formatted on every
	// frame so "42.2b" rolls like the rest. Lands on the exact value; with reduced
	// motion it starts there.
	import { fmt, type NumFormat } from './format';

	let {
		value,
		format = 'int',
		duration = 1500,
		delay = 0
	}: { value: number; format?: NumFormat; duration?: number; delay?: number } = $props();

	let shown = $state(0);

	$effect(() => {
		const target = value;
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			shown = target;
			return;
		}
		shown = 0;
		let raf = 0;
		let start: number | null = null;
		const step = (ts: number) => {
			start ??= ts;
			const p = Math.min(1, (ts - start) / duration);
			shown = p < 1 ? target * (1 - Math.pow(1 - p, 4)) : target;
			if (p < 1) raf = requestAnimationFrame(step);
		};
		const timer = setTimeout(() => (raf = requestAnimationFrame(step)), delay);
		return () => {
			clearTimeout(timer);
			cancelAnimationFrame(raf);
		};
	});
</script>

<span class="count">{fmt(shown, format)}</span>

<style>
	.count {
		font-variant-numeric: tabular-nums;
	}
</style>
