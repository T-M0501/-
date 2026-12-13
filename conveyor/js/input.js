// 指の操作を「マスへの操作」に変える。
// タップ → onDown(マス)。なぞる → onStep(前のマス, 次のマス) を1マスずつ。離す → onUp()
export function attachBoardInput(canvas, getGridSize, handlers) {
  let active = null;

  const cellAt = (e, clamp) => {
    const r = canvas.getBoundingClientRect();
    const { cols, rows } = getGridSize();
    const ts = r.width / cols;
    let x = Math.floor((e.clientX - r.left) / ts);
    let y = Math.floor((e.clientY - r.top) / ts);
    if (clamp) {
      x = Math.max(0, Math.min(cols - 1, x));
      y = Math.max(0, Math.min(rows - 1, y));
    } else if (x < 0 || y < 0 || x >= cols || y >= rows) return null;
    return { x, y };
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (active || !handlers.enabled()) return;
    const p = cellAt(e, false);
    if (!p) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
    active = { id: e.pointerId, x: p.x, y: p.y };
    handlers.onDown(p);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== active.id) return;
    e.preventDefault();
    const p = cellAt(e, true);
    // 指が速く動いて何マスも飛んだときも、1マスずつ順に処理する
    while (active.x !== p.x || active.y !== p.y) {
      const a = { x: active.x, y: active.y };
      const b = { x: a.x, y: a.y };
      if (p.x !== a.x) b.x += Math.sign(p.x - a.x);
      else b.y += Math.sign(p.y - a.y);
      handlers.onStep(a, b);
      active.x = b.x; active.y = b.y;
    }
  });

  const end = (e) => {
    if (!active || e.pointerId !== active.id) return;
    active = null;
    handlers.onUp();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

// ダブルタップ拡大・ピンチ拡大・引っぱって更新・長押しメニューを止める
export function preventBrowserGestures() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('contextmenu', stop);
  document.addEventListener('gesturestart', stop);
  document.addEventListener('gesturechange', stop);
  document.addEventListener('dblclick', stop);
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1 || !e.target.closest('.scroll')) e.preventDefault();
  }, { passive: false });
  let lastEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    if (now - lastEnd < 320 && e.target.closest('#stage')) e.preventDefault();
    lastEnd = now;
  }, { passive: false });
}
