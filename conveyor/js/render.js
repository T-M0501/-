// 盤面の描画。画像（sprites）があれば画像を、無ければ仮の図形を描く。
// 座標は「1マス＝1」の単位で描く。
import { DX, DY } from './logic.js';

export function rr(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function circle(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); }
const ROCK = [1, 0.82, 1, 0.9, 0.78, 1, 0.86];

export function drawItem(g, spr, type, cx, cy, s) {
  if (spr[type]) { g.drawImage(spr[type], cx - s, cy - s, s * 2, s * 2); return; }
  g.lineWidth = s * 0.16;
  if (type === 'ore_i' || type === 'ore_c') {
    g.beginPath();
    ROCK.forEach((k, i) => {
      const a = (i / ROCK.length) * Math.PI * 2;
      const px = cx + Math.cos(a) * s * k, py = cy + Math.sin(a) * s * k * 0.9;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    });
    g.closePath();
    g.fillStyle = type === 'ore_i' ? '#8e9aab' : '#c9763a'; g.fill();
    g.strokeStyle = type === 'ore_i' ? '#3f4754' : '#5e3214'; g.stroke();
    g.fillStyle = type === 'ore_i' ? '#e3e9f1' : '#4fd1b0';
    circle(g, cx - s * 0.3, cy - s * 0.2, s * 0.17); g.fill();
    circle(g, cx + s * 0.3, cy + s * 0.25, s * 0.13); g.fill();
  } else if (type === 'plate') {
    rr(g, cx - s * 0.85, cy - s * 0.7, s * 1.7, s * 1.4, s * 0.25); g.fillStyle = '#dfe6ee'; g.fill(); g.strokeStyle = '#6f7c8a'; g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = s * 0.12; g.beginPath(); g.moveTo(cx - s * 0.5, cy - s * 0.35); g.lineTo(cx + s * 0.2, cy - s * 0.35); g.stroke();
  } else if (type === 'wire') {
    g.strokeStyle = '#7a3e12'; g.lineWidth = s * 0.55; circle(g, cx, cy, s * 0.6); g.stroke();
    g.strokeStyle = '#f0954a'; g.lineWidth = s * 0.38; circle(g, cx, cy, s * 0.6); g.stroke();
    g.strokeStyle = '#ffc890'; g.lineWidth = s * 0.12; g.beginPath(); g.arc(cx, cy, s * 0.6, -2.4, -1.2); g.stroke();
  } else if (type === 'chip') {
    g.strokeStyle = '#f2c94c'; g.lineWidth = s * 0.14;
    for (let i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(cx + i * s * 0.45, cy - s); g.lineTo(cx + i * s * 0.45, cy + s); g.stroke(); }
    rr(g, cx - s * 0.75, cy - s * 0.75, s * 1.5, s * 1.5, s * 0.2); g.fillStyle = '#2f9e5a'; g.fill();
    g.strokeStyle = '#13502c'; g.lineWidth = s * 0.14; g.stroke();
    g.fillStyle = '#f2c94c'; circle(g, cx, cy, s * 0.25); g.fill();
  }
}

function gear(g, cx, cy, r, teeth, rot, col) {
  g.save(); g.translate(cx, cy); g.rotate(rot); g.fillStyle = col; g.beginPath();
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i * Math.PI) / teeth, rad = i % 2 ? r * 0.74 : r, h = Math.PI / teeth / 2;
    g.lineTo(Math.cos(a - h) * rad, Math.sin(a - h) * rad); g.lineTo(Math.cos(a + h) * rad, Math.sin(a + h) * rad);
  }
  g.closePath(); g.fill(); g.fillStyle = '#16294a'; circle(g, 0, 0, r * 0.3); g.fill(); g.restore();
}

export function drawBelt(g, spr, x, y, dir, t, beltSpeed) {
  g.save(); g.translate(x + 0.5, y + 0.5); g.rotate((dir * Math.PI) / 2);
  if (spr.belt) {
    g.drawImage(spr.belt, -0.5, -0.5, 1, 1);
  } else {
    g.fillStyle = '#1b222b'; g.fillRect(-0.42, -0.5, 0.84, 1);
    g.fillStyle = '#58636f'; g.fillRect(-0.47, -0.5, 0.08, 1); g.fillRect(0.39, -0.5, 0.08, 1);
    g.beginPath(); g.rect(-0.39, -0.5, 0.78, 1); g.clip();
    g.strokeStyle = '#43505f'; g.lineWidth = 0.075; g.lineJoin = 'round';
    const off = (t * beltSpeed) % 0.5;
    for (let k = -1; k < 4; k++) {
      const yy = 0.75 - k * 0.5 - off;
      g.beginPath(); g.moveTo(-0.2, yy + 0.1); g.lineTo(0, yy - 0.06); g.lineTo(0.2, yy + 0.1); g.stroke();
    }
  }
  g.restore();
}

function drawArrow(g, c) {
  g.save(); g.translate(c.x + 0.5, c.y + 0.5); g.rotate((c.dir * Math.PI) / 2);
  g.fillStyle = '#ffd166'; g.strokeStyle = '#5a4300'; g.lineWidth = 0.03;
  g.beginPath(); g.moveTo(0, -0.49); g.lineTo(-0.14, -0.32); g.lineTo(0.14, -0.32); g.closePath(); g.fill(); g.stroke();
  g.restore();
}

export function drawBuilding(g, spr, c, t) {
  const x = c.x, y = c.y;
  g.lineWidth = 0.04;
  if (spr[c.type]) {
    g.save(); g.translate(x + 0.5, y + 0.5);
    if (c.working && c.type === 'drill') g.translate(Math.sin(t * 40) * 0.012, 0); // 動いているときは少し揺らす
    g.drawImage(spr[c.type], -0.46, -0.46, 0.92, 0.92); g.restore();
  } else if (c.type === 'drill') {
    rr(g, x + 0.08, y + 0.08, 0.84, 0.84, 0.14); g.fillStyle = '#39424f'; g.fill(); g.strokeStyle = '#66768a'; g.stroke();
    g.fillStyle = '#2a313b';
    [[0.17, 0.17], [0.83, 0.17], [0.17, 0.83], [0.83, 0.83]].forEach((p) => { circle(g, x + p[0], y + p[1], 0.045); g.fill(); });
    g.save(); g.translate(x + 0.5, y + 0.5); g.rotate(c.working ? t * 9 : 0);
    g.fillStyle = '#dd8a2c';
    for (let i = 0; i < 3; i++) { g.rotate((Math.PI * 2) / 3); g.beginPath(); g.moveTo(0, -0.3); g.lineTo(0.12, -0.04); g.lineTo(-0.12, -0.04); g.closePath(); g.fill(); }
    g.fillStyle = '#f6ad55'; circle(g, 0, 0, 0.13); g.fill(); g.fillStyle = '#7a4a12'; circle(g, 0, 0, 0.05); g.fill();
    g.restore();
  } else if (c.type === 'furnace') {
    rr(g, x + 0.08, y + 0.08, 0.84, 0.84, 0.14); g.fillStyle = '#56322a'; g.fill(); g.strokeStyle = '#94594a'; g.stroke();
    g.fillStyle = '#3b221b'; g.fillRect(x + 0.6, y + 0.12, 0.16, 0.18);
    const fl = c.working ? 0.7 + Math.sin(t * 20 + x * 3) * 0.15 + Math.sin(t * 33) * 0.1 : 0;
    rr(g, x + 0.26, y + 0.38, 0.48, 0.36, 0.08);
    g.fillStyle = c.working ? `rgb(255,${(130 + fl * 90) | 0},40)` : '#24140f'; g.fill();
    g.strokeStyle = '#2a1712'; g.stroke();
  } else if (c.type === 'asm') {
    rr(g, x + 0.08, y + 0.08, 0.84, 0.84, 0.14); g.fillStyle = '#213d66'; g.fill(); g.strokeStyle = '#4378b8'; g.stroke();
    gear(g, x + 0.5, y + 0.46, 0.24, 8, c.working ? t * 3 : 0, '#a9cdf5');
  }
  if (c.type === 'asm') {
    for (let i = 0; i < 3; i++) {
      g.fillStyle = i < c.p ? '#dfe6ee' : '#18304f'; g.fillRect(x + 0.17 + i * 0.1, y + 0.8, 0.07, 0.07);
      g.fillStyle = i < c.w ? '#f0954a' : '#18304f'; g.fillRect(x + 0.56 + i * 0.1, y + 0.8, 0.07, 0.07);
    }
  }
  if (c.type === 'furnace' && c.in && !c.working) drawItem(g, spr, c.in, x + 0.5, y + 0.56, 0.1);
  drawArrow(g, c);
  if (c.buf) drawItem(g, spr, c.buf, x + 0.5 + DX[c.dir] * 0.28, y + 0.5 + DY[c.dir] * 0.28, 0.11);
}

function drawHub(g, spr, hub, pulse) {
  const x = hub.x, y = hub.y;
  if (spr.hub) { g.drawImage(spr.hub, x, y, 2, 2); return; }
  rr(g, x + 0.08, y + 0.08, 1.84, 1.84, 0.24); g.fillStyle = '#2a2047'; g.fill();
  g.lineWidth = 0.06 + pulse * 0.06; g.strokeStyle = `rgba(190,160,255,${0.55 + pulse * 0.45})`; g.stroke();
  const houses = [[0.3, 1.1, 0.42, 0.55], [0.8, 0.95, 0.42, 0.7], [1.3, 1.15, 0.42, 0.5]];
  for (const [hx, hy, w, h] of houses) {
    g.fillStyle = '#5c4d96'; g.fillRect(x + hx, y + hy, w, h);
    g.fillStyle = '#7d6cc4'; g.beginPath(); g.moveTo(x + hx - 0.04, y + hy); g.lineTo(x + hx + w / 2, y + hy - 0.2); g.lineTo(x + hx + w + 0.04, y + hy); g.closePath(); g.fill();
    g.fillStyle = '#ffd98a'; g.fillRect(x + hx + 0.1, y + hy + 0.12, 0.08, 0.08); g.fillRect(x + hx + 0.24, y + hy + 0.12, 0.08, 0.08);
  }
  g.fillStyle = '#ffd166'; g.fillRect(x + 0.2, y + 1.68, 1.6, 0.06);
}

// 鉱床の模様（マスごとに固定）
function speckles(x, y) {
  const out = [];
  let h = (x * 73856093) ^ (y * 19349663);
  const r = () => { h = (h * 1103515245 + 12345) & 0x7fffffff; return h / 0x7fffffff; };
  for (let i = 0; i < 6; i++) out.push({ x: 0.15 + r() * 0.7, y: 0.15 + r() * 0.7, r: 0.04 + r() * 0.06, c: r() });
  return out;
}
const speckCache = new Map();

// view: { tile, dpr, anim, hubPulse, floats }
export function renderBoard(g, s, spr, view) {
  const t = view.anim;
  g.setTransform(view.dpr * view.tile, 0, 0, view.dpr * view.tile, 0, 0);
  for (let y = 0; y < s.rows; y++) {
    for (let x = 0; x < s.cols; x++) {
      if (spr.ground) g.drawImage(spr.ground, x, y, 1, 1);
      else { g.fillStyle = (x + y) % 2 ? '#252b33' : '#21262d'; g.fillRect(x, y, 1, 1); }
      const d = s.dep[y][x];
      if (!d) continue;
      const key = d === 'ore_i' ? 'tile_iron' : 'tile_copper';
      if (spr[key]) { g.drawImage(spr[key], x, y, 1, 1); continue; }
      rr(g, x + 0.03, y + 0.03, 0.94, 0.94, 0.16); g.fillStyle = d === 'ore_i' ? '#3b4656' : '#5d3820'; g.fill();
      const ck = x + ',' + y;
      if (!speckCache.has(ck)) speckCache.set(ck, speckles(x, y));
      for (const p of speckCache.get(ck)) {
        g.fillStyle = d === 'ore_i' ? (p.c < 0.6 ? '#8f9db0' : '#c9d4e2') : (p.c < 0.6 ? '#c9763a' : '#46c2a2');
        circle(g, x + p.x, y + p.y, p.r); g.fill();
      }
    }
  }
  const sp = s.cfg.speed.belt;
  for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
    const c = s.grid[y][x]; if (c && c.type === 'belt') drawBelt(g, spr, x, y, c.dir, t, sp);
  }
  for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
    const c = s.grid[y][x]; if (!c || c.type !== 'belt' || !c.item) continue;
    const cx = x + 0.5, cy = y + 0.5, p = c.prog;
    let ix, iy;
    if (p < 0.5) { const f = p / 0.5, ex = cx - DX[c.inDir] * 0.5, ey = cy - DY[c.inDir] * 0.5; ix = ex + (cx - ex) * f; iy = ey + (cy - ey) * f; }
    else { const f = ((p - 0.5) / 0.5) * 0.9; ix = cx + DX[c.dir] * 0.5 * f; iy = cy + DY[c.dir] * 0.5 * f; }
    drawItem(g, spr, c.item, ix, iy, 0.19);
  }
  for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
    const c = s.grid[y][x]; if (c && c.type !== 'belt' && c.type !== 'hub') drawBuilding(g, spr, c, t);
  }
  drawHub(g, spr, s.hub, view.hubPulse);
  // 文字はピクセル単位で描く
  const tile = view.tile;
  g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (!spr.hub) {
    g.font = `800 ${Math.round(tile * 0.34)}px sans-serif`; g.fillStyle = '#e9e2ff';
    g.fillText('出荷所', (s.hub.x + 1) * tile, (s.hub.y + 0.45) * tile);
  }
  g.font = `800 ${Math.round(tile * 0.36)}px sans-serif`;
  for (const f of view.floats) {
    g.globalAlpha = Math.max(0, f.life); g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.65)';
    g.strokeText(f.txt, f.x * tile, f.y * tile); g.fillStyle = f.col; g.fillText(f.txt, f.x * tile, f.y * tile);
  }
  g.globalAlpha = 1;
}

// 仮のキャラクター（団長）。mascot.png が届くまで表示する
export function drawMascot(g, size) {
  g.setTransform(size, 0, 0, size, 0, 0);
  g.clearRect(0, 0, 1, 1);
  g.fillStyle = '#2f5e8a'; rr(g, 0.28, 0.58, 0.44, 0.38, 0.12); g.fill();   // 作業着
  g.fillStyle = '#ffd166'; g.fillRect(0.47, 0.6, 0.06, 0.34);              // 反射テープ
  g.fillStyle = '#f2c8a0'; circle(g, 0.5, 0.44, 0.17); g.fill();           // 顔
  g.fillStyle = '#f7b731'; g.beginPath(); g.arc(0.5, 0.4, 0.2, Math.PI, 0); g.fill(); // ヘルメット
  g.fillRect(0.27, 0.38, 0.46, 0.05);
  g.fillStyle = '#2b2b2b'; circle(g, 0.44, 0.46, 0.022); g.fill(); circle(g, 0.56, 0.46, 0.022); g.fill();
  g.strokeStyle = '#2b2b2b'; g.lineWidth = 0.018; g.beginPath(); g.arc(0.5, 0.5, 0.05, 0.2, Math.PI - 0.2); g.stroke();
}
