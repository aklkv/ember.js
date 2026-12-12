/**
  @module @ember/routing/refs
*/

import { assert } from '@ember/debug';

declare const SEGMENTS: unique symbol;

// '/users/:user_id/posts/*rest' -> ['user_id', 'rest']
type Head<P extends string> = P extends `${infer N}/${string}` ? N : P;
type Tail<P extends string> = P extends `${string}/${infer R}` ? `/${R}` : '';
type SegmentsOf<P extends string> = string extends P
  ? string[]
  : P extends ''
    ? []
    : P extends `/:${infer R}`
      ? [Head<R>, ...SegmentsOf<Tail<R>>]
      : P extends `/*${infer R}`
        ? [Head<R>, ...SegmentsOf<Tail<R>>]
        : P extends `/${infer R}`
          ? SegmentsOf<Tail<R>>
          : SegmentsOf<`/${P}`>;

type ParentSegments<R> = R extends RouteRef<infer S> ? S : [];

type Model = string | number | object;

/** Models fill the deepest segments first, so any suffix of the segments will do. */
export type RouteRefModels<S extends readonly string[]> = number extends S['length']
  ? Model[]
  : S extends readonly [string, ...infer T extends readonly string[]]
    ? [...{ [K in keyof S]: Model }] | RouteRefModels<T>
    : [];

type AtLeast<S extends readonly unknown[]> = readonly [...string[], ...{ [K in keyof S]: string }];

/** What a host has to bind for an engine's external references. */
export type RouteRefBindings<E> = {
  [K in keyof E]: E[K] extends ExternalRouteRef<infer S> ? AnyRouteRef<AtLeast<S>> : never;
};

export interface RouteRefOptions {
  path?: string;
  parent?: RouteRef<any>;
  resetNamespace?: boolean;
}

export class RouteRef<S extends readonly string[] = readonly string[]> {
  declare readonly [SEGMENTS]: S;
  readonly kind = 'route';

  constructor(
    readonly name: string,
    readonly options: RouteRefOptions
  ) {}

  /** The dynamic segments the types know about: the parent's, then this route's. */
  get segments(): string[] {
    return declaredSegments(this.options);
  }

  toString() {
    return `routeRef('${this.name}')`;
  }
}

/** An engine's mount in the route map of its host. */
export class MountRef<S extends readonly string[] = readonly string[]> {
  declare readonly [SEGMENTS]: S;
  readonly kind = 'mount';

  constructor(
    readonly name: string,
    readonly options: RouteRefOptions
  ) {}

  get segments(): string[] {
    return declaredSegments(this.options);
  }

  toString() {
    return `mountRef('${this.name}')`;
  }
}

function declaredSegments({ parent, path }: RouteRefOptions): string[] {
  return [...(parent?.segments ?? []), ...segmentsOf(path)];
}

export class ExternalRouteRef<S extends readonly string[] = readonly string[]> {
  declare readonly [SEGMENTS]: S;
  readonly kind = 'external';

  constructor(readonly segments: readonly string[]) {}

  toString() {
    return `externalRouteRef(${this.segments.length ? JSON.stringify(this.segments) : ''})`;
  }
}

/** A route of an engine, seen from the route map that mounts the engine. */
export class MountedRouteRef<S extends readonly string[] = readonly string[]> {
  declare readonly [SEGMENTS]: S;
  readonly kind = 'mounted';

  constructor(
    readonly mount: MountRef,
    readonly route: RouteRef | MountedRouteRef
  ) {}

  toString(): string {
    return `routeIn(${this.mount}, ${this.route})`;
  }
}

export type AnyRouteRef<S extends readonly string[] = readonly string[]> =
  | RouteRef<S>
  | MountRef<S>
  | MountedRouteRef<S>
  | ExternalRouteRef<S>;

export function isRouteRef(value: unknown): value is AnyRouteRef {
  return (
    value instanceof RouteRef ||
    value instanceof MountRef ||
    value instanceof MountedRouteRef ||
    value instanceof ExternalRouteRef
  );
}

export function segmentsOf(path = ''): string[] {
  return path
    .split('/')
    .filter((segment) => segment.startsWith(':') || segment.startsWith('*'))
    .map((segment) => segment.slice(1));
}

export function routeRef<
  const P extends string = '',
  R extends RouteRef<any> | undefined = undefined,
>(
  name: string,
  options: { path?: P; parent?: R; resetNamespace?: boolean } = {}
): RouteRef<[...ParentSegments<R>, ...SegmentsOf<P>]> {
  assert(`A route reference needs a name, got ${String(name)}.`, typeof name === 'string' && name);
  return new RouteRef(name, options);
}

export function mountRef<
  const P extends string = '',
  R extends RouteRef<any> | undefined = undefined,
>(
  name: string,
  options: { path?: P; parent?: R; resetNamespace?: boolean } = {}
): MountRef<[...ParentSegments<R>, ...SegmentsOf<P>]> {
  assert(`A mount reference needs a name, got ${String(name)}.`, typeof name === 'string' && name);
  return new MountRef(name, options);
}

export function externalRouteRef<const S extends readonly string[] = []>(
  segments?: S
): ExternalRouteRef<S> {
  return new ExternalRouteRef<S>(segments ?? []);
}

export function routeIn<M extends readonly string[], S extends readonly string[]>(
  mount: MountRef<M>,
  route: RouteRef<S> | MountedRouteRef<S>
): MountedRouteRef<[...M, ...S]> {
  return new MountedRouteRef(mount, route);
}
