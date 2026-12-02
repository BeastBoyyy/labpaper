// Turns a video into the ASCII background loop (public/bg.txt). Needs ffmpeg on PATH.
// Usage: node scripts/ascii-bg.mjs <video>
// Output: a "COLS ROWS FPS" header line, then ROWS lines per frame back to back. The end crossfades into the start,
// so it loops without a jump.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const COLS = 160, ROWS = 54;          // a mono cell is ~0.6 wide × 1 tall, so this keeps 16:9
const FPS = 24, LOOP = 192, FADE = 36; // 8 s loop, the last 1.5 s blends into the first
// dark → bright; the darkest sky still gets a faint glyph so the screen reads as one dense field
const RAMP = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
const FLOOR = 0.06;

const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', process.argv[2], '-t', String((LOOP + FADE) / FPS),
  '-vf', `fps=${FPS},scale=${COLS}:${ROWS}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
const size = COLS * ROWS;
if (raw.length < (LOOP + FADE) * size) throw new Error('video too short');
const frame = (i) => raw.subarray(i * size, (i + 1) * size);

const out = [`${COLS} ${ROWS} ${FPS}`];
for (let i = 0; i < LOOP; i++) {
  const a = frame(i), b = i < FADE ? frame(LOOP + i) : null, t = i / FADE;
  for (let y = 0; y < ROWS; y++) {
    let s = '';
    for (let x = 0; x < COLS; x++) {
      const p = y * COLS + x, v = (b ? b[p] * (1 - t) + a[p] * t : a[p]) / 255;
      s += RAMP[Math.min(RAMP.length - 1, Math.floor((FLOOR + (1 - FLOOR) * v ** 0.8) * RAMP.length))];
    }
    out.push(s);
  }
}
writeFileSync(new URL('../public/bg.txt', import.meta.url), out.join('\n'));
console.log(`${LOOP} frames, ${COLS}x${ROWS} @ ${FPS} fps`);
