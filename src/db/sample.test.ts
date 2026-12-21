import { createTestDb } from '../test-utils/sqljs-db';
import { listDayLabels } from './catalog';
import { getCalendarMonth } from './history';
import { loadSampleHistory } from './sample';
import { suggestScope } from './suggestions';

it('sample history loads and makes today (a Monday) suggest Leg Day · Strength', async () => {
  const db = await createTestDb();
  await loadSampleHistory(db, '2026-12-21');
  expect((await listDayLabels(db)).map((l) => l.name)).toEqual(['Leg Day', 'Chest + Forearms', 'Back + Biceps']);
  expect(await getCalendarMonth(db, 2026, 12)).toHaveLength(6);
  expect(await suggestScope(db, '2026-12-21')).toMatchObject({ dayLabelName: 'Leg Day', workoutTypeName: 'Strength' });
});
