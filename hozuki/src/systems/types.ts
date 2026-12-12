import type heroJson from '../../data/hero.json';
import type enemiesJson from '../../data/enemies.json';
import type upgradesJson from '../../data/upgrades.json';
import type potentialsJson from '../../data/potentials.json';
import type gatesJson from '../../data/gates.json';

export type HeroData = typeof heroJson;
export type EnemiesData = typeof enemiesJson;
export type UpgradesData = typeof upgradesJson;
export type PotentialsData = typeof potentialsJson;
export type GatesData = typeof gatesJson;
export type GateOption = GatesData['options'][number];

export interface GameData {
  hero: HeroData;
  enemies: EnemiesData;
  upgrades: UpgradesData;
  potentials: PotentialsData;
  gates: GatesData;
}

/** id → レベル */
export type Levels = Record<string, number>;

/** 鳥居の門で得た効果（stat → 合計値） */
export type Buffs = Record<string, number>;
