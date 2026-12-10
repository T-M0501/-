import { describe, expect, it } from 'vitest';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import idleData from '../data/idle.json';
import type { BattleConfig, EnemyDef } from '../src/systems/battle/battle';
import { expectedCoinsPerFloor, idleFloor, idleIncome, type IdleConfig } from '../src/systems/idle/idle';

const cfg = idleData as IdleConfig;
const battle = battleData as BattleConfig;
const enemies = enemyData.enemies as EnemyDef[];

describe('放置の収入', () => {
  it('1階層ぶんのコインの期待値は、高い階層ほど多い', () => {
    const f1 = expectedCoinsPerFloor(battle, enemies, 1);
    const f10 = expectedCoinsPerFloor(battle, enemies, 10);
    expect(f1).toBeGreaterThan(0);
    expect(f10).toBeGreaterThan(f1 * 2);
  });

  it('周回中はその階層、そうでなければ最後にクリアした階層', () => {
    expect(idleFloor(7, false)).toBe(6);
    expect(idleFloor(7, true)).toBe(7);
    expect(idleFloor(1, false)).toBe(1);
  });

  it('離れていた時間に比例し、上限で止まる', () => {
    const per = 100;
    const oneHour = idleIncome(cfg, per, 3600 * 1000);
    expect(oneHour.coins).toBe(Math.floor((per * cfg.efficiency * 3600) / cfg.secondsPerFloor));
    expect(oneHour.capped).toBe(false);
    const long = idleIncome(cfg, per, 100 * 3600 * 1000);
    expect(long.seconds).toBe(cfg.maxHours * 3600);
    expect(long.capped).toBe(true);
    // 永久強化で上限がのびる
    const longer = idleIncome(cfg, per, 100 * 3600 * 1000, 2);
    expect(longer.seconds).toBe((cfg.maxHours + 2) * 3600);
  });

  it('短い離席と、時計が戻っていたときは0', () => {
    expect(idleIncome(cfg, 100, (cfg.minAwaySeconds - 1) * 1000).coins).toBe(0);
    expect(idleIncome(cfg, 100, -5_000_000).coins).toBe(0);
  });
});
