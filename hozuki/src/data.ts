import squad from '../data/squad.json';
import enemies from '../data/enemies.json';
import gates from '../data/gates.json';
import statues from '../data/statues.json';
import potentials from '../data/potentials.json';
import weapons from '../data/weapons.json';
import type { GameData } from './systems/types';

export const DATA: GameData = { squad, enemies, gates, statues, potentials, weapons };
