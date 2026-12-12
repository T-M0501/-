import type heroJson from '../../data/hero.json';
import type enemiesJson from '../../data/enemies.json';
import type upgradesJson from '../../data/upgrades.json';
import type potentialsJson from '../../data/potentials.json';

export type HeroData = typeof heroJson;
export type EnemiesData = typeof enemiesJson;
export type UpgradesData = typeof upgradesJson;
export type PotentialsData = typeof potentialsJson;

export interface GameData {
  hero: HeroData;
  enemies: EnemiesData;
  upgrades: UpgradesData;
  potentials: PotentialsData;
}

/** id → レベル */
export type Levels = Record<string, number>;
