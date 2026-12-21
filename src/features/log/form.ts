import { MAX_REPS, MAX_WEIGHT_KG, parseDecimal, parseReps, roundKg, formatKg } from '../../domain/numbers';
import { isUniform } from '../../domain/sets';
import type { SetData } from '../../domain/types';

/**
 * The Log sheet's form. Values are strings because the keypad edits them
 * character by character. `touched: false` = still the grey value prefilled
 * from last time; it is saved only when the user taps Save.
 */
export interface Field {
  value: string;
  touched: boolean;
}

export type FieldRef =
  | { kind: 'sets' }
  | { kind: 'reps' }
  | { kind: 'kg' }
  | { kind: 'rowKg'; index: number }
  | { kind: 'rowReps'; index: number };

export interface FormState {
  mode: 'uniform' | 'perSet';
  sets: Field;
  reps: Field;
  kg: Field;
  rows: { kg: Field; reps: Field }[];
  /** Field the keypad types into; `null` = keypad hidden. */
  focus: FieldRef | null;
  /** The next keystroke replaces the focused value instead of appending to it. */
  replaceNext: boolean;
}

export const MAX_FORM_SETS = 10;
export type Key = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'backspace';

const field = (value: string, touched: boolean): Field => ({ value, touched });
const kgText = (kg: number) => formatKg(kg);

/**
 * Starting state:
 * - editing a saved entry → its values, white;
 * - last time in scope → its values, grey;
 * - nothing to go on → a grey "3" sets and the keypad on Reps.
 * With only a reference from another type, fields start empty (keypad on Sets).
 */
export function initForm(options: { saved?: SetData[]; lastTime?: SetData[]; hasReference?: boolean }): FormState {
  const source = options.saved ?? options.lastTime;
  const touched = !!options.saved;
  if (source && source.length > 0) {
    if (isUniform(source)) {
      return {
        mode: 'uniform',
        sets: field(String(source.length), touched),
        reps: field(String(source[0].reps), touched),
        kg: field(kgText(source[0].weightKg), touched),
        rows: [],
        focus: null,
        replaceNext: true,
      };
    }
    const rows = source.map((set) => ({ kg: field(kgText(set.weightKg), touched), reps: field(String(set.reps), touched) }));
    return {
      mode: 'perSet',
      sets: field(String(rows.length), touched),
      reps: rows[0].reps,
      kg: rows[0].kg,
      rows,
      focus: null,
      replaceNext: true,
    };
  }
  return {
    mode: 'uniform',
    sets: field(options.hasReference ? '' : '3', false),
    reps: field('', false),
    kg: field('', false),
    rows: [],
    focus: options.hasReference ? { kind: 'sets' } : { kind: 'reps' },
    replaceNext: true,
  };
}

export function getField(state: FormState, ref: FieldRef): Field {
  switch (ref.kind) {
    case 'sets':
    case 'reps':
    case 'kg':
      return state[ref.kind];
    case 'rowKg':
      return state.rows[ref.index].kg;
    case 'rowReps':
      return state.rows[ref.index].reps;
  }
}

function setField(state: FormState, ref: FieldRef, next: Field): FormState {
  switch (ref.kind) {
    case 'sets':
    case 'reps':
    case 'kg':
      return { ...state, [ref.kind]: next };
    case 'rowKg':
      return { ...state, rows: state.rows.map((row, i) => (i === ref.index ? { ...row, kg: next } : row)) };
    case 'rowReps':
      return { ...state, rows: state.rows.map((row, i) => (i === ref.index ? { ...row, reps: next } : row)) };
  }
}

export function isKgField(ref: FieldRef): boolean {
  return ref.kind === 'kg' || ref.kind === 'rowKg';
}

export function sameRef(a: FieldRef | null, b: FieldRef): boolean {
  if (!a || a.kind !== b.kind) return false;
  return !('index' in a) || !('index' in b) || a.index === b.index;
}

/** Order the keypad's Next key walks through. */
export function fieldOrder(state: FormState): FieldRef[] {
  if (state.mode === 'uniform') return [{ kind: 'sets' }, { kind: 'reps' }, { kind: 'kg' }];
  return state.rows.flatMap((_, index): FieldRef[] => [
    { kind: 'rowKg', index },
    { kind: 'rowReps', index },
  ]);
}

export function focusField(state: FormState, ref: FieldRef | null): FormState {
  return { ...state, focus: ref, replaceNext: true };
}

/** Next field, or `null` on the last one (keypad hides; never saves). */
export function nextField(state: FormState): FormState {
  if (!state.focus) return state;
  const order = fieldOrder(state);
  const at = order.findIndex((ref) => sameRef(state.focus, ref));
  return focusField(state, at >= 0 && at < order.length - 1 ? order[at + 1] : null);
}

export function isLastField(state: FormState): boolean {
  const order = fieldOrder(state);
  return !!state.focus && sameRef(state.focus, order[order.length - 1]);
}

const MAX_CHARS = { kg: 6, reps: 3, sets: 2 };

export function pressKey(state: FormState, key: Key): FormState {
  const ref = state.focus;
  if (!ref) return state;
  const current = getField(state, ref);
  const kg = isKgField(ref);
  if (key === '.' && !kg) return state;

  let value: string;
  if (key === 'backspace') {
    value = state.replaceNext ? '' : current.value.slice(0, -1);
  } else {
    const base = state.replaceNext ? '' : current.value;
    if (key === '.' && base.includes('.')) return state;
    value = key === '.' && base === '' ? '0.' : base + key;
    const limit = kg ? MAX_CHARS.kg : ref.kind === 'sets' ? MAX_CHARS.sets : MAX_CHARS.reps;
    if (value.length > limit) return state;
  }
  let next = setField({ ...state, replaceNext: false }, ref, field(value, true));
  if (ref.kind === 'sets') next = resizeRows(next);
  return next;
}

function clampInt(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** ± buttons. Steps from the shown value (grey or white) and makes it white. */
export function step(state: FormState, ref: FieldRef, direction: 1 | -1, kgStep: number): FormState {
  const current = getField(state, ref);
  let value: string;
  if (isKgField(ref)) {
    const kg = parseDecimal(current.value) ?? 0;
    value = kgText(Math.min(MAX_WEIGHT_KG, Math.max(0, roundKg(kg + direction * kgStep))));
  } else if (ref.kind === 'sets') {
    value = String(clampInt((parseReps(current.value) ?? 0) + direction, 1, MAX_FORM_SETS));
  } else {
    value = String(clampInt((parseReps(current.value) ?? 0) + direction, 1, MAX_REPS));
  }
  const next = setField({ ...state, replaceNext: true }, ref, field(value, true));
  return ref.kind === 'sets' ? resizeRows(next) : next;
}

/** Keeps per-set rows in step with the Sets value (only used in per-set mode). */
function resizeRows(state: FormState): FormState {
  if (state.mode !== 'perSet') return state;
  const count = parseReps(state.sets.value);
  if (!count) return state;
  const rows = state.rows.slice(0, count);
  while (rows.length < count) rows.push({ ...rows[rows.length - 1] });
  return { ...state, rows };
}

/** "Sets were different" on: one row per set, copying the current values (grey stays grey). */
export function enablePerSet(state: FormState): FormState {
  if (state.mode === 'perSet') return state;
  const count = Math.min(MAX_FORM_SETS, Math.max(1, parseReps(state.sets.value) ?? 1));
  const rows = Array.from({ length: count }, () => ({ kg: { ...state.kg }, reps: { ...state.reps } }));
  return { ...state, mode: 'perSet', rows, sets: field(String(count), state.sets.touched), focus: null };
}

/** True when switching back to one line would lose differences between sets. */
export function rowsDiffer(state: FormState): boolean {
  return state.rows.some((row) => row.kg.value !== state.rows[0].kg.value || row.reps.value !== state.rows[0].reps.value);
}

/** "Sets were different" off, using the first row's values for every set. */
export function disablePerSet(state: FormState): FormState {
  if (state.mode === 'uniform') return state;
  const first = state.rows[0];
  return {
    ...state,
    mode: 'uniform',
    sets: field(String(state.rows.length), state.sets.touched || rowsDiffer(state)),
    reps: { ...first.reps },
    kg: { ...first.kg },
    rows: [],
    focus: null,
  };
}

/** "+ Copy previous set". */
export function addRow(state: FormState): FormState {
  if (state.mode !== 'perSet' || state.rows.length >= MAX_FORM_SETS) return state;
  const last = state.rows[state.rows.length - 1];
  const rows = [...state.rows, { kg: { ...last.kg, touched: true }, reps: { ...last.reps, touched: true } }];
  return { ...state, rows, sets: field(String(rows.length), true) };
}

export function removeRow(state: FormState, index: number): FormState {
  if (state.mode !== 'perSet' || state.rows.length <= 1) return state;
  const rows = state.rows.filter((_, i) => i !== index);
  return { ...state, rows, sets: field(String(rows.length), true), focus: null };
}

/** "Copy numbers" from a reference of another type: the values become white, as if typed. */
export function copyNumbers(sets: SetData[]): FormState {
  return initForm({ saved: sets });
}

/** Nothing touched: the user is confirming last time's numbers as they are. */
export function isUntouched(state: FormState): boolean {
  const fields = state.mode === 'uniform' ? [state.sets, state.reps, state.kg] : state.rows.flatMap((row) => [row.kg, row.reps]);
  return fields.every((f) => !f.touched);
}

export type FormResult = { ok: true; sets: SetData[] } | { ok: false; error: string; field: FieldRef };

/** The sets to save, or the first problem ("Reps must be at least 1", "Enter a weight"). */
export function readSets(state: FormState): FormResult {
  if (state.mode === 'uniform') {
    const count = parseReps(state.sets.value);
    if (!count) return { ok: false, error: 'Sets must be at least 1', field: { kind: 'sets' } };
    if (count > MAX_FORM_SETS) return { ok: false, error: `At most ${MAX_FORM_SETS} sets`, field: { kind: 'sets' } };
    const reps = parseReps(state.reps.value);
    if (!reps) return { ok: false, error: 'Reps must be at least 1', field: { kind: 'reps' } };
    const kg = parseDecimal(state.kg.value);
    if (kg === null) return { ok: false, error: 'Enter a weight', field: { kind: 'kg' } };
    if (kg > MAX_WEIGHT_KG) return { ok: false, error: `At most ${MAX_WEIGHT_KG} kg`, field: { kind: 'kg' } };
    return { ok: true, sets: Array.from({ length: count }, () => ({ weightKg: roundKg(kg), reps })) };
  }
  const sets: SetData[] = [];
  for (const [index, row] of state.rows.entries()) {
    const kg = parseDecimal(row.kg.value);
    if (kg === null) return { ok: false, error: `Set ${index + 1}: enter a weight`, field: { kind: 'rowKg', index } };
    if (kg > MAX_WEIGHT_KG) return { ok: false, error: `Set ${index + 1}: at most ${MAX_WEIGHT_KG} kg`, field: { kind: 'rowKg', index } };
    const reps = parseReps(row.reps.value);
    if (!reps) return { ok: false, error: `Set ${index + 1}: reps must be at least 1`, field: { kind: 'rowReps', index } };
    sets.push({ weightKg: roundKg(kg), reps });
  }
  return { ok: true, sets };
}
