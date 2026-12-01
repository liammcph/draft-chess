// Saved armies for Preset mode, stored in this browser.
// Items use White's point of view (ranks 1–2); the server mirrors them for Black.
import { store, uid } from './dom.js';
import { pieceCost, RULES } from '/shared/config.js';
import { validateArmy, newGameState } from '/shared/engine.js';

const KEY = 'dc.armies';
const SEL = 'dc.selectedArmy';

export const SAMPLE_ARMIES = [
  {
    id: 'sample-classic', name: 'Classic', sample: true,
    items: [
      { type: 'rook', squares: ['a1'] }, { type: 'knight', squares: ['b1'] }, { type: 'bishop', squares: ['c1'] },
      { type: 'queen', squares: ['d1'] }, { type: 'bishop', squares: ['f1'] }, { type: 'knight', squares: ['g1'] },
      { type: 'rook', squares: ['h1'] }, { type: 'warden', squares: ['d2'] }, { type: 'hunter', squares: ['e1'] },
    ],
  },
  {
    id: 'sample-variety', name: 'Variety pack', sample: true,
    items: [
      { type: 'bomber', squares: ['a1'] }, { type: 'hunter', squares: ['b1'] }, { type: 'discus', squares: ['c1'] },
      { type: 'medusa', squares: ['d1'] }, { type: 'domino', squares: ['e1', 'f1'] }, { type: 'hunter', squares: ['g1'] },
      { type: 'bomber', squares: ['h1'] }, { type: 'warden', squares: ['d2'] }, { type: 'centurion', squares: ['f2'] },
      { type: 'skirmisher', squares: ['a2'] }, { type: 'skirmisher', squares: ['b2'] }, { type: 'skirmisher', squares: ['g2'] },
      { type: 'skirmisher', squares: ['h2'] },
    ],
  },
  {
    id: 'sample-heavy', name: 'Heavy hitters', sample: true,
    items: [
      { type: 'rook', squares: ['a1'] }, { type: 'knight', squares: ['b1'] }, { type: 'medusa', squares: ['c1'] },
      { type: 'queen', squares: ['d1'] }, { type: 'hunter', squares: ['f1'] }, { type: 'knight', squares: ['g1'] },
      { type: 'rook', squares: ['h1'] }, { type: 'skirmisher', squares: ['d2'] },
    ],
  },
];

export const armyCost = (items) => items.reduce((a, it) => a + pieceCost(it.type), 0);
export const armyValid = (items) => validateArmy(newGameState('preset'), 'w', items).ok && armyCost(items) <= RULES.budget;

export function listArmies() {
  const mine = store.get(KEY, []).filter((a) => a && Array.isArray(a.items));
  return [...mine, ...SAMPLE_ARMIES];
}

export function saveArmy(army) {
  const mine = store.get(KEY, []).filter((a) => a.id !== army.id);
  const saved = { id: army.id && !army.sample ? army.id : uid().slice(0, 12), name: (army.name || 'My army').slice(0, 30), items: army.items };
  mine.unshift(saved);
  store.set(KEY, mine.slice(0, 30));
  return saved;
}

export function deleteArmy(id) {
  store.set(KEY, store.get(KEY, []).filter((a) => a.id !== id));
}

export function getArmy(id) {
  return listArmies().find((a) => a.id === id) || null;
}

export function selectedArmy() {
  return getArmy(store.get(SEL, null)) || listArmies()[0];
}

export function selectArmy(id) {
  store.set(SEL, id);
}
