import type { Equipment, MuscleGroup } from '../domain/types';

/**
 * Colors handed out to new day labels, in order. Green and amber are left out
 * on purpose: they mean "up" and "down" in verdicts.
 */
export const LABEL_COLORS = [
  '#2DD4BF',
  '#38BDF8',
  '#A78BFA',
  '#F472B6',
  '#818CF8',
  '#22D3EE',
  '#E879F9',
  '#94A3B8',
] as const;

/**
 * Shown as suggestion chips on first launch. Not stored: a label is created
 * when the first exercise is saved under it.
 */
export const SUGGESTED_DAY_LABELS = ['Leg Day', 'Chest + Forearms', 'Back + Biceps', 'Push', 'Pull', 'Full Body'];

export const DEFAULT_WORKOUT_TYPES = ['Strength', 'Hypertrophy'];

type PresetExercise = [name: string, muscleGroup: MuscleGroup, equipment: Equipment, perHand?: boolean];

/** Dumbbell exercises default to per-hand weights; Goblet Squat holds one dumbbell, so it is not. */
export const PRESET_EXERCISES: PresetExercise[] = [
  ['Bench Press', 'Chest', 'barbell'],
  ['Incline Bench Press', 'Chest', 'barbell'],
  ['Decline Bench Press', 'Chest', 'barbell'],
  ['Dumbbell Bench Press', 'Chest', 'dumbbell'],
  ['Incline Dumbbell Press', 'Chest', 'dumbbell'],
  ['Dumbbell Fly', 'Chest', 'dumbbell'],
  ['Chest Press Machine', 'Chest', 'machine'],
  ['Pec Deck', 'Chest', 'machine'],
  ['Cable Crossover', 'Chest', 'cable'],
  ['Push-Up', 'Chest', 'bodyweight'],
  ['Chest Dip', 'Chest', 'bodyweight'],

  ['Deadlift', 'Back', 'barbell'],
  ['Barbell Row', 'Back', 'barbell'],
  ['T-Bar Row', 'Back', 'barbell'],
  ['One-Arm Dumbbell Row', 'Back', 'dumbbell'],
  ['Pull-Up', 'Back', 'bodyweight'],
  ['Chin-Up', 'Back', 'bodyweight'],
  ['Lat Pulldown', 'Back', 'cable'],
  ['Seated Cable Row', 'Back', 'cable'],
  ['Straight-Arm Pulldown', 'Back', 'cable'],
  ['Machine Row', 'Back', 'machine'],

  ['Overhead Press', 'Shoulders', 'barbell'],
  ['Upright Row', 'Shoulders', 'barbell'],
  ['Dumbbell Shoulder Press', 'Shoulders', 'dumbbell'],
  ['Lateral Raise', 'Shoulders', 'dumbbell'],
  ['Rear Delt Fly', 'Shoulders', 'dumbbell'],
  ['Cable Lateral Raise', 'Shoulders', 'cable'],
  ['Face Pull', 'Shoulders', 'cable'],
  ['Shoulder Press Machine', 'Shoulders', 'machine'],
  ['Reverse Pec Deck', 'Shoulders', 'machine'],

  ['Barbell Curl', 'Biceps', 'barbell'],
  ['Preacher Curl', 'Biceps', 'barbell'],
  ['Dumbbell Curl', 'Biceps', 'dumbbell'],
  ['Hammer Curl', 'Biceps', 'dumbbell'],
  ['Incline Dumbbell Curl', 'Biceps', 'dumbbell'],
  ['Cable Curl', 'Biceps', 'cable'],

  ['Close-Grip Bench Press', 'Triceps', 'barbell'],
  ['Skull Crusher', 'Triceps', 'barbell'],
  ['Dumbbell Kickback', 'Triceps', 'dumbbell'],
  ['Triceps Pushdown', 'Triceps', 'cable'],
  ['Overhead Triceps Extension', 'Triceps', 'cable'],
  ['Triceps Dip', 'Triceps', 'bodyweight'],

  ['Wrist Curl', 'Forearms', 'barbell'],
  ['Reverse Wrist Curl', 'Forearms', 'barbell'],
  ['Reverse Curl', 'Forearms', 'barbell'],
  ['Dumbbell Wrist Curl', 'Forearms', 'dumbbell'],

  ['Squat', 'Quads', 'barbell'],
  ['Front Squat', 'Quads', 'barbell'],
  ['Goblet Squat', 'Quads', 'dumbbell', false],
  ['Bulgarian Split Squat', 'Quads', 'dumbbell'],
  ['Walking Lunge', 'Quads', 'dumbbell'],
  ['Leg Press', 'Quads', 'machine'],
  ['Hack Squat', 'Quads', 'machine'],
  ['Leg Extension', 'Quads', 'machine'],

  ['Romanian Deadlift', 'Hamstrings', 'barbell'],
  ['Good Morning', 'Hamstrings', 'barbell'],
  ['Lying Leg Curl', 'Hamstrings', 'machine'],
  ['Seated Leg Curl', 'Hamstrings', 'machine'],

  ['Hip Thrust', 'Glutes', 'barbell'],
  ['Cable Kickback', 'Glutes', 'cable'],
  ['Hip Abduction Machine', 'Glutes', 'machine'],

  ['Standing Calf Raise', 'Calves', 'machine'],
  ['Seated Calf Raise', 'Calves', 'machine'],

  ['Cable Crunch', 'Core', 'cable'],
  ['Hanging Leg Raise', 'Core', 'bodyweight'],
  ['Ab Wheel Rollout', 'Core', 'bodyweight'],
];

/** Search aliases for preset exercises (gym shorthand). */
export const PRESET_ALIASES: [exercise: string, alias: string][] = [
  ['Overhead Press', 'OHP'],
  ['Overhead Press', 'Military Press'],
  ['Romanian Deadlift', 'RDL'],
  ['Bench Press', 'Flat Bench'],
  ['Lying Leg Curl', 'Leg Curl'],
  ['Pec Deck', 'Chest Fly Machine'],
  ['Triceps Pushdown', 'Cable Pushdown'],
  ['Skull Crusher', 'Lying Triceps Extension'],
];
