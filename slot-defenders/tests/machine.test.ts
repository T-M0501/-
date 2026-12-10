import { describe, expect, it } from 'vitest';
import slotData from '../data/slot.json';
import { createRng, type Rng } from '../src/systems/rng';
import { drawSmall, scaleRare, SlotMachine, weightedPick, type BonusDef, type LotteryConfig, type MachineEvent } from '../src/systems/slot/machine';

const lottery = slotData.lottery as unknown as LotteryConfig;
const bonus = slotData.bonus as Record<'big' | 'reg', BonusDef>;
const rare = new Set(slotData.roles.filter((r) => (r as { rare?: boolean }).rare).map((r) => r.id));
const make = (cfg: LotteryConfig = lottery) => new SlotMachine(cfg, bonus, rare, { big: 'big', reg: 'reg' });

/** 常に同じ値を返す乱数（抽選を決め打ちしたいとき） */
const fixed = (v: number): Rng => ({
  next: () => v,
  range: (a, b) => a + v * (b - a),
  int: (a, b) => a + Math.floor(v * (b - a + 1)),
  chance: (p) => v < p,
  pick: (xs) => xs[0],
  getState: () => 0,
});

/** 告知の後は揃える（オートの狙い）、として1回転させる */
function spin(m: SlotMachine, rng: Rng): MachineEvent[] {
  const plan = m.beginSpin(rng);
  const aligned = !m.inBonus && m.carried && m.noticed && plan.small === null ? m.carried : null;
  return [...plan.events, ...m.endSpin(rng, aligned)];
}

describe('データの整合性', () => {
  it('小役の重みの合計は分母を超えない', () => {
    for (const table of Object.values(lottery.smallRoles)) {
      const sum = Object.values(table).reduce((a, b) => a + b, 0);
      expect(sum).toBeLessThan(lottery.denominator);
    }
  });
  it('抽選に出てくる役はすべて定義済み', () => {
    const ids = new Set(slotData.roles.map((r) => r.id));
    for (const table of Object.values(lottery.smallRoles)) for (const k of Object.keys(table)) expect(ids.has(k)).toBe(true);
    for (const mode of Object.values(lottery.bonusChance)) for (const k of Object.keys(mode)) expect(k === 'none' || ids.has(k)).toBe(true);
  });
  it('ステージの重みに出てくるステージはすべて定義済み', () => {
    for (const w of Object.values(lottery.stageWeights)) for (const k of Object.keys(w)) expect(k in slotData.stages).toBe(true);
    expect('prelude' in slotData.stages && 'big' in slotData.stages && 'reg' in slotData.stages).toBe(true);
  });
});

describe('抽選の基本', () => {
  it('小役は重みの順に区切って抽選する。残りはハズレ', () => {
    const table = { a: 100, b: 50 };
    expect(drawSmall(fixed(0), table, 1000)).toBe('a');
    expect(drawSmall(fixed(0.12), table, 1000)).toBe('b');
    expect(drawSmall(fixed(0.5), table, 1000)).toBeNull();
  });
  it('重み付きで1つ選ぶ', () => {
    expect(weightedPick(fixed(0), { x: 1, y: 3 })).toBe('x');
    expect(weightedPick(fixed(0.9), { x: 1, y: 3 })).toBe('y');
  });
});

describe('めぐり釜の状態', () => {
  it('当たったボーナスは揃うまで持ち越し、揃うとボーナスが始まって回転数で終わる', () => {
    const m = make({ ...lottery, notice: { ...lottery.notice, immediateChance: 1 } });
    m.carried = null;
    // 抽選で必ずBIGが当たるように、中段歯車の重複当選を使う
    const cfg = m as unknown as { cfg: LotteryConfig };
    cfg.cfg = {
      ...lottery,
      smallRoles: { ...lottery.smallRoles, normal: {} },
      bonusChance: { ...lottery.bonusChance, normal: { none: [1, 0] } },
      notice: { ...lottery.notice, immediateChance: 1 },
    };
    const rng = createRng(1);
    const plan = m.beginSpin(rng);
    expect(plan.events).toContainEqual({ type: 'flag', bonus: 'big', withRole: null });
    expect(plan.target).toBe('big');
    // 揃わなかった：持ち越し、この回の後に告知
    expect(m.endSpin(rng, null)).toContainEqual({ type: 'notice', ceiling: false });
    expect(m.carried).toBe('big');
    // 次の回で揃った
    m.beginSpin(rng);
    expect(m.endSpin(rng, 'big')).toContainEqual({ type: 'bonusStart', bonus: 'big' });
    expect(m.inBonus).toBe(true);
    expect(m.gamesSinceBonus).toBe(0);
    let ended = false;
    for (let i = 0; i < bonus.big.spins; i++) {
      expect(ended).toBe(false);
      m.beginSpin(rng);
      ended = m.endSpin(rng, null).some((e) => e.type === 'bonusEnd');
    }
    expect(ended).toBe(true);
    expect(m.inBonus).toBe(false);
  });

  it('小役とボーナスが同時に当たったら、その回は小役を優先して揃えにいく', () => {
    const m = make({
      ...lottery,
      smallRoles: { ...lottery.smallRoles, normal: { cherry_strong: lottery.denominator - 1 } },
      bonusChance: { ...lottery.bonusChance, normal: { cherry_strong: [1, 0] } },
    });
    const plan = m.beginSpin(createRng(3));
    expect(plan.small).toBe('cherry_strong');
    expect(plan.target).toBe('cherry_strong');
    expect(m.carried).toBe('big');
  });

  it('天井（安全弁）：ボーナスなしで決まった回転数に達すると、BIGが当たって即告知', () => {
    const m = make({ ...lottery, bonusChance: { normal: {}, high: {}, super: {} } as LotteryConfig['bonusChance'] });
    const rng = createRng(5);
    let ceilingAt = -1;
    for (let i = 1; i <= lottery.ceilingSpins + 5 && ceilingAt < 0; i++) {
      if (m.beginSpin(rng).events.some((e) => e.type === 'notice' && e.ceiling)) ceilingAt = i;
      m.endSpin(rng, null);
    }
    expect(ceilingAt).toBe(lottery.ceilingSpins);
    expect(m.carried).toBe(lottery.ceilingBonus);
    expect(m.noticed).toBe(true);
  });

  it('レア役でモードが上がり、上がったらステージを選び直す', () => {
    const m = make({
      ...lottery,
      smallRoles: { ...lottery.smallRoles, normal: { cherry_strong: lottery.denominator - 1 } },
      bonusChance: { normal: {}, high: {}, super: {} } as LotteryConfig['bonusChance'],
      modeUp: { ...lottery.modeUp, normal: { cherry_strong: { super: 1 } } },
      notice: { ...lottery.notice, fakePreludeChance: { normal: 0, high: 0, super: 0 } },
      stageWeights: { ...lottery.stageWeights, super: { furnace: 1 } },
    });
    const events = m.beginSpin(createRng(9)).events;
    expect(m.mode).toBe('super');
    expect(events).toContainEqual({ type: 'mode', from: 'normal', to: 'super' });
    expect(events).toContainEqual({ type: 'stage', stage: 'furnace' });
  });

  it('前兆：当たってすぐ告知しないときは前兆ステージを経て告知する', () => {
    const m = make({
      ...lottery,
      smallRoles: { ...lottery.smallRoles, normal: {} },
      bonusChance: { ...lottery.bonusChance, normal: { none: [0, 1] } },
      notice: { ...lottery.notice, immediateChance: 0, preludeSpins: [3, 3] },
    });
    const rng = createRng(4);
    const first = m.beginSpin(rng).events;
    expect(first).toContainEqual({ type: 'preludeStart' });
    expect(m.stage).toBe('prelude');
    const all: MachineEvent[] = [...m.endSpin(rng, null)];
    for (let i = 0; i < 2; i++) {
      m.beginSpin(rng);
      all.push(...m.endSpin(rng, null));
    }
    expect(all.filter((e) => e.type === 'notice')).toHaveLength(1);
    expect(m.noticed).toBe(true);
  });

  it('同じシードなら同じ結果（再現できる）', () => {
    const run = () => {
      const m = make();
      const rng = createRng(77);
      const log: string[] = [];
      for (let i = 0; i < 2000; i++) for (const e of spin(m, rng)) log.push(`${i}:${e.type}`);
      return log;
    };
    expect(run()).toEqual(run());
  });

  it('長く回すと、ボーナスの合算確率はおおむね1/60〜1/120、天井まで行くのはまれ', () => {
    const m = make();
    const rng = createRng(12345);
    let normal = 0;
    let bonuses = 0;
    let ceilings = 0;
    for (let i = 0; i < 300000; i++) {
      if (!m.inBonus) normal++;
      for (const e of spin(m, rng)) {
        if (e.type === 'bonusStart') bonuses++;
        if (e.type === 'notice' && e.ceiling) ceilings++;
      }
    }
    const per = normal / bonuses;
    expect(per).toBeGreaterThan(60);
    expect(per).toBeLessThan(120);
    expect(ceilings / bonuses).toBeLessThan(0.05);
  });
});

describe('モードの持ち時間（modeGames）', () => {
  it('高確は決まった回転数のあいだ続き、使い切ると通常へ戻る', () => {
    // 小役もボーナスも引かない乱数（0.999…）で回す
    const cfg: LotteryConfig = { ...lottery, notice: { ...lottery.notice, fakePreludeChance: { normal: 0, high: 0, super: 0 } } };
    const m = make(cfg);
    m.restore({ ...m.snapshot(), mode: 'high', modeLeft: undefined });
    const games = cfg.modeGames!.high!.games;
    const rng = fixed(0.99999);
    for (let i = 0; i < games - 1; i++) {
      spin(m, rng);
      expect(m.mode).toBe('high');
    }
    spin(m, rng);
    expect(m.mode).toBe('normal');
  });
  it('残り回転はセーブに入り、戻すと続きから数える', () => {
    const m = make();
    m.restore({ ...m.snapshot(), mode: 'super', modeLeft: 3 });
    expect(m.snapshot().modeLeft).toBe(3);
  });
});

describe('倍掛け（レア役の確率を上げる）', () => {
  it('scaleRare はレア役だけを倍にする', () => {
    expect(scaleRare({ bell: 100, suika: 10 }, new Set(['suika']), 1.5)).toEqual({ bell: 100, suika: 15 });
  });
});

describe('ボーナスのあとのモード', () => {
  it('keepModeThroughBonus なら、ボーナスの前の超高確と残り回転を保つ', () => {
    const m = make({ ...lottery, afterBonusMode: { normal: 1 }, keepModeThroughBonus: true });
    const s = m.snapshot();
    m.restore({ ...s, mode: 'super', modeLeft: 5, bonusGame: { type: 'big', spinsLeft: 1 } });
    const rng = createRng(3);
    m.beginSpin(rng);
    expect(m.endSpin(rng, null).some((e) => e.type === 'bonusEnd')).toBe(true);
    expect(m.mode).toBe('super');
    expect(m.snapshot().modeLeft).toBe(5);
  });
  it('keepModeThroughBonus が無ければ、afterBonusMode で決め直す', () => {
    const m = make({ ...lottery, afterBonusMode: { normal: 1 }, keepModeThroughBonus: false });
    m.restore({ ...m.snapshot(), mode: 'super', modeLeft: 5, bonusGame: { type: 'big', spinsLeft: 1 } });
    const rng = createRng(3);
    m.beginSpin(rng);
    m.endSpin(rng, null);
    expect(m.mode).toBe('normal');
  });
});
