import { loadDemo, test } from '../e2e/fixtures';

/** What the opening/route 3D scene costs when Chrome renders WebGL on the CPU (no GPU): renderer, and route times. */
test('scene cost on this machine', async ({ context, base }) => {
  test.setTimeout(300_000);
  const page = await context.newPage();
  await loadDemo(page, base);
  for (const p of context.pages()) if (p !== page) await p.close();
  await page.bringToFront();
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'no webgl2';
  });
  console.log('renderer:', renderer);
  const route = async () => {
    const xs: number[] = [];
    for (let k = 0; k < 8; k++) {
      for (const [hash, sel] of [['#/stock', 'tbody tr[aria-rowindex]'], ['#/today', '[data-testid="today-bento"]']] as const) {
        const ms = await page.evaluate(
          ([h, s]) =>
            new Promise<number>((res) => {
              const t0 = performance.now();
              location.hash = h;
              const tick = () => (document.querySelector(s) ? requestAnimationFrame(() => res(performance.now() - t0)) : requestAnimationFrame(tick));
              tick();
            }),
          [hash, sel] as const,
        );
        xs.push(ms);
        // Long frames during the next second (the scene's walk).
        await page.waitForTimeout(1200);
      }
    }
    xs.sort((a, b) => a - b);
    return { p50: Math.round(xs[Math.floor(xs.length / 2)]!), max: Math.round(xs.at(-1)!) };
  };
  const cpu = async () => {
    const c = await context.newCDPSession(page);
    await c.send('Performance.enable');
    const m = async () => Object.fromEntries((await c.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    const a = await m();
    const r = await route();
    const b = await m();
    return { ...r, taskSeconds: +(b.TaskDuration! - a.TaskDuration!).toFixed(2) };
  };
  const withScene = await cpu();
  // The scene's canvas hidden (the page's own walk kept): what the canvas itself costs.
  await page.addStyleTag({ content: '.era-scene{display:none!important}' });
  const canvasHidden = await cpu();
  await page.evaluate(() => (document.documentElement.dataset.motion = 'reduced'));
  const reduced = await cpu();
  console.log(JSON.stringify({ renderer, withScene, canvasHidden, reducedMotion: reduced }));
});
