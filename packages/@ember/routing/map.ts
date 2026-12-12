/**
  A route map as a value. Its properties are references to its routes, which can
  be used wherever a route name can.

  ```js {data-filename="app/routes.js"}
  import { route, routes } from '@ember/routing/map';

  export default routes({
    about: route(),
    author: route('/authors/:author_id', {
      book: route('/books/:book_id'),
    }),
  });
  ```

  ```js {data-filename="app/router.js"}
  import EmberRouter from '@ember/routing/router';
  import routes from './routes';

  export default class Router extends EmberRouter {}

  Router.map(routes);
  ```

  ```gjs
  import { LinkTo } from '@ember/routing';
  import routes from '../routes';

  <template>
    <LinkTo @route={{routes.author}} @model={{@author}}>Author</LinkTo>
  </template>
  ```

  @module @ember/routing/map
  @public
*/

declare const SEGMENTS: unique symbol;
declare const CHILDREN: unique symbol;

// ---- Dynamic segments -------------------------------------------------------

// '/users/:user_id/posts/*rest' -> ['user_id', 'rest']
type Head<P extends string> = P extends `${infer N}/${string}` ? N : P;
type Tail<P extends string> = P extends `${string}/${infer R}` ? `/${R}` : '';
type SegmentsOf<P> = P extends string
  ? string extends P
    ? string[]
    : P extends ''
      ? []
      : P extends `/:${infer R}` | `/*${infer R}`
        ? [Head<R>, ...SegmentsOf<Tail<R>>]
        : P extends `/${infer R}`
          ? SegmentsOf<Tail<R>>
          : SegmentsOf<`/${P}`>
  : [];

type Model = string | number | object;

/** Models fill the deepest segments first, so any suffix of the segments will do. */
export type RouteModels<S extends readonly string[]> = number extends S['length']
  ? Model[]
  : S extends readonly [string, ...infer T extends readonly string[]]
    ? [...{ [K in keyof S]: Model }] | RouteModels<T>
    : [];

// ---- What a route map is written with ---------------------------------------

type Path = string | undefined;
type Children = { readonly [name: string]: RouteDef | MountDef };
/** @private */
export type MapChildren = { readonly [name: string]: RouteDef | MountDef | ExternalDef };

export interface RouteDef<
  P extends Path = Path,
  C extends Children | undefined = Children | undefined,
> {
  readonly kind: 'route';
  readonly options: RoutePlace;
  /** Phantom: the path as written. */
  readonly path?: P;
  readonly children: C;
}

export interface MountDef<
  P extends Path = Path,
  C extends MapChildren = MapChildren,
  Linked extends boolean = boolean,
> {
  readonly kind: 'mount';
  readonly options: MountPlace;
  readonly path?: P;
  readonly routes: RouteMap<C> | undefined;
  readonly links: Links | undefined;
  readonly linked: Linked;
}

export interface ExternalDef<S extends readonly string[] = readonly string[]> {
  readonly kind: 'external';
  readonly segments: S;
}

export interface RoutePlace {
  path?: string;
  resetNamespace?: boolean;
}

export interface MountPlace extends RoutePlace {
  /** The engine to load, when it isn't the name of the mount. */
  engine?: string;
}

type PathOf<Place> = Place extends string
  ? Place
  : Place extends { path: infer P extends string }
    ? P
    : undefined;

// ---- What a route map gives -------------------------------------------------

/** Stands for one route of a route map. `S` has the names of its dynamic segments. */
export interface RouteRef<S extends readonly string[] = readonly string[]> {
  readonly [SEGMENTS]: S;
}

type IndexPath = '' | '/';
// Ember adds an `index` route next to others, unless one of them has its URL.
type ImplicitIndex<C, S extends readonly string[]> = 'index' extends keyof C
  ? unknown
  : {
        [K in keyof C]: C[K] extends { path?: infer P } ? Extract<P, IndexPath> : never;
      }[keyof C] extends never
    ? { readonly index: RouteRef<S> }
    : unknown;

type Tree<C, S extends readonly string[]> = {
  readonly [K in keyof C]: Node<C[K], S>;
} & ImplicitIndex<C, S>;

type Node<D, S extends readonly string[]> =
  D extends RouteDef<infer P, infer C>
    ? RouteRef<[...S, ...SegmentsOf<P>]> &
        (C extends Children ? Tree<C, [...S, ...SegmentsOf<P>]> : unknown)
    : D extends MountDef<infer P, infer C>
      ? RouteRef<[...S, ...SegmentsOf<P>]> &
          (MapChildren extends C
            ? unknown
            : Tree<Omit<C, ExternalNames<C>>, [...S, ...SegmentsOf<P>]>)
      : D extends ExternalDef<infer X>
        ? RouteRef<X>
        : never;

/** A route map as a value. Its properties are references to its routes. */
export type RouteMap<C extends MapChildren = MapChildren> = Tree<C, []> & {
  readonly [CHILDREN]: C;
};

// ---- Links out of an engine -------------------------------------------------

type ExternalNames<C> = {
  [K in keyof C]: C[K] extends ExternalDef ? K : never;
}[keyof C];
type AtLeast<S extends readonly unknown[]> = readonly [...string[], ...{ [K in keyof S]: string }];

type Links = Readonly<Record<string, RouteRef | string>>;

/** Where the external links of an engine's route map go. */
export type LinksFor<C, Target = never> = {
  [K in ExternalNames<C>]: C[K] extends ExternalDef<infer S>
    ? RouteRef<AtLeast<S>> | Target
    : never;
};

type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (
  value: infer I
) => void
  ? I
  : never;

// What the engines mounted in `C` need. It's one table, because engines that
// share a name for a place mean the same place.
type Needed<D> =
  D extends MountDef<Path, infer C, infer Linked>
    ? Linked extends true
      ? never
      : ExternalNames<C> extends never
        ? never
        : LinksFor<C>
    : D extends RouteDef<Path, infer C>
      ? C extends Children
        ? NeededBy<C>
        : never
      : never;
type NeededBy<C> = { [K in keyof C]: Needed<C[K]> }[keyof C];
type LinksArgument<C extends MapChildren> = [NeededBy<C>] extends [never]
  ? []
  : [links: (map: RouteMap<C>) => UnionToIntersection<NeededBy<C>>];

// ---- Functions --------------------------------------------------------------

/**
  One route. Its name is the key it has in the map. Give it children to nest them.

  @method route
  @static
  @for @ember/routing/map
  @param {String|Object} [place] its path, or an object with `path` and `resetNamespace`
  @param {Object} [children] the routes inside it
  @return {Object}
  @public
*/
export function route(): RouteDef<undefined, undefined>;
export function route<const C extends Children>(children: C): RouteDef<undefined, C>;
export function route<const P extends string | RoutePlace>(
  place: P
): RouteDef<PathOf<P>, undefined>;
export function route<const P extends string | RoutePlace, const C extends Children>(
  place: P,
  children: C
): RouteDef<PathOf<P>, C>;
export function route(first?: unknown, second?: unknown): RouteDef {
  if (second === undefined && isChildren(first)) {
    return { kind: 'route', options: {}, children: first };
  }
  return {
    kind: 'route',
    options: typeof first === 'string' ? { path: first } : ((first ?? {}) as RoutePlace),
    children: second as Children | undefined,
  };
}

// A child can be called `path`, so what the values are decides it.
function isChildren(value: unknown): value is Children {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((def) => typeof def === 'object' && def !== null && 'kind' in def)
  );
}

/**
  An engine. `routes` is its route map. Without one the engine's own route map
  is looked up by name, and there are no references to its routes.

  `links` is only for a mount that needs other targets than the rest of the map.

  @method mount
  @static
  @for @ember/routing/map
  @param {Object} [routes] the route map of the engine
  @param {Object} [options] `path`, `resetNamespace`, `engine` and `links`
  @return {Object}
  @public
*/
export function mount<const P extends MountPlace>(
  place?: P
): MountDef<PathOf<P>, MapChildren, true>;
export function mount<C extends MapChildren, const P extends MountPlace>(
  routes: RouteMap<C>,
  place: P & { links: LinksFor<C> }
): MountDef<PathOf<P>, C, true>;
export function mount<C extends MapChildren, const P extends MountPlace>(
  routes: RouteMap<C>,
  place?: P & { links?: undefined }
): MountDef<PathOf<P>, C, false>;
export function mount(first?: unknown, second?: unknown): MountDef {
  let routes = isRouteMap(first) ? first : undefined;
  let { links, ...options } = ((routes ? second : first) ?? {}) as MountPlace & {
    links?: Links;
  };
  return { kind: 'mount', options, routes, links, linked: links !== undefined };
}

/**
  A place that the engine links to and its host supplies.

  @method external
  @static
  @for @ember/routing/map
  @param {...String} [segments] names of the models it takes
  @return {Object}
  @public
*/
export function external<const S extends readonly string[]>(...segments: S): ExternalDef<S> {
  return { kind: 'external', segments };
}

/**
  The external links of an engine, for a map that mounts it and passes them on to
  its own host.

  @method externals
  @static
  @for @ember/routing/map
  @param {Object} routes the route map of the engine
  @return {Object}
  @public
*/
export function externals<C extends MapChildren>(
  routes: RouteMap<C>
): { readonly [K in ExternalNames<C>]: C[K] } {
  let found: Record<string, ExternalDef> = {};
  for (let [name, def] of Object.entries(mapInfo(routes).children)) {
    if (def.kind === 'external') {
      found[name] = def;
    }
  }
  return found as { [K in ExternalNames<C>]: C[K] };
}

/**
  Makes a route map. `links` says where the external links of the engines in
  this map go, and is required when there are any.

  @method routes
  @static
  @for @ember/routing/map
  @param {Object} children the routes by name
  @param {Function} [links] gets the map, and returns a target for each external link
  @return {Object}
  @public
*/
export function routes<const C extends MapChildren>(
  children: C,
  ...[links]: LinksArgument<C>
): RouteMap<C> {
  let [map, setChild] = createNode();
  let info: MapInfo = { children, links: undefined };
  MAPS.set(map, info);
  build(setChild, '', [], children);
  if (links) {
    info.links = (links as (map: object) => Links)(map);
  }
  return map as RouteMap<C>;
}

// ---- Nodes ------------------------------------------------------------------

/** @private */
export interface RefInfo {
  kind: 'route' | 'mount' | 'external';
  /** The names that lead to it in its map. */
  path: string;
  segments: readonly string[];
  /** Below a mount: which mount, and which route of the engine's own map. */
  inEngine?: { mount: RouteRef; ref: RouteRef };
}

interface MapInfo {
  children: MapChildren;
  links: Links | undefined;
}

const REFS = new WeakMap<object, RefInfo>();
const MAPS = new WeakMap<object, MapInfo>();

/** @private */
export function isRouteRef(value: unknown): value is RouteRef {
  return typeof value === 'object' && value !== null && REFS.has(value);
}

/** @private */
export function isRouteMap(value: unknown): value is RouteMap {
  return typeof value === 'object' && value !== null && MAPS.has(value);
}

/** @private */
export function refInfo(ref: RouteRef): RefInfo {
  return REFS.get(ref)!;
}

/** @private */
export function mapInfo(map: RouteMap): MapInfo {
  return MAPS.get(map)!;
}

type SetChild = (name: string, child: object) => void;

// Nodes have no string keys but the names of their routes, so that any name can be used.
const NODE = Object.create(null, {
  [Symbol.toPrimitive]: {
    value(this: object) {
      return REFS.has(this) ? `routes.${REFS.get(this)!.path}` : 'routes';
    },
  },
});

function createNode(): [node: object, setChild: SetChild] {
  let node = Object.create(NODE);
  return [node, (name, child) => (node[name] = child)];
}

function segmentsOf(path = ''): string[] {
  return path
    .split('/')
    .filter((segment) => segment.startsWith(':') || segment.startsWith('*'))
    .map((segment) => segment.slice(1));
}

function build(
  setChild: SetChild,
  prefix: string,
  segments: readonly string[],
  children: MapChildren
): void {
  let add = (name: string, info: Omit<RefInfo, 'path'>) => {
    let [node, setGrandchild] = createNode();
    REFS.set(node, { path: prefix + name, ...info });
    setChild(name, node);
    return [node, setGrandchild] as const;
  };

  for (let [name, def] of Object.entries(children)) {
    if (def.kind === 'external') {
      add(name, { kind: 'external', segments: def.segments });
      continue;
    }

    let own = [...segments, ...segmentsOf(def.options.path)];
    let [node, setGrandchild] = add(name, { kind: def.kind, segments: own });
    if (def.kind === 'route' && def.children) {
      build(setGrandchild, `${prefix}${name}.`, own, def.children);
    } else if (def.kind === 'mount' && def.routes) {
      mirror(setGrandchild, `${prefix}${name}.`, own, node as RouteRef, def.routes);
    }
  }

  if (hasImplicitIndex(children)) {
    add('index', { kind: 'route', segments });
  }
}

/** The routes of an engine again, as routes of the map that mounts the engine. */
function mirror(
  setChild: SetChild,
  prefix: string,
  segments: readonly string[],
  mount: RouteRef,
  routes: object
): void {
  for (let [name, ref] of Object.entries(routes) as [string, RouteRef][]) {
    let info = refInfo(ref);
    if (info.kind !== 'external') {
      let [node, setGrandchild] = createNode();
      REFS.set(node, {
        kind: info.kind,
        path: prefix + name,
        segments: [...segments, ...info.segments],
        inEngine: { mount, ref },
      });
      setChild(name, node);
      mirror(setGrandchild, `${prefix}${name}.`, segments, mount, ref);
    }
  }
}

/** @private */
export function hasImplicitIndex(children: MapChildren): boolean {
  return !Object.entries(children).some(
    ([name, def]) =>
      name === 'index' ||
      (def.kind !== 'external' && (def.options.path === '' || def.options.path === '/'))
  );
}
