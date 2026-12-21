import { formatKg } from '../domain/numbers';
import type { Db } from './types';

const HEADER = ['date', 'day_label', 'workout_type', 'exercise', 'muscle_group', 'set', 'weight_kg', 'per_hand', 'reps'];

function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Full history as CSV, one row per set, oldest first. */
export async function exportCsv(db: Db): Promise<string> {
  const rows = await db.getAllAsync<{
    date: string;
    day_label: string;
    workout_type: string | null;
    exercise: string;
    muscle_group: string;
    set_number: number;
    weight_kg: number;
    per_hand: number;
    reps: number;
  }>(
    `SELECT s.date, d.name AS day_label, t.name AS workout_type,
            x.name AS exercise, x.muscle_group, st.position AS set_number,
            st.weight_kg, x.per_hand, st.reps
       FROM sets st
       JOIN entries e ON e.id = st.entry_id
       JOIN sessions s ON s.id = e.session_id
       JOIN day_labels d ON d.id = s.day_label_id
       LEFT JOIN workout_types t ON t.id = s.workout_type_id
       JOIN exercises x ON x.id = e.exercise_id
      ORDER BY s.date, s.id, e.position, e.id, st.position`,
    [],
  );
  const lines = [HEADER.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.date,
        row.day_label,
        row.workout_type,
        row.exercise,
        row.muscle_group,
        row.set_number,
        formatKg(row.weight_kg),
        row.per_hand ? 'yes' : 'no',
        row.reps,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
