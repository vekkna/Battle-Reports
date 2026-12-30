// Removes things from a photo and grows the ground back over them. Pure sums, no page: it runs as a background worker.
//
// Pictures are flat RGBA arrays. A mask is one byte per pixel, 1 where something has to go.

const PATCH = 3; // patches are 7 × 7 pixels
const MARGIN = 130; // how far around the hole to look for ground to copy

/* ---------- colour ---------- */

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

// Lightness, green to red, blue to yellow: distances here match what the eye sees.
function lab(data, i) {
  const [r, g, b] = [LINEAR[data[i]], LINEAR[data[i + 1]], LINEAR[data[i + 2]]];
  const x = Math.cbrt((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505 + 1e-6);
  const y = Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b + 1e-6);
  const z = Math.cbrt((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089 + 1e-6);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const apart = (p, q, light = 1) => Math.hypot((p[0] - q[0]) * light, p[1] - q[1], p[2] - q[2]);
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
const middle = (colours) => [0, 1, 2].map((k) => median(colours.map((c) => c[k])));

/* ---------- masks ---------- */

// Grows a mask by `by` pixels (or shrinks it, if negative) with a round brush.
function grow(mask, W, H, by) {
  const want = by > 0 ? 1 : 0;
  const reach = Math.abs(by);
  const out = mask.slice();
  const disc = [];
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (x * x + y * y <= reach * reach + 0.5) disc.push([x, y]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!!mask[i] !== !!want) continue;
      // Only the rim matters.
      if (x > 0 && x < W - 1 && y > 0 && y < H - 1 && !!mask[i - 1] === !!want && !!mask[i + 1] === !!want && !!mask[i - W] === !!want && !!mask[i + W] === !!want) continue;
      for (const [dx, dy] of disc) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H) out[(y + dy) * W + x + dx] = want;
    }
  }
  return out;
}

function boxOf(mask, W, H) {
  let [l, t, r, b, count] = [W, H, -1, -1, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { count++; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  return { l, t, r, b, count };
}

// The connected area around a point where `ok(i)` holds. Gives up, returning null, beyond `limit` pixels.
function flood(W, H, start, ok, limit) {
  const mask = new Uint8Array(W * H);
  const stack = [...start];
  let count = 0;
  for (const i of stack) mask[i] = 1;
  while (stack.length) {
    const i = stack.pop();
    if (++count > limit) return null;
    const x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j >= 0 && j < W * H && !mask[j] && ok(j)) { mask[j] = 1; stack.push(j); }
    }
  }
  return mask;
}

// Finds something of one plain colour, such as a card or a die, from one click on it. Returns null if its edge cannot be made out.
function findPlain(data, W, H, px, py) {
  const cache = new Array(W * H);
  const at = (i) => (cache[i] ||= lab(data, i * 4));
  const limit = W * H * 0.06;
  // The click may have landed on the print, so go by the lighter half of the spots nearby.
  const spots = [];
  for (let y = Math.max(0, py - 4); y <= Math.min(H - 1, py + 4); y++) for (let x = Math.max(0, px - 4); x <= Math.min(W - 1, px + 4); x++) spots.push(y * W + x);
  spots.sort((i, j) => at(j)[0] - at(i)[0]);
  const light = spots.slice(0, spots.length >> 1);
  const seed = middle(light.map(at));

  // First the part that clearly matches, then compare every pixel with both the card and the many colours around it.
  const first = flood(W, H, light.filter((i) => apart(at(i), seed) < 8), (i) => apart(at(i), seed) < 13, limit);
  if (!first) return null;
  const inside = []; let around = [];
  const wide = grow(first, W, H, 34); const near = grow(first, W, H, 7);
  for (let i = 0; i < W * H; i++) if (first[i]) inside.push(at(i)); else if (wide[i] && !near[i]) around.push(at(i));
  if (!inside.length) return null;
  const card = middle(inside);
  around = around.filter((c) => apart(c, card) > 13);
  around = around.filter((_, i) => i % Math.ceil(around.length / 90) === 0);
  if (around.length < 10) return null;
  // Something light and nearly colourless is paper (which often photographs a little blue).
  const tint = Math.hypot(card[1], card[2]);
  const ground = middle(around);
  const paper = !(card[0] < 45 || card[0] < ground[0] + 14 || tint > 22 || card[2] > Math.max(5, ground[2] * 0.5));
  const rank = Math.floor(around.length / 12);
  const toGround = (c) => around.map((g) => apart(g, c)).sort((m, n) => m - n)[rank];
  const starts = [];
  for (let i = 0; i < W * H; i++) if (first[i]) starts.push(i);
  let mask = flood(W, H, starts, (i) => { const d = apart(at(i), card); return d < 34 && (d < 8 || d < toGround(at(i)) * 0.8); }, limit);
  if (!mask) return null;
  mask = grow(grow(mask, W, H, 5), W, H, -5); // covers the print
  const size = Math.max(W, H);
  mask = withShadow(grow(mask, W, H, Math.max(3, Math.round(size / 250))), at, W, H, Math.max(6, Math.round(size / 110))); // and the soft edge
  return { mask, paper };
}

// Adds the thin shadow beside a card. Dark patches that carry on past it are models, and are left alone.
function withShadow(mask, at, W, H, reach) {
  const band = grow(mask, W, H, reach); const beyond = grow(mask, W, H, reach * 2);
  const around = [];
  for (let i = 0; i < W * H; i++) if (beyond[i] && !band[i]) around.push(at(i));
  if (!around.length) return mask;
  const ground = middle(around);
  const dark = (i) => at(i)[0] < ground[0] - 9;
  const out = mask.slice(); const seen = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (seen[i] || mask[i] || !band[i] || !dark(i)) continue;
    const part = [i]; let [thin, touching] = [true, false];
    seen[i] = 1;
    for (let n = 0; n < part.length; n++) {
      const j = part[n]; const x = j % W;
      for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, j - W, j + W]) {
        if (k < 0 || k >= W * H || seen[k]) continue;
        if (mask[k]) { touching = true; continue; }
        if (!dark(k)) continue;
        if (!band[k]) { thin = false; continue; }
        seen[k] = 1; part.push(k);
      }
    }
    if (thin && touching) for (const j of part) out[j] = 1;
  }
  return grow(out, W, H, 1);
}

// Finds whatever is at a click: a card, a die, a tape measure, a tree, a unit. Returns null if the click is on the
// ground itself, or if the thing runs on too far to be sure where it ends.
export function find(data, W, H, px, py) {
  const R = Math.round(Math.max(W, H) * 0.2);
  const [x0, y0] = [Math.max(0, px - R), Math.max(0, py - R)];
  const [w, h] = [Math.min(W, px + R + 1) - x0, Math.min(H, py + R + 1) - y0];
  const part = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) part.set(data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
  const ground = findGround(part, new Uint8Array(w * h), w, h);
  const onGround = (i) => { const [x, y] = [i % W - x0, ((i / W) | 0) - y0]; return x < 0 || y < 0 || x >= w || y >= h ? null : ground[y * w + x]; };

  // One plain colour is the surest sign, as long as it is not just a detail on a model.
  const plain = findPlain(data, W, H, px, py);
  let one = null; let size = 0;
  if (plain) {
    const { mask, paper } = plain;
    const [inner, outer] = [grow(mask, W, H, 3), grow(mask, W, H, 8)];
    let [rim, open, all, bare] = [0, 0, 0, 0];
    for (let i = 0; i < W * H; i++) {
      if (!outer[i]) continue;
      const g = onGround(i);
      if (g === null) continue;
      if (mask[i]) { all++; bare += g; } else if (!inner[i]) { rim++; open += g; }
    }
    if (bare < all * 0.35 && (open > rim * 0.4 || (paper && isStrip(mask, W, H)))) { one = mask; size = all; }
    if (one && paper) return one;
  }

  const core = grow(ground.map((v) => (v ? 0 : 1)), w, h, -3); // things that only just touch come apart
  const [cx, cy] = [px - x0, py - y0];
  const starts = [];
  for (let y = Math.max(0, cy - 5); y <= Math.min(h - 1, cy + 5); y++) for (let x = Math.max(0, cx - 5); x <= Math.min(w - 1, cx + 5); x++) if (core[y * w + x]) starts.push(y * w + x);
  if (starts.length < 12) return one;
  let thing = flood(w, h, starts, (i) => core[i], w * h * 0.35);
  if (!thing) return one;
  // Running off the edge of the part looked at means the end was not found, unless the photo ends there too.
  const box = boxOf(thing, w, h);
  if ((box.l <= 3 && x0 > 0) || (box.t <= 3 && y0 > 0) || (box.r >= w - 4 && x0 + w < W) || (box.b >= h - 4 && y0 + h < H)) return one;
  thing = solid(grow(grow(thing, w, h, 9), w, h, -4), w, h); // closes gaps, and covers the soft edge
  // A die has a shaded side as well. If there is much more to it than that, it is only touching something else.
  if (one && thing.reduce((a, b) => a + b, 0) > size * 3) return one;
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) mask.set(thing.subarray(y * w, (y + 1) * w), (y0 + y) * W + x0);
  return mask;
}

// Fills in any holes in a mask.
function solid(mask, W, H) {
  const rim = [];
  for (let i = 0; i < W * H; i++) if (!mask[i] && (i < W || i >= W * (H - 1) || i % W === 0 || i % W === W - 1)) rim.push(i);
  const outside = flood(W, H, rim, (i) => !mask[i], Infinity);
  return outside.map((v) => (v ? 0 : 1));
}

// Whether a mask is long and narrow, like a movement strip.
function isStrip(mask, W, H) {
  let [n, sx, sy, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { n++; sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y; }
  const [a, b, c] = [xx / n - (sx / n) ** 2, yy / n - (sy / n) ** 2, xy / n - (sx * sy) / (n * n)];
  const root = Math.hypot(a - b, 2 * c);
  return a + b + root > (a + b - root) * 7; // about two and a half times as long as it is wide
}

/* ---------- which pixels are ground ---------- */

// Models, bases, trees and other cards must not be copied into the hole.
function findGround(img, hole, W, H) {
  const all = Array.from({ length: W * H }, (_, i) => lab(img, i * 4));
  const soft = all.map((c, i) => { // smoothed a little, so the texture itself is not mistaken for objects
    const [x, y] = [i % W, (i / W) | 0];
    let [l, a, b, k] = [0, 0, 0, 0];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
      const j = i + dy * W + dx;
      if (hole[j]) continue;
      l += all[j][0]; a += all[j][1]; b += all[j][2]; k++;
    }
    return k ? [l / k, a / k, b / k] : c;
  });
  const ring = []; const wide = [];
  const near = grow(hole, W, H, 14);
  for (let i = 0; i < W * H; i++) if (!hole[i]) (near[i] ? ring : wide).push(soft[i]);
  const some = (list, n) => list.filter((_, i) => i % Math.ceil(list.length / n) === 0);
  const w = some(wide, 700);
  const r = ring.length ? some(ring, 260) : w;
  const crowd = (list, c) => list.reduce((sum, o) => sum + Math.exp(-((apart(o, c, 0.6) / 9) ** 2)), 1);
  // Ground is the colour there is most of, both right beside the hole and further out.
  let best = { score: -1, colour: [50, 0, 20] };
  for (const c of r) { const score = crowd(r, c) * crowd(w, c); if (score > best.score) best = { score, colour: c }; }
  // Grass runs from light to dark, so its hue counts for more than its brightness. Models are busier than grass.
  const ground = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) ground[i] = !hole[i] && apart(soft[i], best.colour, 0.38) < 15 && apart(all[i], soft[i]) < 17 ? 1 : 0;
  // Specks of ground-coloured pixels inside a model do not count.
  return grow(grow(ground, W, H, 2), W, H, -4).map((v, i) => (v && !hole[i] ? 1 : 0));
}

/* ---------- filling ---------- */

// Half-size copy. A pixel is a hole if any part of it was, and ground only if all of it was.
function halve({ img, hole, ground, W, H }) {
  const [w, h] = [W >> 1, H >> 1];
  const out = { img: new Float32Array(w * h * 3), hole: new Uint8Array(w * h), ground: new Uint8Array(w * h), W: w, H: h };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * w + x;
    const from = [0, 1, W, W + 1].map((d) => y * 2 * W + x * 2 + d);
    out.hole[o] = from.some((i) => hole[i]) ? 1 : 0;
    out.ground[o] = from.every((i) => ground[i]) ? 1 : 0;
    for (let k = 0; k < 3; k++) out.img[o * 3 + k] = from.reduce((s, i) => s + img[i * 3 + k], 0) / 4;
  }
  return out;
}

// A smooth first guess: colours flow in from the ground at the rim, never from a model standing beside it.
function smoothGuess({ img, hole, ground, W, H }) {
  const known = ground.slice();
  let todo = [];
  for (let i = 0; i < W * H; i++) if (hole[i]) todo.push(i);
  while (todo.length) {
    const next = []; const done = [];
    for (const i of todo) {
      const [x, y] = [i % W, (i / W) | 0];
      const sum = [0, 0, 0]; let n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H) continue;
        const j = i + dy * W + dx;
        if (known[j]) { n++; for (let k = 0; k < 3; k++) sum[k] += img[j * 3 + k]; }
      }
      if (n) done.push([i, sum.map((v) => v / n)]); else next.push(i);
    }
    if (!done.length) break;
    for (const [i, c] of done) { known[i] = 1; img.set(c, i * 3); }
    todo = next;
  }
  // Even it out.
  const holes = [];
  for (let i = 0; i < W * H; i++) if (hole[i]) holes.push(i);
  for (let pass = 0; pass < 60; pass++) for (const i of holes) for (let k = 0; k < 3; k++) {
    let [s, n] = [0, 0];
    for (const j of [i - 1, i + 1, i - W, i + W]) if (j >= 0 && j < W * H && (hole[j] || ground[j])) { s += img[j * 3 + k]; n++; }
    if (n) img[i * 3 + k] = s / n;
  }
}

// Repeatedly finds, for every patch touching the hole, the most similar patch of ground, and rebuilds the hole from them.
function matchLevel(level, field, random, rounds, sharp) {
  const { img, hole, ground, W, H } = level;
  const P = PATCH;
  const usable = new Uint8Array(W * H); // centres of patches that are ground all over
  const sum = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sum[(y + 1) * (W + 1) + x + 1] = ground[y * W + x] + sum[y * (W + 1) + x + 1] + sum[(y + 1) * (W + 1) + x] - sum[y * (W + 1) + x];
  const sources = [];
  for (let y = P; y < H - P; y++) for (let x = P; x < W - P; x++) {
    const n = sum[(y + P + 1) * (W + 1) + x + P + 1] - sum[(y - P) * (W + 1) + x + P + 1] - sum[(y + P + 1) * (W + 1) + x - P] + sum[(y - P) * (W + 1) + x - P];
    if (n === (2 * P + 1) ** 2) { usable[y * W + x] = 1; sources.push(y * W + x); }
  }
  if (sources.length < 30) return null;

  const targets = [];
  const near = grow(hole, W, H, P);
  for (let y = P; y < H - P; y++) for (let x = P; x < W - P; x++) if (near[y * W + x]) targets.push(y * W + x);
  const best = new Int32Array(W * H).fill(-1);
  const cost = new Float32Array(W * H).fill(Infinity);
  const offsets = [];
  for (let dy = -P; dy <= P; dy++) for (let dx = -P; dx <= P; dx++) offsets.push(dy * W + dx);

  // Known ground counts most. Models beside the hole are ignored, so they are neither matched nor continued.
  const weight = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) weight[i] = hole[i] ? 1 : ground[i] ? 3 : 0;
  const compare = (t, s, stop) => {
    let total = 0;
    for (let n = 0; n < offsets.length; n++) {
      const a = t + offsets[n]; const w = weight[a];
      if (!w) continue;
      const b = s + offsets[n];
      const [r, g, u] = [img[a * 3] - img[b * 3], img[a * 3 + 1] - img[b * 3 + 1], img[a * 3 + 2] - img[b * 3 + 2]];
      total += w * (r * r + g * g + u * u);
      if (total >= stop) return total;
    }
    return total;
  };
  const attempt = (t, s) => {
    if (s < 0 || s >= W * H || !usable[s] || s === best[t]) return;
    const d = compare(t, s, cost[t]);
    if (d < cost[t]) { cost[t] = d; best[t] = s; }
  };
  const any = () => sources[(random() * sources.length) | 0];

  for (const t of targets) { // start from the coarser answer, if there is one
    const s = field ? field(t % W, (t / W) | 0) : -1;
    best[t] = s >= 0 && usable[s] ? s : any();
  }
  for (let round = 0; round < rounds; round++) {
    for (const t of targets) cost[t] = compare(t, best[t], Infinity);
    for (let pass = 0; pass < 4; pass++) {
      const step = pass % 2 ? -1 : 1;
      for (let n = step > 0 ? 0 : targets.length - 1; n >= 0 && n < targets.length; n += step) {
        const t = targets[n];
        if (best[t - step] >= 0) attempt(t, best[t - step] + step);
        if (best[t - step * W] >= 0) attempt(t, best[t - step * W] + step * W);
        attempt(t, any());
        for (let reach = Math.max(W, H) >> 1; reach > 1; reach >>= 1) {
          const [x, y] = [best[t] % W, (best[t] / W) | 0];
          const nx = x + Math.round((random() * 2 - 1) * reach);
          const ny = y + Math.round((random() * 2 - 1) * reach);
          if (nx >= P && nx < W - P && ny >= P && ny < H - P) attempt(t, ny * W + nx);
        }
      }
    }
    const last = sharp && round === rounds - 1;
    const total = new Float32Array(W * H * 3); const votes = new Float32Array(W * H);
    const typical = Math.max(1, median(targets.map((t) => cost[t])));
    for (const t of targets) {
      const v = Math.exp(-cost[t] / typical);
      for (let n = 0; n < offsets.length; n++) {
        const a = t + offsets[n];
        if (!hole[a]) continue;
        const b = best[t] + offsets[n];
        // Averaging many patches blurs the grass, so the last time each pixel listens mostly to its own patch.
        const w = last ? v * (offsets[n] === 0 ? 1 : 0.0005) : v;
        votes[a] += w;
        for (let k = 0; k < 3; k++) total[a * 3 + k] += w * img[b * 3 + k];
      }
    }
    for (let i = 0; i < W * H; i++) if (hole[i] && votes[i] > 0) for (let k = 0; k < 3; k++) img[i * 3 + k] = total[i * 3 + k] / votes[i];
  }
  return best;
}

// Nudges the filled part so its brightness meets the real ground at the rim.
function blendRim(img, guess, hole, W, H) {
  const blur = (src) => {
    let from = src;
    const R = 6;
    for (const [step, along] of [[1, 0], [W, 1]]) {
      const out = new Float32Array(W * H * 3);
      for (let i = 0; i < W * H; i++) {
        if (!hole[i] && along) continue;
        const pos = along ? (i / W) | 0 : i % W; const len = along ? H : W;
        const s = [0, 0, 0]; let n = 0;
        for (let d = -R; d <= R; d++) {
          if (pos + d < 0 || pos + d >= len || !hole[i + d * step]) continue;
          n++; for (let k = 0; k < 3; k++) s[k] += from[(i + d * step) * 3 + k];
        }
        if (n) for (let k = 0; k < 3; k++) out[i * 3 + k] = s[k] / n;
      }
      from = out;
    }
    return from;
  };
  const [have, want] = [blur(img), blur(guess)];
  for (let i = 0; i < W * H * 3; i++) if (hole[(i / 3) | 0]) img[i] += (want[i] - have[i]) * 0.8;
}

// Covers the masked part of the picture. Returns the changed rectangle as { x, y, w, h, data }.
export function fill(data, W, H, mask) {
  const box = boxOf(mask, W, H);
  if (!box.count) return null;
  const x0 = Math.max(0, box.l - MARGIN); const y0 = Math.max(0, box.t - MARGIN);
  const w = Math.min(W, box.r + MARGIN + 1) - x0; const h = Math.min(H, box.b + MARGIN + 1) - y0;
  const rgba = new Uint8ClampedArray(w * h * 4); const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    rgba.set(data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + w) * 4), y * w * 4);
    hole.set(mask.subarray((y0 + y) * W + x0, (y0 + y) * W + x0 + w), y * w);
  }
  let ground = findGround(rgba, hole, w, h);
  if (ground.reduce((a, b) => a + b, 0) < 600) ground = hole.map((v) => (v ? 0 : 1)); // nothing stands out: use everything
  const img = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) img[i * 3 + k] = rgba[i * 4 + k];

  const levels = [{ img, hole, ground, W: w, H: h }];
  while (levels.length < 4 && Math.min(levels.at(-1).W, levels.at(-1).H) > 60) levels.push(halve(levels.at(-1)));
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; // the same photo always gives the same result
  smoothGuess(levels[0]);
  const guess = levels[0].img.slice();
  let found = null; let coarse = null;
  for (let n = levels.length - 1; n >= 0; n--) {
    const level = levels[n];
    if (n) smoothGuess(level);
    const prev = found; const small = coarse;
    const field = prev && ((x, y) => {
      const i = Math.min(small.H - 1, y >> 1) * small.W + Math.min(small.W - 1, x >> 1);
      const s = prev[i];
      return s < 0 ? -1 : (((s / small.W) | 0) * 2 + (y & 1)) * level.W + (s % small.W) * 2 + (x & 1);
    });
    if (prev) { // begin with the coarser picture, enlarged through its matches
      for (let y = 0; y < level.H; y++) for (let x = 0; x < level.W; x++) {
        if (!level.hole[y * level.W + x]) continue;
        const s = field(x, y);
        if (s >= 0) for (let k = 0; k < 3; k++) level.img[(y * level.W + x) * 3 + k] = level.img[s * 3 + k];
      }
    }
    const result = matchLevel(level, field, random, n ? 5 : 3, n === 0);
    if (result) { found = result; coarse = level; }
  }
  if (found) blendRim(img, guess, hole, w, h);

  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < w * h; i++) {
    if (!hole[i]) continue;
    const [x, y] = [i % w, (i / w) | 0];
    let kept = 0; // soften the very edge
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && !hole[(y + dy) * w + x + dx]) kept++;
    const share = kept ? 0.7 : 1;
    for (let k = 0; k < 3; k++) out[i * 4 + k] = img[i * 3 + k] * share + rgba[i * 4 + k] * (1 - share);
  }
  return { x: x0, y: y0, w, h, data: out };
}

/* ---------- worker ---------- */

if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = ({ data: { data, W, H, mask, click } }) => {
    try {
      const area = mask || find(data, W, H, click.x, click.y);
      const patch = area && fill(data, W, H, area);
      self.postMessage({ patch }, patch ? [patch.data.buffer] : []);
    } catch (err) { self.postMessage({ error: err.message }); }
  };
}
