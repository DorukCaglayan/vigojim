import { expandUniform } from '../../domain/sets';
import {
  addRow,
  copyNumbers,
  disablePerSet,
  enablePerSet,
  focusField,
  initForm,
  isLastField,
  isUntouched,
  nextField,
  pressKey,
  readSets,
  removeRow,
  rowsDiffer,
  step,
  type FormState,
  type Key,
} from './form';

const type = (state: FormState, keys: string) =>
  [...keys].reduce((s, key) => pressKey(s, (key === '<' ? 'backspace' : key) as Key), state);

describe('initForm', () => {
  it('prefills last time in grey, keypad hidden', () => {
    const form = initForm({ lastTime: expandUniform(3, 12, 95) });
    expect(form).toMatchObject({
      mode: 'uniform',
      sets: { value: '3', touched: false },
      reps: { value: '12', touched: false },
      kg: { value: '95', touched: false },
      focus: null,
    });
    expect(isUntouched(form)).toBe(true);
    expect(readSets(form)).toEqual({ ok: true, sets: expandUniform(3, 12, 95) });
  });

  it('opens per-set when last time had different sets', () => {
    const form = initForm({ lastTime: [{ weightKg: 90, reps: 6 }, { weightKg: 85, reps: 8 }] });
    expect(form.mode).toBe('perSet');
    expect(form.rows.map((row) => [row.kg.value, row.reps.value])).toEqual([
      ['90', '6'],
      ['85', '8'],
    ]);
  });

  it('editing a saved entry starts white', () => {
    const form = initForm({ saved: expandUniform(3, 12, 100), lastTime: expandUniform(3, 12, 95) });
    expect(form.kg).toEqual({ value: '100', touched: true });
    expect(isUntouched(form)).toBe(false);
  });

  it('never done: grey 3 sets and the keypad on reps', () => {
    const form = initForm({});
    expect(form.sets).toEqual({ value: '3', touched: false });
    expect(form.focus).toEqual({ kind: 'reps' });
  });

  it('only a reference from another type: empty fields, keypad on sets', () => {
    const form = initForm({ hasReference: true });
    expect(form.sets.value).toBe('');
    expect(form.focus).toEqual({ kind: 'sets' });
  });
});

describe('keypad', () => {
  it('the first keystroke replaces the value, the next ones append', () => {
    let form = focusField(initForm({ lastTime: expandUniform(3, 12, 95) }), { kind: 'kg' });
    form = type(form, '100');
    expect(form.kg).toEqual({ value: '100', touched: true });
  });

  it('decimals only for kg, one separator, no more than 6 characters', () => {
    let form = focusField(initForm({}), { kind: 'kg' });
    form = type(form, '92.5.');
    expect(form.kg.value).toBe('92.5');
    form = type(form, '2555');
    expect(form.kg.value).toBe('92.525');
    form = focusField(form, { kind: 'reps' });
    form = type(form, '1.2');
    expect(form.reps.value).toBe('12');
    form = focusField(form, { kind: 'kg' });
    expect(type(form, '.5').kg.value).toBe('0.5');
  });

  it('backspace as the first key clears the field', () => {
    const form = focusField(initForm({ lastTime: expandUniform(3, 12, 95) }), { kind: 'kg' });
    expect(type(form, '<').kg.value).toBe('');
    expect(type(type(form, '1'), '<').kg.value).toBe('');
  });

  it('Next walks sets → reps → kg, then hides on the last field', () => {
    let form = focusField(initForm({}), { kind: 'sets' });
    form = nextField(form);
    expect(form.focus).toEqual({ kind: 'reps' });
    form = nextField(form);
    expect(form.focus).toEqual({ kind: 'kg' });
    expect(isLastField(form)).toBe(true);
    expect(nextField(form).focus).toBeNull();
  });

  it('Next in per-set mode walks kg → reps of each set', () => {
    let form = focusField(enablePerSet(initForm({ lastTime: expandUniform(2, 5, 100) })), { kind: 'rowKg', index: 0 });
    form = nextField(form);
    expect(form.focus).toEqual({ kind: 'rowReps', index: 0 });
    form = nextField(form);
    expect(form.focus).toEqual({ kind: 'rowKg', index: 1 });
  });
});

describe('steppers', () => {
  it('step from the grey value by the equipment step and turn it white', () => {
    const form = step(initForm({ lastTime: expandUniform(3, 12, 95) }), { kind: 'kg' }, 1, 5);
    expect(form.kg).toEqual({ value: '100', touched: true });
    expect(isUntouched(form)).toBe(false);
  });

  it('clamp sets to 1–10, reps to at least 1 and weight to 0', () => {
    let form = initForm({ lastTime: expandUniform(1, 1, 2) });
    form = step(form, { kind: 'sets' }, -1, 2.5);
    form = step(form, { kind: 'reps' }, -1, 2.5);
    form = step(form, { kind: 'kg' }, -1, 2.5);
    expect([form.sets.value, form.reps.value, form.kg.value]).toEqual(['1', '1', '0']);
    for (let i = 0; i < 15; i++) form = step(form, { kind: 'sets' }, 1, 2.5);
    expect(form.sets.value).toBe('10');
  });

  it('does not drift with decimal steps', () => {
    let form = initForm({ lastTime: expandUniform(3, 10, 22.5) });
    form = step(step(form, { kind: 'kg' }, 1, 1.25), { kind: 'kg' }, 1, 1.25);
    expect(form.kg.value).toBe('25');
  });
});

describe('sets were different', () => {
  it('copies the current values into rows, grey stays grey', () => {
    const form = enablePerSet(initForm({ lastTime: expandUniform(3, 5, 100) }));
    expect(form.rows).toHaveLength(3);
    expect(form.rows[2].reps).toEqual({ value: '5', touched: false });
    expect(isUntouched(form)).toBe(true);
  });

  it('one changed set: 100×5, 100×5, 100×4', () => {
    let form = enablePerSet(initForm({ lastTime: expandUniform(3, 5, 100) }));
    form = step(form, { kind: 'rowReps', index: 2 }, -1, 2.5);
    expect(readSets(form)).toEqual({
      ok: true,
      sets: [
        { weightKg: 100, reps: 5 },
        { weightKg: 100, reps: 5 },
        { weightKg: 100, reps: 4 },
      ],
    });
    expect(rowsDiffer(form)).toBe(true);
  });

  it('add and remove rows', () => {
    let form = enablePerSet(initForm({ lastTime: expandUniform(2, 5, 100) }));
    form = addRow(form);
    expect(form.rows).toHaveLength(3);
    expect(form.rows[2].kg.touched).toBe(true);
    form = removeRow(removeRow(removeRow(form, 0), 0), 0);
    expect(form.rows).toHaveLength(1);
  });

  it('switching back uses the first row for every set', () => {
    let form = enablePerSet(initForm({ lastTime: expandUniform(3, 5, 100) }));
    form = step(form, { kind: 'rowReps', index: 2 }, -1, 2.5);
    form = disablePerSet(form);
    expect(readSets(form)).toEqual({ ok: true, sets: expandUniform(3, 5, 100) });
  });
});

describe('readSets', () => {
  it('names the first problem', () => {
    expect(readSets(initForm({}))).toMatchObject({ ok: false, error: 'Reps must be at least 1' });
    expect(readSets(type(focusField(initForm({}), { kind: 'reps' }), '10'))).toMatchObject({
      ok: false,
      error: 'Enter a weight',
      field: { kind: 'kg' },
    });
  });

  it('accepts a decimal comma pasted in', () => {
    const form = { ...initForm({ lastTime: expandUniform(3, 5, 100) }), kg: { value: '92,5', touched: true } };
    expect(readSets(form)).toEqual({ ok: true, sets: expandUniform(3, 5, 92.5) });
  });

  it('copy numbers from a reference makes them white', () => {
    expect(copyNumbers(expandUniform(4, 15, 70)).kg).toEqual({ value: '70', touched: true });
  });
});
