import type { RouteMap, RouteRef } from '../map';
import { isRouteRef, mapInfo, refInfo } from '../map';

/** The full name of the route that the engine at `mountPoint` calls `name`. */
export function qualify(mountPoint: string, name: string): string {
  return /^application(_loading|_error)?$/.test(name)
    ? mountPoint + name.slice('application'.length)
    : `${mountPoint}.${name}`;
}

/** What the engine at `mountPoint` calls a route, or null when it isn't in the engine. */
export function unqualify(mountPoint: string, fullName: string): string | null {
  if (fullName.startsWith(`${mountPoint}.`)) {
    return fullName.slice(mountPoint.length + 1);
  }
  let substate = fullName.startsWith(mountPoint) ? fullName.slice(mountPoint.length) : null;
  return substate === '' || substate === '_loading' || substate === '_error'
    ? `application${substate}`
    : null;
}

/** A route on the way to another one, and the dynamic segments it adds. */
interface Step {
  handler: string;
  names: string[];
}

/**
  What route references mean in one route map: the application's, or an engine's
  at one of its mounts. The same engine mounted twice gets two scopes.
*/
export class RefScope {
  readonly children: RefScope[] = [];
  readonly #routes = new Map<RouteRef, string>();
  readonly #mounts = new Map<RouteRef, RefScope>();
  readonly #links = new Map<RouteRef, RouteRef | string>();

  constructor(
    /** The full name of the mount, or null for the application. */
    readonly mountPoint: string | null,
    readonly parent: RefScope | null
  ) {
    parent?.children.push(this);
  }

  get label(): string {
    return this.mountPoint === null ? 'the application' : `the engine at '${this.mountPoint}'`;
  }

  addRoute(ref: RouteRef, fullName: string): void {
    this.#routes.set(ref, fullName);
  }

  addMount(ref: RouteRef, scope: RefScope): void {
    this.#routes.set(ref, scope.mountPoint!);
    this.#mounts.set(ref, scope);
  }

  /** Links the engine with the route map `map` to targets in its host's map. */
  link(map: RouteMap, links: Readonly<Record<string, RouteRef | string>>): void {
    for (let [name, def] of Object.entries(mapInfo(map).children)) {
      if (def.kind === 'external') {
        let target = name in links ? links[name] : undefined;
        if (typeof target !== 'string' && !isRouteRef(target)) {
          throw new Error(
            `${this.#upcaseLabel} links to '${name}', and its host doesn't say where that is. ` +
              `Add '${name}' to the links of the map that mounts it.`
          );
        }
        this.#links.set((map as unknown as Record<string, RouteRef>)[name]!, target);
      }
    }
  }

  /** The full name of the route that `ref` stands for here. */
  resolve(ref: RouteRef): string {
    let { kind, inEngine } = refInfo(ref);

    if (kind === 'external') {
      let target = this.#links.get(ref);
      if (target === undefined || this.parent === null) {
        throw new Error(this.#explain(ref));
      }
      if (typeof target !== 'string') {
        return this.parent.resolve(target);
      }
      let { mountPoint } = this.parent;
      return mountPoint === null ? target : qualify(mountPoint, target);
    }

    if (inEngine) {
      let scope = this.#mounts.get(inEngine.mount);
      if (scope !== undefined) {
        return scope.resolve(inEngine.ref);
      }
    }

    let own = this.#routes.get(ref);
    if (own === undefined) {
      throw new Error(this.#explain(ref));
    }
    return own;
  }

  /** Every link has to lead somewhere, so check them once the map is complete. */
  validate(stepsTo: (routeName: string) => Step[] | undefined): void {
    for (let [external, target] of this.#links) {
      this.#validateLink(external, target, stepsTo);
    }
    this.children.forEach((child) => child.validate(stepsTo));
  }

  #validateLink(
    external: RouteRef,
    target: RouteRef | string,
    stepsTo: (routeName: string) => Step[] | undefined
  ): void {
    let { path, segments } = refInfo(external);
    let link = `The link '${path}' of ${this.label} goes to`;

    let name: string;
    try {
      name = this.resolve(external);
    } catch (error) {
      throw new Error(`${link} ${target}, which can't be resolved. ${(error as Error).message}`);
    }

    let steps = stepsTo(name);
    if (steps === undefined) {
      throw new Error(`${link} '${name}', and there is no such route.`);
    }

    let available = steps.flatMap((step) => step.names);
    let extra = available.length - segments.length;
    if (extra < 0) {
      throw new Error(
        `${link} '${name}', which has ${available.length} dynamic segment(s). ` +
          `The engine passes ${segments.length}: ${segments.join(', ')}.`
      );
    }

    // The engine doesn't know about the rest, so the URL it's shown at has to have them.
    let above = new Set(stepsTo(this.mountPoint!)!.map((step) => step.handler));
    let missing = steps
      .flatMap((step) => step.names.map((segment) => ({ segment, known: above.has(step.handler) })))
      .slice(0, extra)
      .find(({ known }) => !known);
    if (missing !== undefined) {
      throw new Error(
        `${link} '${name}', which also needs '${missing.segment}'. The engine doesn't pass it, ` +
          `and it isn't in the URL of every page of the engine.`
      );
    }
  }

  get #upcaseLabel(): string {
    return this.label.charAt(0).toUpperCase() + this.label.slice(1);
  }

  #root(): RefScope {
    return this.parent === null ? this : this.parent.#root();
  }

  #all(): RefScope[] {
    return [this, ...this.children.flatMap((child) => child.#all())];
  }

  #has(ref: RouteRef): boolean {
    return this.#routes.has(refInfo(ref).inEngine?.mount ?? ref) || this.#links.has(ref);
  }

  #explain(ref: RouteRef): string {
    for (let scope = this.parent; scope !== null; scope = scope.parent) {
      if (scope.#has(ref)) {
        return (
          `${ref} is a route of ${scope.label}, and ${this.label} can't link to it directly. ` +
          `Declare an \`external()\` route in the engine's route map, and link it where the engine is mounted.`
        );
      }
    }

    let owners = this.#root()
      .#all()
      .filter((scope) => scope.#has(ref));
    if (owners.length > 0) {
      return (
        `${ref} is from the route map of ${owners.map((scope) => scope.label).join(' and ')}, ` +
        `but it was used from ${this.label}. Take the reference from the route map of ${this.label}. ` +
        `If this is the engine's own code, it is probably using the host's router service.`
      );
    }

    let twin = [...this.#routes.keys(), ...this.#links.keys()].some(
      (own) => String(own) === String(ref)
    );
    if (twin) {
      return (
        `${ref} looks like a route of ${this.label}, but it comes from another route map. ` +
        `The module with the route map was probably loaded twice.`
      );
    }
    return `${ref} is not in the route map of ${this.label}.`;
  }
}
