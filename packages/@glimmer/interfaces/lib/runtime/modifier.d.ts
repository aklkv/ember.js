import type { InternalModifierManager } from '../managers.js';
import type { DynamicScope } from './scope.js';

export type ModifierDefinitionState = object;
export type ModifierInstanceState = unknown;

export interface ModifierDefinition<
  I = unknown,
  D extends ModifierDefinitionState = ModifierDefinitionState,
> {
  resolvedName: string | null;
  manager: InternalModifierManager<I, D>;
  state: ModifierDefinitionState;
}

export interface ModifierInstance {
  definition: ModifierDefinition;
  state: ModifierInstanceState;
  manager: InternalModifierManager;
  /**
   * The scope at the modifier's position. A modifier installs after render,
   * and its arguments are lazy, so a context read there needs it.
   */
  dynamicScope: DynamicScope;
}
