/* ============================================================================
 * 黄金样本生成器 · 界面原型.html @ proto-0.14
 *
 * 用法：用 Chrome 打开 界面原型.html → F12 → Console → 整段粘贴 → 回车。
 *      末尾会自动下载 plans.json（只含两条「黄金」方案，已归一化）。
 *      跑完把 plans.json 放到本目录，与 README.md 的指纹表核对。
 *
 * 为什么要脚本：画布尺寸由 gridSpec() 从容器反推，手拖窗口对不准，
 * 换个缩放比例就差一两格，样本立刻不可复现。
 *
 * 注意：运行期间不要调整窗口大小 —— resize 会触发 layoutCanvas() 按窗口重算网格，
 *      刚设好的 17×12 会被立刻覆盖。
 * ==========================================================================*/
(() => {
  const SPECS = [
    { C: 17, R: 12 },
    { C: 17, R: 11 },
  ];

  const KING_CELLS  = 54;
  const ODD_CELLS   = 30;
  const ODD_KP      = 6;
  const MATES       = ["wheat", "cabbage", "eggplant"];
  const EXPECT = { planted: 84, windows: 9, zones: 2, king: [10, 6], odd: [6, 5] };

  const report = [];

  /* 清掉上一次的黄金方案，重跑不累积（方案库上限 20，留着会顶掉别的） */
  PLANS = PLANS.filter(p => !String(p.name || "").startsWith("黄金 "));
  persistPlans();

  for (const { C, R } of SPECS) {
    const TAG = `${C}x${R}`;

    /* 1 · 设尺寸：不动窗口，直接改网格 */
    reflowGrid(GRID.crop, C, R);
    reflowGrid(GRID.flower, C, R);
    canvas.style.width  = (OX * 2 + C * PITCH) + "px";
    canvas.style.height = (OY + R * PITCH + 6) + "px";
    GRID.crop.cells   = Array.from({ length: C * R }, () => []);
    GRID.flower.cells = Array.from({ length: C * R }, () => []);
    zones.crop = []; zones.flower = [];
    setScene("crop");

    /* 2 · 果王：三排构造，确定性，不用退火 */
    const kp = kingPlan(KING_CELLS, C, R);
    if (!kp) { console.error(`✗ ${TAG} 果王排不出：${KING_CELLS} 格至少要 3 行 × 4 列`); continue; }
    const kb = buildKingBoard(kp);
    const p1 = findFreeRect(GRID.crop, kb.W, kb.H, KING_GAP);
    if (!p1) { console.error(`✗ ${TAG} 左上角放不下果王`); continue; }
    for (let y = 0; y < kb.H; y++) for (let x = 0; x < kb.W; x++) {
      const t = kb.rows[y][x];
      if (!t) continue;
      GRID.crop.cells[(p1.y + y) * C + (p1.x + x)] = t === "plain" ? ["tomato"] : ["tomato", t];
    }
    zones.crop.push({ x: p1.x, y: p1.y, cols: kb.W, rows: kb.H, gen: true,
      label: `果王线 · 番茄 · ${kb.windows.length} 窗口` });

    /* 3 · 奇异：同一颗确定性种子（mulberry32） */
    let res = null, p2 = null;
    try { res = runSolver(ODD_CELLS, 3, wSameOf(ODD_KP)); } catch (e) { console.warn(`${TAG} 奇异跳过`, e); }
    if (res) {
      res.target = "tomato";
      res.mates  = MATES.slice();
      const W = Math.min(res.W, C), H = Math.min(res.H, R);
      p2 = findFreeRect(GRID.crop, W, H, 1);
      if (p2) {
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * res.W + x;
          if (i >= res.n) continue;
          const v = res.board[i];
          GRID.crop.cells[(p2.y + y) * C + (p2.x + x)] = v === 0 ? ["tomato"] : [res.mates[v - 1]];
        }
        zones.crop.push({ x: p2.x, y: p2.y, cols: W, rows: H, gen: true,
          label: `自动布局 · 番茄 · ${W}×${H}` });
      } else {
        console.warn(`${TAG} 奇异放不下，本次只留果王`);
      }
    }

    /* 4 · 重绘 + 存方案（名字会被 savePlan 截到 18 字，属原型行为） */
    redrawScene();
    select(GRID.crop);
    savePlan(`黄金 ${TAG} · 果王 ${KING_CELLS}${p2 ? ` + 奇异 ${ODD_CELLS}` : ""}`);

    /* 5 · 就地自检 */
    const planted = areaOf(GRID.crop);
    const ok = planted === EXPECT.planted && zones.crop.length === EXPECT.zones &&
               kb.windows.length === EXPECT.windows;
    report.push({ TAG, ok, planted, windows: kb.windows.length, zones: zones.crop.length,
      king: [kb.W, kb.H, p1.x, p1.y], odd: p2 ? [res.W, res.H, p2.x, p2.y] : null });
    console.log(
      `${ok ? "✓" : "✗"} ${TAG} · 画布 ${C}×${R} · 已种 ${planted} 格 · zones ${zones.crop.length} 条\n` +
      `   果王 ${kb.W}×${kb.H} @ (${p1.x},${p1.y}) · ${kb.windows.length} 窗口` +
      (p2 ? ` · 奇异 ${res.W}×${res.H} @ (${p2.x},${p2.y})` : " · 奇异 未放置")
    );
  }

  if (report.some(r => !r.ok)) {
    return console.error("✗ 指纹对不上 README，先排查再导出：", report);
  }

  /* 6 · 导出：只取两条黄金方案，id 固定、删 ts、按名字排序 → 重跑逐字节一致 */
  const gold = JSON.parse(localStorage.getItem("xbgd.plans") || "[]")
    .filter(p => String(p.name || "").startsWith("黄金 "))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(p => {
      const tag = (String(p.name).match(/\d+x\d+/) || ["unknown"])[0];
      return { id: `gold-${tag}`, name: p.name, dim: p.dim, budget: p.budget,
               crop: p.crop, flower: p.flower };   /* ts 不写，id 归一化 */
    });

  if (gold.length !== SPECS.length) {
    return console.error(`✗ 期望 ${SPECS.length} 条黄金方案，实际 ${gold.length} 条：${gold.map(p => p.name)}`);
  }

  const blob = new Blob([JSON.stringify(gold, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "plans.json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);

  console.log(`↓ plans.json · ${(blob.size / 1024).toFixed(1)} KB · ${gold.length} 条 · 放到 docs/golden/proto-0.14/`);
})();
