// Loads the built index.html in headless Chromium and fails (exit 1) if the site would ship broken.
//   node tools/sync/smoke.cjs index.html
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

(async () => {
  const file = 'file://' + path.resolve(process.argv[2] || 'index.html');
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const check = async (viewport, label, touch) => {
    const p = await (await b.newContext(touch ? { viewport, isMobile: true, hasTouch: true } : { viewport })).newPage();
    await p.route(/^https?:/, r => r.abort());  // fonts are external; everything else must be inside the file
    p.on('pageerror', e => errors.push(label + ' pageerror: ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errors.push(label + ' console: ' + m.text()); });
    await p.goto(file, { waitUntil: 'load' });
    await p.waitForTimeout(11500);  // the opening always finishes by 10.5s
    const s = await p.evaluate(() => ({
      libs: !!(window.gsap && window.ScrollTrigger && window.Lenis),
      opened: !document.getElementById('pre'),
      silk: !!document.getElementById('silk'),
      tabs: document.querySelectorAll('#tabs .tab').length,
      editor: !!document.getElementById('editor'),
      overflow: document.documentElement.scrollWidth > innerWidth
    }));
    if (!s.libs) errors.push(label + ': GSAP / ScrollTrigger / Lenis missing');
    if (!s.opened) errors.push(label + ': opening never finished');
    if (!s.silk) errors.push(label + ': hero missing');
    if (s.tabs < 1) errors.push(label + ': works tabs missing');
    if (s.editor) errors.push(label + ': Artifact-only editor leaked into the site');
    if (s.overflow) errors.push(label + ': horizontal overflow');
    if (touch) {  // a finger swipe must scroll the page, including one that starts on the orb
      const cdp = await p.context().newCDPSession(p);
      for (const y0 of [330, 700]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: viewport.width / 2, y: y0 }] });
        for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: viewport.width / 2, y: y0 - 25 * i }] }); await p.waitForTimeout(16); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await p.waitForTimeout(700);
      }
      s.swipedTo = await p.evaluate(() => Math.round(scrollY));
      if (s.swipedTo < 300) errors.push(label + ': touch swipes do not scroll the page');
    }
    // switching works tabs quickly, then waiting: every row of the chosen tab must end fully visible
    const n = await p.evaluate(() => document.querySelectorAll('#tabs .tab').length);
    for (const i of [n - 1, 0, n - 1, 1, n - 1]) { await p.evaluate(i => document.querySelectorAll('#tabs .tab')[i].click(), i); await p.waitForTimeout(250); }
    await p.waitForTimeout(3500);
    s.tabRows = await p.evaluate(() => {
      const shown = el => { let o = 1; for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
      const rows = [...document.querySelectorAll('#wList > *')];
      return rows.length + ' rows, faded ' + rows.filter(r => shown(r) < .95).length;
    });
    if (!/ faded 0$/.test(s.tabRows)) errors.push(label + ': works rows stay faded after switching tabs (' + s.tabRows + ')');
    console.log(label, JSON.stringify(s));
  };
  await check({ width: 1440, height: 900 }, 'desktop');
  await check({ width: 390, height: 844 }, 'mobile', true);
  await b.close();
  if (errors.length) { console.error('SMOKE FAILED\n' + errors.join('\n')); process.exit(1); }
  console.log('SMOKE OK');
})().catch(e => { console.error('SMOKE FAILED', e); process.exit(1); });
