// Synthetic skull: ellipsoidal shell with optional bumps and a craniotomy.
export function syntheticSkull({ radii = [32, 45, 30], thickness = 3, bump = 0, hole = null, step = 0.8 } = {}) {
  const [rx, ry, rz] = radii, R = Math.max(...radii);
  const N = Math.round(Math.PI * R / step), M = N;
  const pt = (i, j, inner) => {
    const th = (i / N) * Math.PI * 0.6, ph = (j / M) * 2 * Math.PI;
    const u = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
    const k = 1 + (bump / R) * Math.sin(u[0] * 14 + 1) * Math.cos(u[1] * 17);
    const t = inner ? thickness : 0;
    return [u[0] * (rx * k - t), u[1] * (ry * k - t), u[2] * (rz * k - t)];
  };
  const tri = [];
  const quad = (a, b, c, d) => tri.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const inner of [false, true]) for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = pt(i, j, inner), b = pt(i + 1, j, inner), c = pt(i + 1, j + 1, inner), d = pt(i, j + 1, inner);
    // craniotomy: remove both tables inside a circle in x,y
    if (hole && Math.hypot(a[0] - hole.x, a[1] - hole.y) < hole.r) continue;
    inner ? quad(a, d, c, b) : quad(a, b, c, d);
  }
  return new Float32Array(tri);
}
