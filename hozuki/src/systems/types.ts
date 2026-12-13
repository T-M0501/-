import type squadJson from '../../data/squad.json';
import type enemiesJson from '../../data/enemies.json';
import type gatesJson from '../../data/gates.json';
import type statuesJson from '../../data/statues.json';
import type potentialsJson from '../../data/potentials.json';
import type weaponsJson from '../../data/weapons.json';

export type SquadData = typeof squadJson;
export type EnemiesData = typeof enemiesJson;
export type GatesData = typeof gatesJson;
export type StatuesData = typeof statuesJson;
export type PotentialsData = typeof potentialsJson;
export type WeaponsData = typeof weaponsJson;
export type Weapon = WeaponsData['weapons'][number];

export interface GameData {
  squad: SquadData;
  enemies: EnemiesData;
  gates: GatesData;
  statues: StatuesData;
  potentials: PotentialsData;
  weapons: WeaponsData;
}

/** id → レベル */
export type Levels = Record<string, number>;
