// ArcaneSeal seal: an engraved emblem drawn from a note's ID.
//
// The picture is derived from SHA-256 over a fixed label plus the 16-byte ID,
// never from the ID bytes themselves. Anyone who knows an ID can use up a
// note's ten password tries, so a screenshot of a seal must not give the ID
// away. The hash is one way, and the seal shows far fewer bits than the hash
// holds.
//
// createSeal(svg, options), at the end, draws a seal into an <svg> and moves it
// between states. sealDigest and sealGeometry are exported for the tests.
//
// Same bytes, same seal: every choice is integer math on the hash, there is
// no Math.random and no clock, and coordinates are rounded to 1/20 of a
// design unit (the outer rim is at 96 units). Sines and cosines can differ in
// the last bit between browsers, which is far below that rounding.
//
// Geometry rules that keep the generator away from loaded symbols: every curve
// is a circle, an arc, a radial tick or a wave confined between two arcs. No
// chord ever joins two points of a ring, so star polygons such as {5/2} and
// {6/2} cannot appear. Equal offset circles are only drawn as a set of four,
// and crescents never come in threes.

const LABEL = 'arcaneseal/seal/v1';
const TAU = Math.PI * 2;
const TOP = -Math.PI / 2;
const S = 20; // output units per design unit; paths hold integers only
const HALF = 110; // half the view box, in design units (the outer rim is at 96)
const VIEW = HALF * S;
const SVG_NS = 'http://www.w3.org/2000/svg';

const SEAL_STATES = ['draft', 'sealing', 'sealed', 'opening', 'opened', 'gone'];
const SEAL_VIEWBOX = `${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`;

// Fixed radii, in design units.
const RIM = 96; // outer rim of the bezel
const RIM_IN = 86.5; // inner rim of the bezel
const FIELD = 82.4; // outer edge of the open field
const MONO = 36; // the monogram fits a circle of this radius
const APEX_Y = -0.92 * MONO;

// ---------------------------------------------------------------- hashing

export async function sealDigest(idBytes) {
  const id = idBytes instanceof Uint8Array ? idBytes : new Uint8Array(idBytes);
  const label = new TextEncoder().encode(LABEL);
  const data = new Uint8Array(label.length + 1 + id.length);
  data.set(label, 0);
  data.set(id, label.length + 1); // one zero byte separates label and ID
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

// sfc32 seeded from all 32 digest bytes. Integer math only, so every machine
// makes the same choices.
function makeRng(d) {
  const w = (i) => (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;
  let a = w(0) ^ w(16);
  let b = w(4) ^ w(20);
  let c = w(8) ^ w(24);
  let e = w(12) ^ w(28);
  const next = () => {
    const t = (((a + b) | 0) + e) | 0;
    e = (e + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 16; i++) next();
  const int = (n) => Math.floor((next() / 4294967296) * n);
  return {
    int,
    pick: (list) => list[int(list.length)],
    range: (lo, hi) => lo + ((hi - lo) * next()) / 4294967296,
    chance: (percent) => int(100) < percent,
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- structure

// Circle through the two tips (rTip, +-half) and the point (far, 0) on the
// axis, in a frame whose x axis is the passage's center line.
function tipCircle(rTip, half, far) {
  const xt = rTip * Math.cos(half);
  const yt = rTip * Math.sin(half);
  const x0 = (far * far - rTip * rTip) / (2 * (far - xt));
  return { x0, r: far - x0, a: Math.atan2(yt, xt - x0) };
}

// A passage is the region between an inner and an outer arc. Both arcs run
// clockwise from one tip to the other. A lune is a crescent: two circles
// that meet at its tips.
function lune(alpha, rTip, half, farIn, farOut) {
  const mk = (far) => {
    const c = tipCircle(rTip, half, far);
    return { cx: c.x0 * Math.cos(alpha), cy: c.x0 * Math.sin(alpha), r: c.r, a0: alpha - c.a, a1: alpha + c.a, d: c.x0 };
  };
  return { alpha, inner: mk(farIn), outer: mk(farOut), taper: 0, thick: farOut - farIn, tips: [[rTip, alpha - half], [rTip, alpha + half]] };
}

// A band is a stretch of a ring, with square or pointed ends. Its anchors sit
// just clear of square ends and on the points of pointed ones.
function band(alpha, half, rin, rout, pointed) {
  const mk = (r) => ({ cx: 0, cy: 0, r, a0: alpha - half, a1: alpha + half, d: 0 });
  const mid = (rin + rout) / 2;
  const clear = pointed ? 0 : 3.6 / mid;
  return { alpha, inner: mk(rin), outer: mk(rout), taper: pointed ? 0.17 : 0, thick: rout - rin, tips: [[mid, alpha - half - clear], [mid, alpha + half + clear]] };
}

function planFill(g, kinds, length, thick, budget) {
  const kind = thick < 5 ? g.pick(kinds.includes('contour') ? ['contour', 'rays'] : ['rays', 'eyes']) : g.pick(kinds);
  const fill = { kind, length };
  if (kind === 'lattice') {
    fill.n = Math.max(1.5, Math.round((length / (g.range(1.15, 2) * thick)) * 2) / 2);
    fill.K = clamp(Math.round(budget / fill.n), 4, 14);
  } else if (kind === 'eyes') {
    fill.n = Math.max(1, Math.round(length / (g.range(2, 3.2) * thick)) / 2);
    fill.J = clamp(Math.round(budget / fill.n / 2), 1, 8);
  } else if (kind === 'pillows') {
    fill.lobes = Math.max(1, Math.round(length / (g.range(2.4, 3.8) * thick)));
    fill.n = fill.lobes * g.pick([2, 3, 4]);
    fill.K = clamp(Math.round(budget / fill.n), 4, 10);
  } else if (kind === 'contour') {
    fill.J = clamp(Math.round(thick / g.range(0.7, 1.15)), 3, 22);
    fill.gamma = g.pick([0.7, 1, 1.5]);
  } else {
    fill.N = Math.max(8, Math.round(length / g.range(0.85, 1.35)));
    fill.alt = g.int(2);
  }
  return fill;
}

function sealParams(digest) {
  const g = makeRng(digest);
  const coreR = 41 + g.int(6);
  const fi = coreR + 3.2;
  const depth = FIELD - fi;

  const kind = g.chance(44) ? 'crescents' : 'arcs';
  const k = kind === 'crescents' ? g.pick([2, 4, 4, 4, 5, 5]) : g.pick([1, 2, 2, 3, 3, 4, 5, 6]);
  const hasSecond = g.chance(46);
  const place = g.pick(hasSecond ? ['outer', 'inner'] : ['outer', 'inner', 'mid']);
  const wp = kind === 'crescents' ? depth * g.range(0.46, 0.62) : g.range(8.5, 13.5);
  const ws = g.range(4.4, 6.4);
  let rin;
  if (place === 'outer') rin = FIELD - wp;
  else if (place === 'inner') rin = fi + 2;
  else rin = fi + (depth - wp) / 2;
  const rout = rin + wp;
  let alpha0 = TOP + (k > 1 && g.int(2) ? Math.PI / k : 0);

  // Primary passages: the dense guilloche of this seal.
  const primary = { kind, k, rin, rout, list: [], rails: [] };
  if (kind === 'crescents') {
    // Crescents hang inward from the outer rail, tips on the rail. They come
    // in sets of 2, 4 or 5, never 3: three of them close into a triangle
    // around the monogram. A pair sits left and right and never touches, so
    // it cannot close into an eye.
    if (k === 2) alpha0 = 0;
    const half = (Math.PI / k) * (k === 2 ? g.pick([0.5, 0.62, 0.74]) : g.pick([0.74, 0.88, 1]));
    const farIn = rout - Math.min(wp, g.range(0.5, 0.8) * rout * (1 - Math.cos(half)));
    primary.shape = half * k > 3.1 ? 'joined' : 'apart';
    for (let i = 0; i < k; i++) primary.list.push(lune(alpha0 + (i * TAU) / k, rout, half, farIn, rout));
    primary.rails.push(rout);
  } else {
    const pointed = g.int(3) === 0;
    const sector = TAU / k;
    const uneven = k === 2 && g.int(2) === 0;
    primary.shape = pointed ? 'point' : 'square';
    const cover = k === 1 ? g.range(0.62, 0.86) : g.range(0.5, 0.76);
    for (let i = 0; i < k; i++) {
      let half = (sector * cover) / 2;
      if (uneven) half = i === 0 ? g.range(1.7, 2.1) : g.range(0.3, 0.5);
      primary.list.push(band(alpha0 + i * sector, half, rin, rout, pointed));
    }
    if (g.chance(42)) primary.rails.push(rin, rout);
  }
  const first = primary.list[0];
  const length = (first.outer.a1 - first.outer.a0) * first.outer.r;
  const kinds = kind === 'crescents' ? ['lattice', 'lattice', 'lattice', 'eyes', 'pillows', 'contour', 'contour', 'rays'] : ['lattice', 'lattice', 'eyes', 'pillows', 'rays'];
  primary.fill = planFill(g, kinds, length, first.thick, 480 / primary.list.length);

  // Secondary feature, on the other side of the field.
  let second = null;
  if (hasSecond) {
    const r0 = place === 'outer' ? fi + 1.6 : FIELD - ws - 0.4;
    const r1 = r0 + ws;
    const sk = g.pick(['band', 'beads', 'track', 'arcs']);
    second = { kind: sk, rin: r0, rout: r1, list: [] };
    if (sk === 'band') {
      second.list.push(band(TOP + Math.PI, Math.PI, r0, r1, false));
      second.fill = { kind: g.pick(['lattice', 'eyes']) };
      const n = Math.round((TAU * ((r0 + r1) / 2)) / (g.range(2, 3.2) * ws) / 2) * 2;
      second.fill.n = second.fill.kind === 'eyes' ? n / 2 : n;
      second.fill.K = g.pick([2, 3, 4]);
      second.fill.J = 2;
    } else if (sk === 'arcs') {
      const k2 = g.pick([2, 3, 4, 6, 8].filter((v) => v !== k));
      const half = (TAU / k2) * g.range(0.26, 0.36);
      const offset = TOP + (g.int(2) ? Math.PI / k2 : 0);
      for (let i = 0; i < k2; i++) second.list.push(band(offset + (i * TAU) / k2, half, r0, r1, false));
      second.fill = planFill(g, ['rays', 'lattice', 'eyes'], 2 * half * r1, ws, 220 / k2);
    } else if (sk === 'beads') {
      second.count = Math.round((TAU * (r0 + r1)) / 2 / g.range(2.6, 3.6) / 4) * 4;
    } else {
      second.count = g.pick([60, 72, 96, 120]);
    }
  }

  // Hairline figure behind the passages: nothing, an eccentric family of
  // circles that touch the edge of the field at one point, or four equal
  // circles set around the middle. Offset circles are only ever drawn as that
  // set of four, never as 2, 3, 5 or 6.
  const figureKind = g.pick(['none', 'none', 'none', 'eccentric', 'eccentric', 'quad', 'quad']);
  const eccentric = figureKind === 'eccentric' ? { dir: g.int(4), count: 2 + g.int(3), step: g.range(0.11, 0.16) } : null;
  const quad = figureKind === 'quad' ? { rho: FIELD * g.range(0.4, 0.5), inset: g.range(0, 5), turn: g.int(2) } : null;
  const taken = [[rin, rout]];
  if (second) taken.push([second.rin, second.rout]);
  taken.sort((p, q) => p[0] - q[0]);
  let widest = null;
  let cursor = fi;
  for (const [a, b] of [...taken, [FIELD, FIELD]]) {
    if (a - cursor > 8 && (!widest || a - cursor > widest[1] - widest[0])) widest = [cursor, a];
    cursor = b;
  }
  const rings = [];
  if (widest && figureKind === 'none') rings.push({ r: (widest[0] + widest[1]) / 2, look: g.pick(['dots', 'dash', 'dash', 'hair']), parts: g.pick([2, 3, 4, 6]), gap: g.range(0.14, 0.32) });

  const mainSpokes = (kind === 'arcs' && k <= 2) || k % 2 === 0 ? (g.int(4) ? 4 : 2) : 2;
  const minorSpokes = k >= 3 ? (g.int(2) ? k : 2 * k) : 8;

  // Graduations: every tick, every fifth one longer, and long majors.
  const ticks = g.pick([180, 240, 300, 360]);
  const bezel = {
    look: g.pick(['classic', 'rail', 'fringe', 'sectors']),
    ticks,
    major: ticks === 180 ? g.pick([15, 45]) : ticks === 240 ? g.pick([10, 20]) : ticks === 300 ? g.pick([25, 75]) : g.pick([15, 30]),
    sectors: g.pick([4, 6, 8]),
  };

  const core = { r: coreR, ring: g.pick(['double', 'track', 'pearls']), ticks: g.pick([48, 60, 72]) };

  return { coreR, place, alpha0, primary, second, eccentric, quad, rings, mainSpokes, minorSpokes, bezel, core };
}

// ---------------------------------------------------------------- path pen

// Builds a path with integer coordinates. After the first point of a subpath
// every coordinate is relative to the pen's own rounded position, so rounding
// never accumulates.
function makePen() {
  const out = [];
  let cx = 0;
  let cy = 0;
  const q = (v) => Math.round(v * S);
  const rel = (list) => {
    let s = '';
    for (let i = 0; i < list.length; i++) s += (i && list[i] >= 0 ? ' ' : '') + list[i];
    return s;
  };
  const pen = {
    move(x, y) {
      cx = q(x);
      cy = q(y);
      out.push('M' + rel([cx, cy]));
    },
    line(x, y) {
      const nx = q(x);
      const ny = q(y);
      out.push('l' + rel([nx - cx, ny - cy]));
      cx = nx;
      cy = ny;
    },
    curve(x1, y1, x2, y2, x, y) {
      const nx = q(x);
      const ny = q(y);
      out.push('c' + rel([q(x1) - cx, q(y1) - cy, q(x2) - cx, q(y2) - cy, nx - cx, ny - cy]));
      cx = nx;
      cy = ny;
    },
    smooth(x2, y2, x, y) {
      const nx = q(x);
      const ny = q(y);
      out.push('s' + rel([q(x2) - cx, q(y2) - cy, nx - cx, ny - cy]));
      cx = nx;
      cy = ny;
    },
    arc(r, large, sweep, x, y) {
      const nx = q(x);
      const ny = q(y);
      const rr = q(r);
      out.push('a' + rel([rr, rr, 0, large, sweep, nx - cx, ny - cy]));
      cx = nx;
      cy = ny;
    },
    dot(x, y) {
      pen.move(x, y);
      out.push('z');
    },
    close() {
      out.push('z');
    },
    // Full circle, starting at 12 o'clock and going clockwise.
    circle(x, y, r) {
      pen.move(x, y - r);
      pen.arc(r, 1, 1, x, y + r);
      pen.arc(r, 1, 1, x, y - r);
      out.push('z');
    },
    // Arc about (x, y) from angle a0 to a1, clockwise.
    arcOf(x, y, r, a0, a1, join) {
      const sx = x + r * Math.cos(a0);
      const sy = y + r * Math.sin(a0);
      if (join) pen.line(sx, sy);
      else pen.move(sx, sy);
      const span = a1 - a0;
      if (span > Math.PI) {
        const am = a0 + span / 2;
        pen.arc(r, 0, 1, x + r * Math.cos(am), y + r * Math.sin(am));
      }
      pen.arc(r, 0, 1, x + r * Math.cos(a1), y + r * Math.sin(a1));
    },
    arcBack(x, y, r, a1, a0) {
      pen.line(x + r * Math.cos(a1), y + r * Math.sin(a1));
      const span = a1 - a0;
      if (span > Math.PI) {
        const am = a0 + span / 2;
        pen.arc(r, 0, 0, x + r * Math.cos(am), y + r * Math.sin(am));
      }
      pen.arc(r, 0, 0, x + r * Math.cos(a0), y + r * Math.sin(a0));
    },
    polar(r, a) {
      pen.move(r * Math.cos(a), r * Math.sin(a));
    },
    tick(r0, r1, a) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      pen.move(r0 * c, r0 * s);
      pen.line(r1 * c, r1 * s);
    },
    // Diamond at polar (r, a): half height h along the radius, half width w across.
    diamond(r, a, h, w) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      const x = r * c;
      const y = r * s;
      pen.move(x + h * c, y + h * s);
      pen.line(x - w * s, y + w * c);
      pen.line(x - h * c, y - h * s);
      pen.line(x + w * s, y - w * c);
      out.push('z');
    },
    // Smooth curve through f(t) = [x, y, dx/dt, dy/dt], as cubic Hermite spans.
    strand(f, t0, t1, n, closed) {
      const h = (t1 - t0) / n;
      const k = h / 3;
      const a = f(t0);
      pen.move(a[0], a[1]);
      for (let i = 1; i <= n; i++) {
        const b = f(i === n && closed ? t0 : t0 + i * h);
        if (i === 1) pen.curve(a[0] + a[2] * k, a[1] + a[3] * k, b[0] - b[2] * k, b[1] - b[3] * k, b[0], b[1]);
        else pen.smooth(b[0] - b[2] * k, b[1] - b[3] * k, b[0], b[1]);
      }
      if (closed) out.push('z');
    },
    // The same, joined to the current point by a straight line.
    strandOn(f, t0, t1, n) {
      const h = (t1 - t0) / n;
      const k = h / 3;
      const a = f(t0);
      pen.line(a[0], a[1]);
      for (let i = 1; i <= n; i++) {
        const b = f(t0 + i * h);
        if (i === 1) pen.curve(a[0] + a[2] * k, a[1] + a[3] * k, b[0] - b[2] * k, b[1] - b[3] * k, b[0], b[1]);
        else pen.smooth(b[0] - b[2] * k, b[1] - b[3] * k, b[0], b[1]);
      }
    },
    get empty() {
      return out.length === 0;
    },
    toString() {
      return out.join('');
    },
  };
  return pen;
}

// ---------------------------------------------------------------- passages

function arcPoint(arc, u) {
  const span = arc.a1 - arc.a0;
  const a = arc.a0 + span * u;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [arc.cx + arc.r * c, arc.cy + arc.r * s, -arc.r * s * span, arc.r * c * span];
}

// Point of a passage at u along it and v across it (0 inner edge, 1 outer),
// with the derivative along u. v is given as [v, dv/du].
function passagePoint(p, u, v) {
  const pi = arcPoint(p.inner, u);
  const po = arcPoint(p.outer, u);
  let vv = v[0];
  let dv = v[1];
  if (p.taper) {
    const t = p.taper;
    const e = u < t ? u / t : u > 1 - t ? (1 - u) / t : 1;
    const de = u < t ? 1 / t : u > 1 - t ? -1 / t : 0;
    const k = Math.sin((Math.PI / 2) * e);
    const dk = Math.cos((Math.PI / 2) * e) * (Math.PI / 2) * de;
    dv = dv * k + (vv - 0.5) * dk;
    vv = 0.5 + (vv - 0.5) * k;
  }
  const ex = po[0] - pi[0];
  const ey = po[1] - pi[1];
  return [pi[0] + ex * vv, pi[1] + ey * vv, pi[2] + (po[2] - pi[2]) * vv + ex * dv, pi[3] + (po[3] - pi[3]) * vv + ey * dv];
}

const isRing = (p) => p.outer.a1 - p.outer.a0 >= TAU - 1e-9;
const passageLength = (p) => (p.outer.a1 - p.outer.a0) * p.outer.r;

function edgeSegments(p) {
  return Math.max(6, Math.ceil((p.outer.a1 - p.outer.a0) / 0.2));
}

// Outline of a passage as one closed shape. It serves as the stroked edge,
// as the ground-colored patch under the guilloche, and as flat tone at small
// sizes.
function passageOutline(pen, p) {
  if (isRing(p)) {
    pen.circle(0, 0, p.outer.r);
    pen.circle(0, 0, p.inner.r);
    return;
  }
  if (!p.taper) {
    pen.arcOf(p.outer.cx, p.outer.cy, p.outer.r, p.outer.a0, p.outer.a1, false);
    pen.arcBack(p.inner.cx, p.inner.cy, p.inner.r, p.inner.a1, p.inner.a0);
    pen.close();
    return;
  }
  const n = edgeSegments(p);
  pen.strand((u) => passagePoint(p, u, [1, 0]), 0, 1, n, false);
  pen.strandOn(
    (u) => {
      const b = passagePoint(p, 1 - u, [0, 0]);
      return [b[0], b[1], -b[2], -b[3]];
    },
    0,
    1,
    n,
  );
  pen.close();
}

function passageFill(pen, p, plan, detail) {
  const full = detail >= 3;
  // The plan was made for a passage of plan.length. Shorter passages of the
  // same set carry fewer repeats, at the same pitch.
  const ratio = plan.length ? passageLength(p) / plan.length : 1;
  const fill = plan;
  if (ratio < 0.98) {
    const half = (v) => Math.max(1, Math.round(v * ratio * 2) / 2);
    const lobes = plan.lobes ? Math.max(1, Math.round(plan.lobes * ratio)) : 0;
    return passageFill(pen, p, { ...plan, length: 0, n: plan.lobes ? lobes * (plan.n / plan.lobes) : plan.n ? half(plan.n) : 0, lobes, N: plan.N ? Math.max(4, Math.round(plan.N * ratio)) : 0 }, detail);
  }
  const wave = (v, n) => pen.strand((u) => passagePoint(p, u, v(u)), 0, 1, Math.max(4, Math.ceil(n * 4)), false);
  if (fill.kind === 'lattice') {
    const K = full ? fill.K : clamp(Math.round(fill.K * 0.45), 2, 5);
    for (let j = 0; j < K; j++) {
      const ph = (TAU * j) / K;
      wave((u) => {
        const x = TAU * fill.n * u + ph;
        return [0.5 + 0.5 * Math.sin(x), 0.5 * Math.cos(x) * TAU * fill.n];
      }, fill.n);
    }
  } else if (fill.kind === 'eyes') {
    const J = full ? fill.J : clamp(Math.round(fill.J * 0.45), 1, 3);
    for (let j = 0; j < J; j++) {
      const a = (j + 1) / J;
      for (const sign of [1, -1]) {
        wave((u) => {
          const x = TAU * fill.n * u;
          return [0.5 + 0.5 * sign * a * Math.sin(x), 0.5 * sign * a * Math.cos(x) * TAU * fill.n];
        }, fill.n);
      }
    }
  } else if (fill.kind === 'pillows') {
    const K = full ? fill.K : clamp(Math.round(fill.K * 0.45), 2, 4);
    const env = (u) => {
      const x = Math.PI * fill.lobes * u;
      const s = Math.sin(x);
      const a = Math.abs(s);
      const r = Math.sqrt(a);
      return [a * r, 1.5 * r * Math.cos(x) * Math.sign(s) * Math.PI * fill.lobes];
    };
    for (let j = 0; j < K; j++) {
      const ph = (TAU * j) / K;
      wave((u) => {
        const e = env(u);
        const x = TAU * fill.n * u + ph;
        return [0.5 + 0.5 * e[0] * Math.sin(x), 0.5 * (e[1] * Math.sin(x) + e[0] * Math.cos(x) * TAU * fill.n)];
      }, fill.n);
    }
    for (const sign of [1, -1]) {
      wave((u) => {
        const e = env(u);
        return [0.5 + 0.5 * sign * e[0], 0.5 * sign * e[1]];
      }, fill.lobes * 2);
    }
  } else if (fill.kind === 'contour') {
    const J = full ? fill.J : clamp(Math.min(Math.round(fill.J * 0.5), Math.floor(p.thick / 2.3)), 2, 7);
    const n = edgeSegments(p);
    for (let j = 0; j < J; j++) {
      const v = Math.pow((j + 1) / (J + 1), fill.gamma);
      pen.strand((u) => passagePoint(p, u, [v, 0]), 0, 1, n, false);
    }
  } else {
    const N = full ? fill.N : Math.max(4, Math.min(Math.round(fill.N * 0.5), Math.round(passageLength(p) / 2.7)));
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N;
      const short = fill.alt && i % 2 === 1;
      const a = passagePoint(p, u, [short ? 0.3 : 0.1, 0]);
      const b = passagePoint(p, u, [short ? 0.7 : 0.9, 0]);
      pen.move(a[0], a[1]);
      pen.line(b[0], b[1]);
    }
  }
}

function drawPassages(add, group, set, detail) {
  const outline = makePen();
  for (const p of set.list) passageOutline(outline, p);
  if (detail <= 1) {
    add(group, 'seal-tint', outline.toString());
    if (detail === 1) add(group, 'seal-line', outline.toString(), 'fine');
    return;
  }
  add(group, 'seal-knock', outline.toString());
  const woven = set.fill.kind === 'lattice' || set.fill.kind === 'eyes' || set.fill.kind === 'pillows';
  for (const p of set.list) {
    const pen = makePen();
    passageFill(pen, p, set.fill, detail);
    add(group, 'seal-line', pen.toString(), detail >= 3 && woven ? 'thin' : 'hair');
  }
  add(group, 'seal-line', outline.toString(), detail >= 3 ? 'med' : 'fine');
}

// Part of the circle (center at distance d along angle a, radius rho) that
// lies between the radii lo and hi from the middle of the seal.
function clippedCircle(pen, a, d, rho, lo, hi) {
  if (d < 1e-6) {
    if (rho > lo && rho < hi) pen.circle(0, 0, rho);
    return;
  }
  const q = (R) => (R * R - d * d - rho * rho) / (2 * d * rho);
  const qHi = q(hi);
  const qLo = q(lo);
  if (qLo >= 1 || qHi <= -1) return;
  const cx = d * Math.cos(a);
  const cy = d * Math.sin(a);
  const f0 = qHi >= 1 ? 0 : Math.acos(qHi);
  const f1 = qLo <= -1 ? Math.PI : Math.acos(qLo);
  if (f0 === 0 && f1 === Math.PI) pen.circle(cx, cy, rho);
  else if (f0 === 0) pen.arcOf(cx, cy, rho, a - f1, a + f1, false);
  else if (f1 === Math.PI) pen.arcOf(cx, cy, rho, a + f0, a + TAU - f0, false);
  else {
    pen.arcOf(cx, cy, rho, a + f0, a + f1, false);
    pen.arcOf(cx, cy, rho, a - f1, a - f0, false);
  }
}

function ringOfDots(pen, r, n, phase) {
  for (let i = 0; i < n; i++) {
    const a = TOP + (phase || 0) + (i / n) * TAU;
    pen.dot(r * Math.cos(a), r * Math.sin(a));
  }
}

// ---------------------------------------------------------------- the seal

function drawBezel(P, detail, add) {
  const b = P.bezel;
  const rim = makePen();
  rim.circle(0, 0, RIM);
  add('a', 'seal-line', rim.toString(), detail >= 3 ? 'heavy' : detail === 2 ? 'bold' : 'med');
  const inner = makePen();
  inner.circle(0, 0, RIM_IN);
  add('a', 'seal-line', inner.toString(), detail >= 3 ? 'bold' : detail === 2 ? 'med' : 'fine');
  if (detail === 0) return;

  // Three lengths of tick. Small sizes keep only the longer ones.
  const minor = makePen();
  const mid = makePen();
  const major = makePen();
  const sector = (i) => Math.floor((i / b.ticks) * b.sectors * 2) % 2 === 0;
  let majorStep = b.major;
  while (detail === 1 && b.ticks / majorStep > 24) majorStep *= 2;
  for (let i = 0; i < b.ticks; i++) {
    const a = TOP + (i / b.ticks) * TAU;
    if (i % majorStep === 0) major.tick(88, 93.6, a);
    else if (detail === 1) continue;
    else if (i % 5 === 0) mid.tick(88, 92, a);
    else if (detail >= 3 && (b.look !== 'sectors' || sector(i))) minor.tick(88, 90.5, a);
  }
  add('a', 'seal-line', major.toString(), detail >= 3 ? 'med' : 'fine');
  if (!mid.empty) add('a', 'seal-line', mid.toString(), detail >= 3 ? 'fine' : 'hair');
  if (!minor.empty) add('a', 'seal-line', minor.toString(), 'hair');
  if (detail === 1) {
    const pips = makePen();
    for (let i = 0; i < P.mainSpokes; i++) pips.diamond(RIM_IN, TOP + (i * TAU) / P.mainSpokes, 5.2, 3.9);
    add('a', 'seal-solid', pips.toString());
    return;
  }

  if (detail >= 3) {
    const hairs = makePen();
    hairs.circle(0, 0, 94.2);
    hairs.circle(0, 0, 84.6);
    if (b.look === 'rail') hairs.circle(0, 0, 90.5);
    add('a', 'seal-line', hairs.toString(), 'hair');
  }
  if (detail >= 3 && b.look === 'fringe') {
    const fringe = makePen();
    const n = b.ticks / 2;
    for (let i = 0; i < n; i++) fringe.tick(97.2, i % 5 === 0 ? 99.6 : 98.5, TOP + (i / n) * TAU);
    add('a', 'seal-line', fringe.toString(), 'thin');
  }

  if (detail >= 3 && b.look === 'classic') {
    // A beaded border, as on a coin.
    const beads = makePen();
    ringOfDots(beads, 98.1, b.ticks / 2);
    add('a', 'seal-dots', beads.toString(), 'dot');
  }

  // Diamond anchors where the main axes cross the inner rim.
  const jewel = makePen();
  const facet = makePen();
  for (let i = 0; i < P.mainSpokes; i++) {
    const a = TOP + (i * TAU) / P.mainSpokes;
    jewel.diamond(RIM_IN, a, 5.2, 3.9);
    facet.diamond(RIM_IN, a, 2.7, 2);
  }
  add('a', 'seal-jewel', jewel.toString(), 'fine');
  add('a', 'seal-solid', facet.toString());
}

function drawFigure(P, detail, add) {
  const lo = P.coreR + 1.4;
  const axes = makePen();
  for (let i = 0; i < P.mainSpokes; i++) axes.tick(lo, 108, TOP + (i * TAU) / P.mainSpokes);
  add('c', 'seal-line', axes.toString(), detail === 2 ? 'hair' : 'fine');
  if (detail === 0) return;

  const hairs = makePen();
  for (const r of P.primary.rails) hairs.circle(0, 0, r);
  if (detail >= 2) {
    if (P.quad) {
      for (let i = 0; i < 4; i++) clippedCircle(hairs, TOP + (P.quad.turn * Math.PI) / 4 + (i * TAU) / 4, FIELD - P.quad.rho - P.quad.inset, P.quad.rho, lo, FIELD);
    }
    if (P.eccentric) {
      const a = TOP + (P.eccentric.dir * TAU) / 4;
      for (let j = 1; j <= P.eccentric.count; j++) {
        const rho = FIELD * (1 - P.eccentric.step * j);
        clippedCircle(hairs, a, FIELD - rho, rho, lo, FIELD + 0.01);
      }
    }
    for (let i = 0; i < P.minorSpokes; i++) hairs.tick(FIELD - 3.2, FIELD + 0.9, P.alpha0 + (i * TAU) / P.minorSpokes);
  }
  if (!hairs.empty) add('c', 'seal-line', hairs.toString(), 'hair');

  if (detail >= 2) {
    for (const ring of P.rings) {
      const pen = makePen();
      if (ring.look === 'hair') {
        pen.circle(0, 0, ring.r);
        add('c', 'seal-line', pen.toString(), 'hair');
      } else if (ring.look === 'dots') {
        ringOfDots(pen, ring.r, Math.round((TAU * ring.r) / (detail === 2 ? 4.6 : 2.6) / 4) * 4);
        add('c', 'seal-dots', pen.toString(), 'dot');
      } else {
        // Interrupted arcs, each closed by a small bead.
        const ends = makePen();
        const sector = TAU / ring.parts;
        for (let i = 0; i < ring.parts; i++) {
          const a0 = P.alpha0 + i * sector + (sector * ring.gap) / 2;
          const a1 = P.alpha0 + (i + 1) * sector - (sector * ring.gap) / 2;
          pen.arcOf(0, 0, ring.r, a0, a1, false);
          ends.dot(ring.r * Math.cos(a0), ring.r * Math.sin(a0));
          ends.dot(ring.r * Math.cos(a1), ring.r * Math.sin(a1));
        }
        add('c', 'seal-line', pen.toString(), 'hair');
        add('c', 'seal-dots', ends.toString(), 'bead');
      }
    }
  }

}

// Anchors at the tips of the primary passages. They stay put while the
// passages turn, so a seated passage is easy to tell from a loose one.
function drawAnchors(P, detail, add) {
  if (detail === 0) return;
  const anchors = makePen();
  const seen = new Set();
  const turnUnits = Math.round(TAU * 1000);
  for (const p of P.primary.list) {
    for (const [r, a] of p.tips) {
      const key = Math.round(r * 10) + ':' + (((Math.round(a * 1000) % turnUnits) + turnUnits) % turnUnits);
      if (seen.has(key)) continue;
      seen.add(key);
      anchors.diamond(r, a, 2.3, 1.75);
    }
  }
  // They are drawn above the passages, as pins through their tips.
  if (detail === 1) add('pins', 'seal-solid', anchors.toString());
  else add('pins', 'seal-jewel', anchors.toString(), 'fine');
}

function drawSecond(P, detail, add) {
  const s = P.second;
  if (!s || detail === 0) return;
  if (s.kind === 'band' || s.kind === 'arcs') {
    drawPassages(add, 'c', s, detail);
    return;
  }
  const rails = makePen();
  rails.circle(0, 0, s.rin);
  rails.circle(0, 0, s.rout);
  add('c', 'seal-line', rails.toString(), 'hair');
  if (detail === 1) return;
  const mid = (s.rin + s.rout) / 2;
  const pen = makePen();
  if (s.kind === 'beads') {
    ringOfDots(pen, mid, detail === 2 ? s.count / 2 : s.count);
    add('c', 'seal-dots', pen.toString(), 'bead');
  } else {
    const n = detail === 2 ? s.count / 2 : s.count;
    for (let i = 0; i < n; i++) {
      const long = i % (detail === 2 ? 2 : 4) === 0;
      pen.tick(long ? s.rin : s.rin + (s.rout - s.rin) * 0.45, s.rout, TOP + (i / n) * TAU);
    }
    add('c', 'seal-line', pen.toString(), 'hair');
  }
}

function drawCoreRing(P, detail, add) {
  const c = P.core;
  const ring = makePen();
  ring.circle(0, 0, c.r);
  add('c', 'seal-line', ring.toString(), 'fine');
  if (detail <= 1) return;
  const pen = makePen();
  if (c.ring === 'double') {
    pen.circle(0, 0, c.r - 1.7);
    add('c', 'seal-line', pen.toString(), 'hair');
  } else if (c.ring === 'track') {
    pen.circle(0, 0, c.r - 2.6);
    const n = detail === 2 ? c.ticks / 2 : c.ticks;
    for (let i = 0; i < n; i++) pen.tick(c.r - 2.6, c.r, TOP + (i / n) * TAU);
    add('c', 'seal-line', pen.toString(), 'hair');
  } else {
    ringOfDots(pen, c.r - 1.9, detail === 2 ? 36 : 72);
    add('c', 'seal-dots', pen.toString(), 'dot');
  }
}

// ---------------------------------------------------------------- draft

// The draft is the same for every note. It is a bare instrument: hairline
// rings, axes and a few compass marks, plus three parts that are switched on
// as the form is filled in. It shares nothing with the seal a note will get.
const DRAFT_CORE = 44;
const DRAFT_LOCK = 64;

function drawDraft(detail, add) {
  const base = makePen();
  for (const r of [RIM, RIM_IN, DRAFT_LOCK, DRAFT_CORE]) base.circle(0, 0, r);
  base.tick(-108, 108, TOP);
  base.tick(-108, 108, 0);
  if (detail >= 2) {
    // Compass marks: pairs of short arcs that cross on each axis, just
    // outside the rim, struck from the ends of the other axis.
    const reach = Math.hypot(RIM, 103);
    const swing = Math.atan2(103, RIM);
    for (let i = 0; i < 4; i++) {
      const a = TOP + (i * TAU) / 4;
      for (const side of [1, -1]) {
        const c = a + (side * Math.PI) / 2;
        const toward = c + Math.PI - side * swing;
        base.arcOf(RIM * Math.cos(c), RIM * Math.sin(c), reach, toward - 0.06, toward + 0.06, false);
      }
      base.tick(92, 100, a + Math.PI / 4);
    }
    clippedCircle(base, 2.5, 118, 104, DRAFT_CORE + 1.5, 108);
    clippedCircle(base, -1.05, 150, 118, DRAFT_CORE + 1.5, 108);
  }
  add('draft', 'seal-line seal-construct', base.toString(), 'hair');
  if (detail >= 1) {
    const dashed = makePen();
    dashed.circle(0, 0, 103);
    if (detail >= 2) dashed.circle(0, 0, 53);
    add('draft', 'seal-dashed seal-construct', dashed.toString(), 'hair');
  }

  // Options set: the graduated bezel.
  const rim = makePen();
  rim.circle(0, 0, RIM);
  rim.circle(0, 0, RIM_IN);
  add('options', 'seal-line', rim.toString(), 'fine');
  if (detail >= 1) {
    const ticks = makePen();
    const n = detail === 1 ? 24 : detail === 2 ? 60 : 120;
    const major = detail === 1 ? 2 : 5;
    for (let i = 0; i < n; i++) ticks.tick(88, i % major === 0 ? 93.6 : 91, TOP + (i / n) * TAU);
    add('options', 'seal-line', ticks.toString(), 'hair');
    const pip = makePen();
    pip.diamond(RIM_IN, TOP, 5.2, 3.9);
    add('options', 'seal-jewel', pip.toString(), 'fine');
  }

  // Password added: a beaded ring with four open diamonds.
  const lock = makePen();
  lock.circle(0, 0, DRAFT_LOCK + 3);
  lock.circle(0, 0, DRAFT_LOCK - 3);
  add('password', 'seal-line', lock.toString(), detail === 0 ? 'fine' : 'hair');
  if (detail >= 1) {
    const beads = makePen();
    ringOfDots(beads, DRAFT_LOCK, detail === 1 ? 24 : detail === 2 ? 48 : 96);
    add('password', 'seal-dots', beads.toString(), 'dot');
    const stops = makePen();
    for (let i = 0; i < 4; i++) stops.diamond(DRAFT_LOCK, TOP + Math.PI / 4 + (i * TAU) / 4, 3.8, 2.9);
    add('password', 'seal-jewel', stops.toString(), 'fine');
  }

  // Note typed: the ring around the monogram and its minute track.
  const core = makePen();
  core.circle(0, 0, DRAFT_CORE);
  add('note', 'seal-line', core.toString(), 'fine');
  if (detail >= 1) {
    const track = makePen();
    track.circle(0, 0, DRAFT_CORE - 2.8);
    const n = detail === 1 ? 12 : detail === 2 ? 36 : 72;
    for (let i = 0; i < n; i++) track.tick(DRAFT_CORE - 2.8, DRAFT_CORE, TOP + (i / n) * TAU);
    add('note', 'seal-line', track.toString(), 'hair');
  }
}

// ---------------------------------------------------------------- monogram

// The shared mark: a capital A cut from two straight strokes, the left one
// lighter than the right as in engraved roman capitals, with no crossbar. A
// small four-point spark sits in the counter where the bar would be.
// Coordinates are in units of the radius of the circle the mark fits.
const A_APEX = [0, -0.92];
const A_INNER = [-0.045, -0.281];
const A_LEFT = [A_APEX, A_INNER, [-0.36, 0.7], [-0.44, 0.655], [-0.52, 0.7]];
const A_RIGHT = [A_APEX, [0.52, 0.7], [0.395, 0.63], [0.27, 0.7], A_INNER];
// Each leg is cut like a chisel stroke: a ridge runs from the apex to the notch
// in the foot, and the side turned away from the light is darker.
const A_LEFT_SHADE = [A_APEX, A_INNER, [-0.36, 0.7], [-0.44, 0.655]];
const A_RIGHT_SHADE = [A_APEX, [0.52, 0.7], [0.395, 0.63]];
const SPARK_AT = [-0.045, 0.3];
const SPARK = [0.24, 0.135, 0.034]; // half height, half width, waist

function sparkPoints() {
  const [h, w, n] = SPARK;
  const [x, y] = SPARK_AT;
  return [
    [x, y - h],
    [x + n, y - n],
    [x + w, y],
    [x + n, y + n],
    [x, y + h],
    [x - n, y + n],
    [x - w, y],
    [x - n, y - n],
  ];
}

function polygon(pen, points, scale, dx, dy) {
  points.forEach(([x, y], i) => {
    if (i === 0) pen.move(x * scale + dx, y * scale + dy);
    else pen.line(x * scale + dx, y * scale + dy);
  });
  pen.close();
}

// For the seal: each leg is drawn relative to the apex, so that it can swing
// about that point.
function sealMonogram() {
  const left = makePen();
  const right = makePen();
  const spark = makePen();
  polygon(left, A_LEFT, MONO, 0, -APEX_Y);
  polygon(right, A_RIGHT, MONO, 0, -APEX_Y);
  polygon(spark, sparkPoints(), MONO, 0, 0);
  const leftShade = makePen();
  const rightShade = makePen();
  polygon(leftShade, A_LEFT_SHADE, MONO, 0, -APEX_Y);
  polygon(rightShade, A_RIGHT_SHADE, MONO, 0, -APEX_Y);
  return { apex: Math.round(APEX_Y * S), left: left.toString(), right: right.toString(), leftShade: leftShade.toString(), rightShade: rightShade.toString(), spark: spark.toString() };
}

// ---------------------------------------------------------------- geometry

// detail: 0 for about 48 px, 1 for about 96 px, 2 for about 160 to 280 px,
// 3 for larger. Lower levels drop lines and turn guilloche into flat tone.
function detailForSize(px) {
  if (px < 64) return 0;
  if (px < 132) return 1;
  if (px < 300) return 2;
  return 3;
}

export function sealGeometry(digest, options = {}) {
  const detail = clamp(Math.round(options.detail ?? 3), 0, 3);
  const items = [];
  const add = (group, cls, d, weight) => {
    if (d) items.push({ group, cls, d, weight: weight || null });
  };
  drawDraft(detail, add);
  let params = null;
  if (digest) {
    params = sealParams(digest);
    drawFigure(params, detail, add);
    drawSecond(params, detail, add);
    drawCoreRing(params, detail, add);
    drawPassages(add, 'b', params.primary, detail);
    drawAnchors(params, detail, add);
    drawBezel(params, detail, add);
  }
  const monogram = sealMonogram();
  return { items, monogram };
}

// ---------------------------------------------------------------- drawing

// Stroke widths in CSS px at a 160 px seal. They grow slowly with size.
const WEIGHT = { thin: 0.44, hair: 0.6, fine: 0.9, med: 1.25, bold: 1.7, heavy: 2.3, dot: 1.25, bead: 1.9 };

// Breaks and a missing chip for the "gone" state, in design units.
const BREAKS = [
  [[-112, -41], [-63, -33], [-41, -9], [-12, -15], [17, 7], [44, 2], [71, 23], [112, 31]],
  [[23, -112], [13, -72], [27, -49], [15, -21], [17, 7]],
  [[-12, -15], [-26, 22], [-14, 49], [-31, 112]],
];
const CHIP = [[-79, 37], [-55, 49], [-49, 74], [-73, 112], [-112, 112], [-112, 47]];

let serial = 0;

function el(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const key in attrs) attr(node, key, attrs[key]);
  return node;
}

// The one place that sets an attribute. None of the names used here can load a
// file (test/seal.test.js lists them).
function attr(node, name, value) {
  node.setAttribute(name, value);
}

// createSeal(svg, options) draws a seal into an <svg> element and returns a
// controller. Options: id (16 bytes, optional), state (default "draft"),
// parts ({ note, password, options } for the draft), size (CSS px; measured
// from the element when left out), detail (0 to 3; chosen from the size when
// left out).
//
// The controller never returns a promise that the page has to wait for.
// setState() returns at once; the change runs as CSS transitions and can be
// interrupted by another call at any time.
export function createSeal(svg, options = {}) {
  const uid = 'seal-' + ++serial;
  let digest = null;
  let state = SEAL_STATES.includes(options.state) ? options.state : 'draft';
  let detail = -1;
  let size = 0;
  let chain = Promise.resolve();
  let token = 0;
  let timer = 0;
  let enteredAt = 0;
  let lines = [];
  let root = null;

  svg.classList.add('seal');
  attr(svg, 'viewBox', SEAL_VIEWBOX);

  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const measure = () => {
    if (options.size) return options.size;
    const box = svg.getBoundingClientRect();
    return box.width || 160;
  };

  const applyWidths = () => {
    const perPx = (2 * VIEW) / size; // user units per CSS px
    const grow = 0.8 + 0.2 * Math.sqrt(size / 160);
    for (const [node, weight] of lines) {
      const px = WEIGHT[weight] * (weight === 'dot' || weight === 'bead' ? Math.max(grow, 0.9) : grow);
      attr(node, 'stroke-width', (px * perPx).toFixed(1));
      if (node.classList.contains('seal-dashed')) attr(node, 'stroke-dasharray', `${(3.2 * perPx).toFixed(0)} ${(2.8 * perPx).toFixed(0)}`);
    }
  };

  const build = () => {
    const geo = sealGeometry(digest, { detail });
    const groups = {};
    const group = (key, cls, parent) => {
      groups[key] = el('g', { class: cls });
      parent.append(groups[key]);
      return groups[key];
    };
    lines = [];
    const defs = el('defs', {});
    const mask = el('mask', { id: uid + '-breaks', maskUnits: 'userSpaceOnUse', x: -VIEW, y: -VIEW, width: 2 * VIEW, height: 2 * VIEW });
    mask.append(el('rect', { x: -VIEW, y: -VIEW, width: 2 * VIEW, height: 2 * VIEW, fill: '#fff' }));
    for (const line of BREAKS) {
      mask.append(el('polyline', { points: line.map(([x, y]) => x * S + ',' + y * S).join(' '), fill: 'none', stroke: '#000', 'stroke-width': 2.6 * S, 'stroke-linejoin': 'miter' }));
    }
    mask.append(el('polygon', { points: CHIP.map(([x, y]) => x * S + ',' + y * S).join(' '), fill: '#000' }));
    defs.append(mask);

    root = el('g', { class: 'seal-root' });
    const draft = group('draftRoot', 'seal-draft', root);
    group('draft', 'seal-draft-base', draft);
    group('options', 'seal-part seal-part-options', draft);
    group('password', 'seal-part seal-part-password', draft);
    group('note', 'seal-part seal-part-note', draft);
    const body = group('body', 'seal-body', root);
    group('c', 'seal-ring seal-ring-c', body);
    group('b', 'seal-ring seal-ring-b', body);
    group('pins', 'seal-pins', body);
    group('a', 'seal-ring seal-ring-a', body);

    for (const it of geo.items) {
      const node = el('path', { class: it.cls, d: it.d });
      if (it.weight) {
        lines.push([node, it.weight]);
        if (it.cls.includes('seal-line')) attr(node, 'pathLength', '1');
      }
      groups[it.group].append(node);
    }

    const core = group('core', 'seal-core', root);
    const hinge = el('g', { transform: `translate(0 ${geo.monogram.apex})` });
    for (const side of ['left', 'right']) {
      const leg = el('g', { class: 'seal-leg seal-leg-' + side });
      const face = el('g', { class: 'seal-mono-fill' });
      face.append(el('path', { class: 'seal-mono-face', d: geo.monogram[side] }), el('path', { class: 'seal-mono-shade', d: geo.monogram[side + 'Shade'] }));
      leg.append(face);
      const line = el('path', { class: 'seal-line seal-mono-line', d: geo.monogram[side], pathLength: '1' });
      lines.push([line, 'fine']);
      leg.append(line);
      hinge.append(leg);
    }
    core.append(hinge, el('path', { class: 'seal-spark', d: geo.monogram.spark }));

    svg.replaceChildren(defs, root);
    svg.dataset.detail = String(detail);
    svg.toggleAttribute('data-empty', !digest);
    applyWidths();
    applyState();
  };

  const redraw = (force) => {
    size = measure();
    const next = options.detail ?? detailForSize(size);
    if (force || next !== detail) {
      detail = next;
      build();
    } else applyWidths();
  };

  function applyState() {
    svg.dataset.state = state;
    if (root) {
      if (state === 'gone') attr(root, 'mask', `url(#${uid}-breaks)`);
      else root.removeAttribute('mask');
    }
  }

  const enter = (next, animate) => {
    if (animate) {
      svg.removeAttribute('data-anim');
      // Make sure the starting look is on screen before it changes.
      void svg.getBoundingClientRect();
      if (lines.length) void getComputedStyle(lines[0][0]).strokeDasharray;
    } else svg.dataset.anim = 'off';
    state = next;
    enteredAt = performance.now();
    applyState();
  };

  const controller = {
    get state() {
      return state;
    },
    get detail() {
      return detail;
    },
    // Give the seal its note ID, or null to go back to the generic draft.
    // The picture changes once the hash is ready; nothing needs to wait.
    setId(idBytes) {
      chain = chain.then(async () => {
        digest = idBytes ? await sealDigest(idBytes) : null;
        redraw(true);
      }).catch(() => {});
      return controller;
    },
    // Move to a state. Going to "sealed" out of "draft" passes through "sealing", and
    // "opened" out of "sealed" passes through "opening". Pass { animate: false }
    // to jump.
    setState(next, opts = {}) {
      if (!SEAL_STATES.includes(next)) return controller;
      const mine = ++token;
      clearTimeout(timer);
      chain.then(() => {
        if (mine !== token) return;
        const animate = opts.animate !== false && !reduced();
        if (!animate) {
          enter(next, false);
          return;
        }
        let via = null;
        if (next === 'sealed' && (state === 'draft' || state === 'sealing')) via = 'sealing';
        if (next === 'opened' && (state === 'sealed' || state === 'opening')) via = 'opening';
        if (!via) {
          enter(next, true);
          return;
        }
        const hold = via === 'sealing' ? 380 : 620;
        if (state !== via) enter(via, true);
        const wait = Math.max(0, hold - (performance.now() - enteredAt));
        timer = setTimeout(() => {
          if (mine === token) enter(next, true);
        }, wait);
      });
      return controller;
    },
    // Switch the three draft parts on or off: { note, password, options }.
    setParts(parts = {}) {
      for (const key of ['note', 'password', 'options']) {
        if (key in parts) svg.toggleAttribute('data-' + key, Boolean(parts[key]));
      }
      return controller;
    },
    destroy() {
      token++;
      clearTimeout(timer);
      if (observer) observer.disconnect();
      svg.replaceChildren();
    },
  };

  svg.dataset.anim = 'off';
  redraw(true);
  controller.setParts(options.parts || {});
  if (options.id) controller.setId(options.id);

  let observer = null;
  if (!options.size && typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => redraw(false));
    observer.observe(svg);
  }
  return controller;
}
