import { describe, expect, it } from 'vitest';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import presentationData from '../data/presentations.json';
import slotData from '../data/slot.json';
import unitData from '../data/units.json';
import { Battle, type BattleConfig, type BattleEvent, type EnemyDef, type UnitDef } from '../src/systems/battle/battle';
import { createRng } from '../src/systems/rng';
import { SlotMachine, type BonusDef, type LotteryConfig, type SpinPlan } from '../src/systems/slot/machine';
import { pickEffect, situationOf, SITUATIONS, type PresentationConfig } from '../src/systems/slot/presentation';

const cfg = battleData as BattleConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];
const pres = presentationData as unknown as PresentationConfig;
const rare = new Set(slotData.roles.filter((r) => (r as { rare?: boolean }).rare).map((r) => r.id));

function run(b: Battle, ms: number, dt = 50): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < ms; t += dt) all.push(...b.step(dt));
  return all;
}

/** 開始の待ち時間を過ぎ、敵が何体か出たところまで進めた戦闘 */
function fighting(seed = 1): Battle {
  const b = new Battle(cfg, units, enemies, createRng(seed));
  run(b, cfg.floor.startDelayMs + cfg.floor.spawnIntervalMs * 3);
  return b;
}

describe('演出が起こす事件', () => {
  it('落雷：敵全員に最大体力の割合でダメージ', () => {
    const b = fighting();
    const foes = b.fighters.filter((f) => f.side === 'enemy');
    expect(foes.length).toBeGreaterThan(0);
    const before = foes.map((f) => f.hp);
    expect(b.strikeEnemies(0.35, 0.05)).toBe(foes.length);
    foes.forEach((f, i) => expect(f.hp).toBeCloseTo(before[i] - f.maxHp * 0.35));
    expect(b.step(1)).toContainEqual(expect.objectContaining({ type: 'strike' }));
  });

  it('回復：兵と拠点が回復し、最大値を超えない', () => {
    const b = fighting();
    b.spawnUnit('infantry', 1);
    const ally = b.fighters.find((f) => f.side === 'ally')!;
    ally.hp = 1;
    b.baseHp = 10;
    b.heal(0.5, 0.05);
    expect(ally.hp).toBeCloseTo(1 + ally.maxHp * 0.5);
    expect(b.baseHp).toBeCloseTo(10 + b.maxBaseHp * 0.05);
    b.heal(5, 5);
    expect(ally.hp).toBe(ally.maxHp);
    expect(b.baseHp).toBe(b.maxBaseHp);
  });

  it('定刻警報：この階層の敵が増える', () => {
    const b = fighting();
    const left = b.enemiesLeft;
    expect(b.reinforceEnemies(3)).toBe(3);
    expect(b.enemiesLeft).toBe(left + 3);
  });

  it('援軍：満員でも1体だけ上限を超えて出撃できる', () => {
    const b = fighting();
    for (let i = 0; i < b.maxUnits; i++) b.spawnUnit('drone', 1);
    expect(b.spawnUnit('drone', 1)).toBeNull();
    expect(b.spawnReinforcement('heavy_mech', 3)).not.toBeNull();
    expect(b.spawnReinforcement('heavy_mech', 3)).toBeNull();
  });
});

describe('ガラクタの防壁', () => {
  const per = cfg.junkWall.junkPerWall;

  it('決まった数のガラクタが溜まると防壁を積み、余りは残る', () => {
    const b = fighting();
    expect(b.addJunk(per - 1)).toBe(0);
    expect(b.wall).toBeNull();
    expect(b.addJunk(2)).toBe(1);
    expect(b.wall).not.toBeNull();
    expect(b.junk).toBe(1);
  });

  it('防壁は兵の数に入らず、敵は防壁を越えられない', () => {
    const b = fighting();
    b.addJunk(per);
    const wall = b.wall!;
    expect(b.allyCount).toBe(0);
    // 防壁を積んだ時点ですでに防壁より下にいた敵は対象外
    const below = new Set(b.fighters.filter((f) => f.side === 'enemy' && f.y >= wall.y).map((f) => f.id));
    let crossed = false;
    const hp0 = wall.hp;
    for (let t = 0; t < 20000 && b.wall; t += 50) {
      b.step(50);
      if (b.fighters.some((f) => f.side === 'enemy' && !below.has(f.id) && f.y > wall.y)) crossed = true;
    }
    expect(crossed).toBe(false);
    expect(wall.hp).toBeLessThan(hp0);
  });

  it('防壁があるときにもう一度積むと、修理して厚くなる（上限あり）', () => {
    const b = fighting();
    b.addJunk(per);
    const w = b.wall!;
    const one = w.maxHp;
    w.hp = one / 2;
    b.addJunk(per);
    expect(b.wall).toBe(w);
    expect(w.maxHp).toBeCloseTo(one * 2);
    expect(w.hp).toBeCloseTo(one * 1.5);
    b.addJunk(per * 5);
    expect(w.maxHp).toBeCloseTo(one * cfg.junkWall.maxHpStack);
  });
});

describe('演出の抽選', () => {
  const plan = (p: Partial<SpinPlan>): SpinPlan => ({ small: null, target: null, events: [], ...p });

  it('状況：ボーナスが当たった回 > レア役 > 小役 > ハズレ。ボーナス中は別', () => {
    expect(situationOf(plan({ small: 'suika', events: [{ type: 'flag', bonus: 'big', withRole: 'suika' }] }), false, rare)).toBe('bonus');
    expect(situationOf(plan({ small: 'suika' }), false, rare)).toBe('rare');
    expect(situationOf(plan({ small: 'bell' }), false, rare)).toBe('small');
    expect(situationOf(plan({}), false, rare)).toBe('hazure');
    expect(situationOf(plan({}), true, rare)).toBe('bonusGame');
  });

  it('データ：どの状況にも、選ばれうる演出がある。確率は0〜1', () => {
    for (const s of SITUATIONS) {
      expect(pres.fireChance[s]).toBeGreaterThanOrEqual(0);
      expect(pres.fireChance[s]).toBeLessThanOrEqual(1);
      expect(pres.effects.some((e) => e.weights[s] > 0)).toBe(true);
    }
  });

  it('手で回すと演出が起きやすい', () => {
    const count = (manual: boolean) => {
      const rng = createRng(3);
      let n = 0;
      for (let i = 0; i < 20000; i++) if (pickEffect(pres, 'hazure', manual, rng)) n++;
      return n;
    };
    expect(count(true)).toBeGreaterThan(count(false) * 1.3);
  });

  it('期待度：定刻警報・援軍は、出たらボーナスの見込みが高い（長く回して数える）', () => {
    const m = new SlotMachine(slotData.lottery as unknown as LotteryConfig, slotData.bonus as Record<'big' | 'reg', BonusDef>, rare, {
      big: 'big',
      reg: 'reg',
    });
    const rng = createRng(99);
    const seen: Record<string, { all: number; bonus: number }> = {};
    for (let i = 0; i < 200000; i++) {
      const inBonus = m.inBonus;
      const p = m.beginSpin(rng);
      const s = situationOf(p, inBonus, rare);
      const e = pickEffect(pres, s, false, rng);
      if (e && s !== 'bonusGame') {
        seen[e.id] ??= { all: 0, bonus: 0 };
        seen[e.id].all++;
        if (s === 'bonus') seen[e.id].bonus++;
      }
      m.endSpin(rng, !inBonus && m.carried && m.noticed && p.small === null ? m.carried : null);
    }
    const rate = (id: string) => seen[id].bonus / seen[id].all;
    expect(rate('warning')).toBeGreaterThan(0.3);
    expect(rate('cutin')).toBeGreaterThan(rate('steam'));
    expect(rate('whisper')).toBeLessThan(0.15);
  });
});
