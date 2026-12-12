import type { InternalFactory } from '@ember/-internals/owner';
import { assert } from '@ember/debug';
import type { Nullable } from '@ember/-internals/utility-types';
import type { MatchCallback } from 'route-recognizer';
import type { EngineInfo, EngineRouteInfo } from './engines';
import { isRouteRef, RouteRef, segmentsOf } from '../refs';
import type { ExternalRouteRef, RouteRefBindings } from '../refs';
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
  as?: string | RouteRef<any>;
  resetNamespace?: boolean;
  routes?: (this: DSL) => void;
  // Set by the overload below, so that an engine's external routes can't go unbound.
  externalRoutes?: Record<string, never>;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
type BindOption<E> = keyof E extends never ? { bind?: {} } : { bind: RouteRefBindings<E> };

export interface DSLCallback {
  (this: DSL): void;
}

export interface DSL {
  route(name: string): void;
  route(name: string, callback: DSLCallback): void;
  route(name: string, options: RouteOptions): void;
  route(name: string, options: RouteOptions, callback: DSLCallback): void;
  route(ref: RouteRef<any>, callback?: DSLCallback): void;
  route(ref: RouteRef<any>, options: Omit<RouteOptions, 'path'>, callback?: DSLCallback): void;

  mount(name: string): void;
  mount(name: string, options: MountOptions): void;
  mount<E extends Record<string, ExternalRouteRef<any>>>(
    name: string,
    options: Omit<MountOptions, 'externalRoutes'> & { externalRoutes: E } & BindOption<E>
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

export default class DSLImpl implements DSL {
  parent: string | null;
  // eslint-disable-next-line @typescript-eslint/no-wrapper-object-types
  matches: Array<Object | undefined>;
  enableLoadingSubstates: boolean;
  explicitIndex = false;
  options: DSLImplOptions;
  // The dynamic segments above this point, counted from the start of this route map.
  segments: string[];

  constructor(name: string | null = null, options: DSLImplOptions, segments: string[] = []) {
    this.parent = name;
    this.segments = segments;
    this.enableLoadingSubstates = Boolean(options && options.enableLoadingSubstates);
    this.matches = [];
    this.options = options;
  }

  route(name: string): void;
  route(name: string, callback: DSLCallback): void;
  route(name: string, options: RouteOptions): void;
  route(name: string, options: RouteOptions, callback: DSLCallback): void;
  route(ref: RouteRef<any>, callback?: DSLCallback): void;
  route(ref: RouteRef<any>, options: Omit<RouteOptions, 'path'>, callback?: DSLCallback): void;
  route(
    nameOrRef: string | RouteRef<any>,
    _options?: RouteOptions | DSLCallback,
    _callback?: DSLCallback
  ): void {
    let options: RouteOptions;
    let callback: Nullable<DSLCallback> = null;

    assert(
      `${String(nameOrRef)} can only be bound where an engine is mounted, not used in a route map.`,
      !isRouteRef(nameOrRef) || nameOrRef instanceof RouteRef
    );
    let ref = nameOrRef instanceof RouteRef ? nameOrRef : undefined;
    let name = ref ? ref.name : (nameOrRef as string);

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
      options = (_options as RouteOptions | undefined) || {};
    }

    let path = ref ? ref.options.path : options.path;
    let segments = [...this.segments, ...segmentsOf(path)];

    if (ref) {
      this.#assertMatches(ref, options, segments);
      options = { path, resetNamespace: ref.options.resetNamespace, ...options };
      this.options.refScope.addRoute(ref, getFullName(this, name, options.resetNamespace));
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
      let dsl = new DSLImpl(fullName, this.options, segments);

      createRoute(dsl, 'loading');
      createRoute(dsl, 'error', { path: dummyErrorRoute });

      callback.call(dsl);

      createRoute(this, name, options, dsl.generate());
    } else {
      createRoute(this, name, options);
    }
  }

  #assertMatches(ref: RouteRef, options: object, segments: string[]): void {
    assert(
      `${ref} already has its path. Remove \`path\` from the route map.`,
      !('path' in options)
    );
    assert(
      `${ref} has the dynamic segments [${ref.segments}], but the route map gives it [${segments}]. ` +
        `Set its \`parent\` to the route it's nested in.`,
      String(ref.segments) === String(segments)
    );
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

  mount(
    _name: string,
    options: Omit<MountOptions, 'externalRoutes'> & {
      externalRoutes?: Record<string, ExternalRouteRef<any>>;
      // eslint-disable-next-line @typescript-eslint/no-empty-object-type
      bind?: {};
    } = {}
  ): void {
    let engineRouteMap: DSLCallback | undefined =
      options.routes ?? this.options.resolveRouteMap(_name)?.class;
    let name = _name;

    let ref = options.as instanceof RouteRef ? options.as : undefined;
    let path = options.path;

    if (ref) {
      name = ref.name;
      path = ref.options.path;
      this.#assertMatches(ref, options, [...this.segments, ...segmentsOf(path)]);
      options = { resetNamespace: ref.options.resetNamespace, ...options };
    } else if (options.as) {
      name = options.as as string;
    }

    let fullName = getFullName(this, name, options.resetNamespace);

    let engineInfo: EngineInfo = {
      name: _name,
      instanceId: uuid++,
      mountPoint: fullName,
      fullName,
      parent: this.options.engineInfo,
    };

    let refScope = new RefScope(fullName, this.options.refScope);
    refScope.bind(options.externalRoutes ?? {}, options.bind ?? {});
    if (ref) {
      this.options.refScope.addRoute(ref, fullName);
      this.options.refScope.mounts.set(ref, refScope);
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

      engineRouteMap.call(childDSL);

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
