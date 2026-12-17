import type { TrainingConstraints } from './coach-constraints';
import type { Facts, ReviewAction } from './coach-review';
import type { NutritionChoice } from './nutrition-draft';
import type { Profile } from './types';

export type CoachBasis = Readonly<{ dataset: string; date: string; generation: number }>;
export type Turn = Readonly<{ user: string; answer: string }>;
export type PlanRow = readonly [weekday: number, exerciseId: string, sets: number, low: number, high: number, rest: number];
type CatalogRow = readonly [id: string, name: string, unit: '次' | '秒', equipment: string];

export interface TrainingContext {
  readonly facts: Facts;
  readonly equipment: Profile['equipment'];
  readonly experience: Profile['experience'];
  readonly constraints: TrainingConstraints;
  readonly catalog: readonly CatalogRow[];
  readonly active: readonly PlanRow[];
  readonly draft: readonly PlanRow[];
}

export interface NutritionContext {
  readonly facts: Facts;
  /** A selection the user made this turn, not an inference from chat history. */
  readonly requestedBasis: NutritionChoice;
}
export interface ReviewContext {
  readonly facts: Facts;
  readonly advice: readonly (readonly [ReviewAction, string])[];
}

type ChatInput = { readonly history: readonly Turn[]; readonly question: string };
export type CoachRequest =
  | Readonly<{ intent: 'training'; context: TrainingContext } & ChatInput>
  | Readonly<{ intent: 'nutrition'; context: NutritionContext } & ChatInput>
  | Readonly<{ intent: 'training-review' | 'nutrition-review'; context: ReviewContext }>;
export type Intent = CoachRequest['intent'];

export const DEVICE_COACH = { mode: 'device', destination: 'this-device' } as const;
export const RULE_COACH = { mode: 'rule', destination: 'this-device' } as const;
/** Saving settings is never authorization for inference. */
export const CUSTOM_COACH = { mode: 'custom', destination: 'not-connected', capability: 'configuration-only' } as const;

export const EXTERNAL_COACH = { mode: 'custom', destination: 'external', capability: 'confirm-each-request' } as const;

export type NativeCapability = 'ready' | 'unsupported' | 'not-installed' | 'unavailable';
export type DeviceCapability = NativeCapability | 'checking' | 'probe-timeout';
export type Completion = { ok: true; text: string } | { ok: false; capability: Exclude<NativeCapability, 'ready'> };

/** The on-device port never receives an endpoint or credential. It receives no store methods or commit commands. */
export interface LocalCoachPort {
  readonly mode: typeof DEVICE_COACH.mode;
  readonly destination: typeof DEVICE_COACH.destination;
  probe(signal: AbortSignal): Promise<NativeCapability>;
  complete(input: CoachRequest, signal: AbortSignal): Promise<Completion>;
}
