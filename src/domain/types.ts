export const EQUIPMENT = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other'] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export const MUSCLE_GROUPS = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Forearms',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Core',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** One working set. Dumbbell weights are per hand when the exercise is `perHand`. */
export interface SetData {
  weightKg: number;
  reps: number;
}

export interface DayLabel {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
  archived: boolean;
}

export interface WorkoutType {
  id: number;
  name: string;
  sortOrder: number;
  archived: boolean;
}

export interface Exercise {
  id: number;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: Equipment;
  perHand: boolean;
  /** Overrides the equipment default step for the ± buttons. */
  weightStepKg: number | null;
  /** Pinned note shown every time (seat height, which machine...). */
  note: string | null;
  isCustom: boolean;
  archived: boolean;
}

/** Local calendar date, `YYYY-MM-DD`. */
export type LocalDate = string;

export interface Session {
  id: number;
  date: LocalDate;
  dayLabelId: number;
  /** `null` = untyped session. */
  workoutTypeId: number | null;
}

/** Sessions are only compared within the same day label + workout type. */
export interface Scope {
  dayLabelId: number;
  workoutTypeId: number | null;
}
