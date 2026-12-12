import type { InternalFactory } from '@ember/-internals/owner';
import { assert } from '@ember/debug';
import type { Nullable } from '@ember/-internals/utility-types';
import type { MatchCallback } from 'route-recognizer';
import type { EngineInfo, EngineRouteInfo } from './engines';
import type { LinksFor, MapChildren, MountDef, RouteMap, RouteRef } from '../map';
import { hasImplicitIndex, isRouteMap, mapInfo } from '../map';
import { RefScope } from './ref-scope';

let uuid = 0;

export interface RouteOptions {
  path?: string;
  resetNamespace?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  serialize?: (model: {}, params: string[]) => { [key: string]: unknown | undefined };
  overrideNameAssertion?: boolean;
}

export interface MountOptions {
  path?: string;
  as?: string;
  resetNamespace?: boolean;
  routes?: (this: DSL) => void;
  /** For an engine that is found by name, when its route map has external links. */
  links?: Readonly<Record<string, RouteRef | string>>;
}

// A host that has no `RouteMap` itself gives the names of its routes.
type LinksOption<C> = keyof LinksFor<C> extends never
  ? { links?: undefined }
  : { links: LinksFor<C, string> };

export interface DSLCallback {
  (this: DSL): void;
}

export interface DSL {
  route(name: string): void;
  route(name: string, callback: DSLCallback): void;
  route(name: string, options: RouteOptions): void;
  route(name: string, options: RouteOptions, callback: DSLCallback): void;

  mount(name: string): void;
  mount(name: string, options: MountOptions): void;
  mount<C extends MapChildren>(
    name: string,
    options: Omit<MountOptions, 'routes'> & { routes: RouteMap<C> } & LinksOption<C>
  ): void;
}

function isCallback(value?: RouteOptions | DSLCallback): value is DSLCallback {
  return typeof value === 'function';
}

function isOptions(value?: RouteOptions | DSLCallback): value is RouteOptions {
  return value !== null && typeof value === 'object';
}
export interface DSLImplOptions {
  enableLoadingSubstates: boolean;
  engineInfo?: EngineInfo;
  addRouteForEngine(name: string, routeOptions: EngineRouteInfo): void;
  resolveRouteMap(name: string): InternalFactory<any, any>;
  refScope: RefScope;
}

type RefTree = RouteRef & { readonly [name: string]: RefTree };

interface AnyMountOptions extends Omit<MountOptions, 'routes'> {
  routes?: DSLCallback | RouteMap;
  /** The mount in the `RouteMap` that has it. */
  ref?: RouteRef;
}

export default class DSLImpl implements DSL {
  parent: string | null;
  // eslint-disable-next-line @typescript-eslint/no-wrapper-object-types
  matches: Array<Object | undefined>;
  enableLoadingSubstates: boolean;
  explicitIndex = false;
  options: DSLImplOptions;

  constructor(name: string | null = null, options: DSLImplOptions) {
    this.parent = name;
    this.enableLoadingSubstates = Boolean(options && options.enableLoadingSubstates);
    this.matches = [];
    this.options = options;
  }

  route(name: string): void;
  route(name: string, callback: DSLCallback): void;
  route(name: string, options: RouteOptions): void;
  route(name: string, options: RouteOptions, callback: DSLCallback): void;
  route(name: string, _options?: RouteOptions | DSLCallback, _callback?: DSLCallback): void {
    let options: RouteOptions;
    let callback: Nullable<DSLCallback> = null;

    let dummyErrorRoute = `/_unused_dummy_error_path_route_${name}/:error`;
    if (isCallback(_options)) {
      assert('Unexpected arguments', arguments.length === 2);
      options = {};
      callback = _options;
    } else if (isCallback(_callback)) {
      assert('Unexpected arguments', arguments.length === 3);
      assert('Unexpected arguments', isOptions(_options));
      options = _options;
      callback = _callback;
    } else {
      options = _options || {};
    }

    assert(
      `'${name}' cannot be used as a route name.`,
      (() => {
        if (options.overrideNameAssertion === true) {
          return true;
        }

        return ['basic', 'application'].indexOf(name) === -1;
      })()
    );

    assert(
      `'${name}' is not a valid route name. It cannot contain a ':'. You may want to use the 'path' option instead.`,
      name.indexOf(':') === -1
    );

    if (this.enableLoadingSubstates) {
      createRoute(this, `${name}_loading`, {
        resetNamespace: options.resetNamespace,
      });
      createRoute(this, `${name}_error`, {
        resetNamespace: options.resetNamespace,
        path: dummyErrorRoute,
      });
    }

    if (callback) {
      let fullName = getFullName(this, name, options.resetNamespace);
      let dsl = new DSLImpl(fullName, this.options);

      createRoute(dsl, 'loading');
      createRoute(dsl, 'error', { path: dummyErrorRoute });

      callback.call(dsl);

      createRoute(this, name, options, dsl.generate());
    } else {
      createRoute(this, name, options);
    }
  }

  /** Adds the routes of a `RouteMap`. */
  draw(map: RouteMap): void {
    this.#draw(map as unknown as RefTree, mapInfo(map).children, mapInfo(map).links ?? {});
  }

  #draw(refs: RefTree, children: MapChildren, links: NonNullable<MountDef['links']>): void {
    let { refScope } = this.options;

    for (let [name, def] of Object.entries(children)) {
      if (def.kind === 'external') {
        continue;
      }

      let ref = refs[name]!;
      let options = { ...def.options };

      if (def.kind === 'mount') {
        this.#mount((options as MountDef['options']).engine ?? name, {
          as: name,
          path: options.path,
          resetNamespace: options.resetNamespace,
          routes: def.routes,
          links: def.links ?? links,
          ref,
        });
        continue;
      }

      assert(
        `${ref} of ${refScope.label} has \`resetNamespace\`, which only works in the application's route map.`,
        !options.resetNamespace || refScope.mountPoint === null
      );
      refScope.addRoute(ref, getFullName(this, name, options.resetNamespace));
      let { children: grandchildren } = def;
      if (grandchildren) {
        this.route(name, options, function (this: DSL) {
          (this as DSLImpl).#draw(ref, grandchildren, links);
        });
      } else {
        this.route(name, options);
      }
    }

    if (hasImplicitIndex(children)) {
      refScope.addRoute(refs['index']!, getFullName(this, 'index'));
    }
  }

  push(
    url: string,
    name: string,
    callback?: MatchCallback,
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    serialize?: (model: {}, params: string[]) => { [key: string]: unknown | undefined }
  ): void {
    let parts = name.split('.');

    if (this.options.engineInfo) {
      let localFullName = name.slice(this.options.engineInfo.fullName.length + 1);
      let routeInfo: EngineRouteInfo = Object.assign({ localFullName }, this.options.engineInfo);

      if (serialize) {
        routeInfo.serializeMethod = serialize;
      }

      this.options.addRouteForEngine(name, routeInfo);
    } else if (serialize) {
      throw new Error(
        `Defining a route serializer on route '${name}' outside an Engine is not allowed.`
      );
    }

    if (url === '' || url === '/' || parts[parts.length - 1] === 'index') {
      this.explicitIndex = true;
    }

    this.matches.push(url, name, callback);
  }

  generate(): MatchCallback {
    let dslMatches = this.matches;

    if (!this.explicitIndex) {
      this.route('index', { path: '/' });
    }

    return (match) => {
      for (let i = 0; i < dslMatches.length; i += 3) {
        match(dslMatches[i] as string).to(
          dslMatches[i + 1] as string,
          dslMatches[i + 2] as MatchCallback
        );
      }
    };
  }

  mount(_name: string, options: Omit<AnyMountOptions, 'ref'> = {}): void {
    this.#mount(_name, options);
  }

  #mount(_name: string, options: AnyMountOptions): void {
    let engineRouteMap: DSLCallback | RouteMap | undefined =
      options.routes ?? this.options.resolveRouteMap(_name)?.class;
    let name = options.as || _name;
    let { path } = options;

    let fullName = getFullName(this, name, options.resetNamespace);

    let engineInfo: EngineInfo = {
      name: _name,
      instanceId: uuid++,
      mountPoint: fullName,
      fullName,
      parent: this.options.engineInfo,
    };

    let refScope = new RefScope(fullName, this.options.refScope);
    if (isRouteMap(engineRouteMap)) {
      refScope.link(engineRouteMap, options.links ?? {});
    }
    if (options.ref) {
      this.options.refScope.addMount(options.ref, refScope);
    }

    if (typeof path !== 'string') {
      path = `/${name}`;
    }

    let callback;
    let dummyErrorRoute = `/_unused_dummy_error_path_route_${name}/:error`;
    if (engineRouteMap) {
      let shouldResetEngineInfo = false;
      let oldEngineInfo = this.options.engineInfo;
      if (oldEngineInfo) {
        shouldResetEngineInfo = true;
        this.options.engineInfo = engineInfo;
      }

      let optionsForChild = Object.assign({ engineInfo }, this.options, { refScope });
      let childDSL = new DSLImpl(fullName, optionsForChild);

      createRoute(childDSL, 'loading');
      createRoute(childDSL, 'error', { path: dummyErrorRoute });

      if (isRouteMap(engineRouteMap)) {
        childDSL.draw(engineRouteMap);
      } else {
        engineRouteMap.call(childDSL);
      }

      callback = childDSL.generate();

      if (shouldResetEngineInfo) {
        this.options.engineInfo = oldEngineInfo;
      }
    }

    let localFullName = 'application';
    let routeInfo = Object.assign({ localFullName }, engineInfo);

    if (this.enableLoadingSubstates) {
      // These values are important to register the loading routes under their
      // proper names for the Router and within the Engine's registry.
      let substateName = `${name}_loading`;
      let localFullName = `application_loading`;
      let routeInfo = Object.assign({ localFullName }, engineInfo);
      createRoute(this, substateName, {
        resetNamespace: options.resetNamespace,
      });
      this.options.addRouteForEngine(substateName, routeInfo);

      substateName = `${name}_error`;
      localFullName = `application_error`;
      routeInfo = Object.assign({ localFullName }, engineInfo);
      createRoute(this, substateName, {
        resetNamespace: options.resetNamespace,
        path: dummyErrorRoute,
      });
      this.options.addRouteForEngine(substateName, routeInfo);
    }

    this.options.addRouteForEngine(fullName, routeInfo);

    this.push(path, fullName, callback);
  }
}

function canNest(dsl: DSLImpl) {
  return dsl.parent !== 'application';
}

function getFullName(dsl: DSLImpl, name: string, resetNamespace?: boolean) {
  if (canNest(dsl) && resetNamespace !== true) {
    return `${dsl.parent}.${name}`;
  } else {
    return name;
  }
}

function createRoute(
  dsl: DSLImpl,
  name: string,
  options: RouteOptions = {},
  callback?: MatchCallback
) {
  let fullName = getFullName(dsl, name, options.resetNamespace);

  if (typeof options.path !== 'string') {
    options.path = `/${name}`;
  }

  dsl.push(options.path, fullName, callback, options.serialize);
}
