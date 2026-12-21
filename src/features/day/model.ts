import { listDayLabels, listExercises, listWorkoutTypes } from '../../db/catalog';
import {
  compareSession,
  findLabelTemplate,
  findLastTime,
  findTemplateSession,
  lookupExercise,
  type ExerciseLookup,
  type PastEntry,
  type TemplateSession,
} from '../../db/history';
import { getPlan } from '../../db/plans';
import { getSession, listSessionsOnDate, type SessionDetail, type SessionEntry } from '../../db/sessions';
import { getBackupStatus, type BackupStatus } from '../../db/settings';
import { suggestScope, type ScopeSuggestion } from '../../db/suggestions';
import type { Db } from '../../db/types';
import type { DayLabel, Exercise, LocalDate, Scope, WorkoutType } from '../../domain/types';

export interface DayBasics {
  sessions: SessionDetail[];
  labels: DayLabel[];
  types: WorkoutType[];
  suggestion: ScopeSuggestion | null;
  backup: BackupStatus;
}

export async function loadDayBasics(db: Db, date: LocalDate, now: Date): Promise<DayBasics> {
  return {
    sessions: await listSessionsOnDate(db, date),
    labels: await listDayLabels(db),
    types: await listWorkoutTypes(db),
    suggestion: await suggestScope(db, date),
    backup: await getBackupStatus(db, now),
  };
}

/** One exercise of the "LAST LEG DAY · STRENGTH" preview, with last time's sets. */
export interface PreviewItem {
  exercise: Exercise;
  last: PastEntry | null;
}

export interface StartModel {
  /** Last session in this label + type, for "Load last …". */
  template: TemplateSession | null;
  preview: PreviewItem[];
  /** No history in this label + type: "Copy exercise list from Leg Day · Strength (Dec 14)". */
  labelTemplate: TemplateSession | null;
}

export async function loadStart(db: Db, date: LocalDate, scope: Scope): Promise<StartModel> {
  const anchor = { date };
  const template = await findTemplateSession(db, scope, anchor);
  const exercises = new Map((await listExercises(db, { includeArchived: true })).map((e) => [e.id, e]));
  const preview: PreviewItem[] = [];
  for (const { exerciseId } of template?.exercises ?? []) {
    const exercise = exercises.get(exerciseId);
    if (exercise) preview.push({ exercise, last: await findLastTime(db, exerciseId, scope, anchor) });
  }
  return {
    template,
    preview,
    labelTemplate: template ? null : await findLabelTemplate(db, scope.dayLabelId, anchor),
  };
}

export interface WorkoutRow {
  exercise: Exercise;
  status: 'done' | 'pending' | 'skipped';
  /** Saved sets and their comparison (done rows). */
  entry?: SessionEntry;
  lookup: ExerciseLookup;
}

export interface WorkoutModel {
  session: SessionDetail;
  /** "vs Mon, Dec 14". */
  previousDate: LocalDate | null;
  counts: { up: number; same: number; down: number; baseline: number };
  /** Done and pending, in workout order: the checklist first, extra exercises after. */
  rows: WorkoutRow[];
  skipped: WorkoutRow[];
  next: WorkoutRow | null;
  logged: number;
  total: number;
}

export async function loadWorkout(db: Db, sessionId: number): Promise<WorkoutModel> {
  const session = await getSession(db, sessionId);
  const scope = { dayLabelId: session.dayLabelId, workoutTypeId: session.workoutTypeId };
  const anchor = { date: session.date, sessionId };
  const comparison = await compareSession(db, sessionId);
  const plan = await getPlan(db, sessionId);
  const exercises = new Map((await listExercises(db, { includeArchived: true })).map((e) => [e.id, e]));
  const done = new Map(comparison.entries.map((item) => [item.entry.exerciseId, item]));

  const rows: WorkoutRow[] = [];
  const skipped: WorkoutRow[] = [];
  for (const item of plan) {
    const exercise = exercises.get(item.exerciseId);
    if (!exercise) continue;
    const saved = done.get(item.exerciseId);
    if (saved) {
      rows.push({ exercise, status: 'done', entry: saved.entry, lookup: saved.lookup });
      done.delete(item.exerciseId);
      continue;
    }
    const lookup = await lookupExercise(db, item.exerciseId, scope, anchor, []);
    (item.skipped ? skipped : rows).push({ exercise, status: item.skipped ? 'skipped' : 'pending', lookup });
  }
  for (const saved of comparison.entries) {
    const exercise = exercises.get(saved.entry.exerciseId);
    if (exercise && done.has(saved.entry.exerciseId)) {
      rows.push({ exercise, status: 'done', entry: saved.entry, lookup: saved.lookup });
    }
  }

  const logged = rows.filter((row) => row.status === 'done').length;
  return {
    session,
    previousDate: comparison.previousDate,
    counts: comparison.counts,
    rows,
    skipped,
    next: rows.find((row) => row.status === 'pending') ?? null,
    logged,
    total: rows.length,
  };
}
