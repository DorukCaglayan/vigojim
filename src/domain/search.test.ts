import { PRESET_ALIASES, PRESET_EXERCISES } from '../db/seed';
import { findSimilar, hasExactMatch, normalizeSearchText, searchExercises } from './search';

const items = PRESET_EXERCISES.map(([name]) => ({
  name,
  aliases: PRESET_ALIASES.filter(([exercise]) => exercise === name).map(([, alias]) => alias),
}));
const names = (query: string) => searchExercises(items, query).map((item) => item.name);

describe('searchExercises', () => {
  it('matches word prefixes in any order', () => {
    expect(names('inc dumb')).toEqual(['Incline Dumbbell Curl', 'Incline Dumbbell Press']);
    expect(names('press leg')).toEqual(['Leg Press']);
  });

  it('expands gym shorthand', () => {
    expect(names('incline db')).toEqual(['Incline Dumbbell Curl', 'Incline Dumbbell Press']);
    expect(names('bb row')).toEqual(['Barbell Row']);
  });

  it('finds aliases', () => {
    expect(names('rdl')[0]).toBe('Romanian Deadlift');
    expect(names('ohp')[0]).toBe('Overhead Press');
    expect(names('leg curl')).toContain('Lying Leg Curl');
  });

  it('tolerates a typo', () => {
    expect(names('benhc press')[0]).toBe('Bench Press');
    expect(names('squatt')).toContain('Squat');
  });

  it('puts an exact name first', () => {
    expect(names('squat')[0]).toBe('Squat');
    expect(names('Leg Press')[0]).toBe('Leg Press');
  });

  it('returns everything for an empty query and nothing for nonsense', () => {
    expect(searchExercises(items, '  ')).toHaveLength(items.length);
    expect(names('zzzz')).toEqual([]);
  });
});

describe('hasExactMatch', () => {
  it('matches names and aliases, ignoring case and punctuation', () => {
    expect(hasExactMatch(items, 'leg press')).toBe(true);
    expect(hasExactMatch(items, 'pull up')).toBe(true);
    expect(hasExactMatch(items, 'RDL')).toBe(true);
    expect(hasExactMatch(items, 'Pendulum Squat')).toBe(false);
    expect(hasExactMatch(items, '')).toBe(false);
  });
});

describe('findSimilar', () => {
  it('suggests names that share a word, closest first', () => {
    expect(findSimilar(items, 'Pendulum Squat').map((item) => item.name)).toEqual(['Squat', 'Hack Squat', 'Front Squat']);
  });

  it('suggests nothing for an unrelated name', () => {
    expect(findSimilar(items, 'Zzz Qqq')).toEqual([]);
  });
});

describe('normalizeSearchText', () => {
  it('lowercases and turns punctuation into spaces', () => {
    expect(normalizeSearchText(' Pull-Up ')).toBe('pull up');
    expect(normalizeSearchText('Chest + Forearms')).toBe('chest forearms');
  });
});

describe('search details', () => {
  const withCustom = [
    ...items,
    { name: 'Incline DB Press', aliases: [] },
    { name: 'DB Row', aliases: [] },
    { name: 'Şınav', aliases: [] },
  ];
  const find = (query: string) => searchExercises(withCustom, query).map((item) => item.name);

  it('finds a custom name that contains shorthand by its own text', () => {
    expect(find('incline db press')[0]).toBe('Incline DB Press');
    expect(find('db row')[0]).toBe('DB Row');
    expect(find('incline db press')).toContain('Incline Dumbbell Press');
  });

  it('matches joined spellings', () => {
    expect(find('pullup')[0]).toBe('Pull-Up');
    expect(find('pushup')[0]).toBe('Push-Up');
    expect(find('skullcrusher')[0]).toBe('Skull Crusher');
    expect(hasExactMatch(withCustom, 'pullup')).toBe(true);
  });

  it('matches plurals', () => {
    expect(find('pullups')).toContain('Pull-Up');
    expect(find('leg presses')).toContain('Leg Press');
  });

  it('ignores Turkish letters and accents', () => {
    expect(find('sinav')).toEqual(['Şınav']);
    expect(find('ŞINAV')).toEqual(['Şınav']);
    expect(find('göğüs')).toEqual([]);
  });

  it('suggests the preset for a joined spelling when creating', () => {
    expect(findSimilar(withCustom, 'Pullup')[0].name).toBe('Pull-Up');
  });
});
