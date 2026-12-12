import hero from '../data/hero.json';
import enemies from '../data/enemies.json';
import upgrades from '../data/upgrades.json';
import potentials from '../data/potentials.json';
import gates from '../data/gates.json';
import type { GameData } from './systems/types';

export const DATA: GameData = { hero, enemies, upgrades, potentials, gates };
