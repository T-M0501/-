// コンベア開拓団：数値はすべてここに置く（コードに直接書かない）
export const CONFIG = {
  board: {
    cols: 8,
    rows: 12,
    hub: { x: 3, y: 5 }, // 出荷所（2×2マス）の左上
  },
  start: {
    coins: 50,
    gauge: 100,
  },
  gauge: {
    max: 100,
    grace: 20,          // 最初の準備時間（秒）。この間はゲージが減らない
    baseDrain: 0.45,    // 準備時間のあとの1秒あたりの減り
    drainPerMinute: 0.28, // 1分ごとに増える減り
    warnBelow: 25,      // これより下で警告音
    warnInterval: 1.4,
  },
  cost: { belt: 1, drill: 10, furnace: 15, asm: 30 },
  refundRate: 0.5,       // 撤去で戻る割合（コンベアは全額）
  speed: {
    belt: 2,             // コンベアが1秒に運ぶマス数
    drill: 2,            // 採掘機が1個掘る秒数
    furnace: 2,          // 精錬炉が1個作る秒数
    asm: 3,              // 組立機が1個作る秒数
  },
  asmStock: 3,           // 組立機がためておける材料（種類ごと）
  items: {
    ore_i: { name: '鉄鉱石', value: 1, gauge: 1.5 },
    ore_c: { name: '銅鉱石', value: 1, gauge: 1.5 },
    plate: { name: '鉄板', value: 3, gauge: 4 },
    wire:  { name: '銅線', value: 3, gauge: 4 },
    chip:  { name: '回路', value: 12, gauge: 16 },
  },
  recipes: {
    furnace: { ore_i: 'plate', ore_c: 'wire' },
    asm: { inputs: ['plate', 'wire'], output: 'chip' },
  },
  order: {
    interval: 40,        // 注文が変わる秒数
    multiplier: 2,
    // 経過秒数ごとの注文の候補（同じ物を複数入れると出やすくなる）
    pools: [
      { until: 60, items: ['ore_i', 'ore_c'] },
      { until: 180, items: ['ore_i', 'ore_c', 'plate', 'wire', 'plate', 'wire'] },
      { until: Infinity, items: ['plate', 'wire', 'chip', 'chip'] },
    ],
  },
  map: {
    // 鉱床のかたまり：[種類, 出荷所からの最小距離, 最大距離]
    clusters: [
      ['ore_i', 2, 3],
      ['ore_c', 2, 4],
      ['ore_i', 3, 8],
      ['ore_c', 3, 8],
      ['any', 4, 9],
    ],
    clusterMin: 3,
    clusterMax: 5,
    hubMargin: 2,        // 出荷所からこの距離未満には鉱床を置かない
  },
  ui: {
    toastMs: 1400,
    maxFloats: 24,
    step: 1 / 30,        // 計算の刻み（秒）
  },
  storageKey: 'conveyorKaitakudan_best',
};
