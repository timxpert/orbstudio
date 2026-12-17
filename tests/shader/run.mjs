import { chromium } from 'playwright';
import fs from 'fs';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage();
p.on('console', m => console.log('console:', m.text()));
await p.goto('file://' + process.cwd() + '/build/harness.html');
const cases = JSON.parse(process.argv[2]);
for (const [name, w, h, st] of cases) {
  const t0 = Date.now();
  const url = await p.evaluate(([w, h, st]) => window.renderFrame(w, h, st), [w, h, st]);
  fs.writeFileSync(`build/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(name, w + 'x' + h, (Date.now() - t0) + 'ms');
}
await b.close();
