import type { AnyRouteRef, MountRef, RouteRef } from '../refs';
import { ExternalRouteRef, isRouteRef, MountedRouteRef } from '../refs';

/**
  What route references mean in one route map: the application's, or an engine's
  at one of its mounts. The same engine mounted twice gets two scopes.
*/
export class RefScope {
  readonly children: RefScope[] = [];
  readonly routes = new Map<RouteRef | MountRef, string>();
  readonly mounts = new Map<MountRef, RefScope>();
  readonly bindings = new Map<ExternalRouteRef, { key: string; target: AnyRouteRef }>();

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

  addRoute(ref: RouteRef | MountRef, fullName: string): void {
    let existing = this.routes.get(ref);
    if (existing !== undefined) {
      throw new Error(
        `${ref} is used twice in the route map of ${this.label}, for '${existing}' and '${fullName}'. ` +
          `A reference stands for one route.`
      );
    }
    this.routes.set(ref, fullName);
  }

  bind(externalRoutes: Record<string, ExternalRouteRef>, bind: Record<string, AnyRouteRef>): void {
    for (let key of Object.keys(externalRoutes)) {
      let target = bind[key];
      if (!isRouteRef(target)) {
        throw new Error(`The external route '${key}' of ${this.label} is not bound.`);
      }
      this.bindings.set(externalRoutes[key]!, { key, target });
    }
    for (let key of Object.keys(bind)) {
      if (!(key in externalRoutes)) {
        throw new Error(`${upcase(this.label)} has no external route '${key}'.`);
      }
    }
  }

  /** The full name of the route that `ref` stands for here. */
  resolve(ref: AnyRouteRef): string {
    if (ref instanceof ExternalRouteRef) {
      let binding = this.bindings.get(ref);
      if (binding === undefined || this.parent === null) {
        throw new Error(this.#explainExternal(ref));
      }
      return this.parent.resolve(binding.target);
    }

    if (ref instanceof MountedRouteRef) {
      let mount = this.mounts.get(ref.mount);
      if (mount === undefined) {
        throw new Error(`${ref.mount} is not in the route map of ${this.label}.`);
      }
      return mount.resolve(ref.route);
    }

    let own = this.routes.get(ref);
    if (own === undefined) {
      throw new Error(this.#explainMissing(ref));
    }
    return own;
  }

  /** Every binding has to lead somewhere, so check them once the map is complete. */
  validate(segmentsOf: (routeName: string) => string[]): void {
    for (let [external, { key, target }] of this.bindings) {
      let name: string;
      try {
        name = this.parent!.resolve(target);
      } catch (error) {
        throw new Error(
          `The external route '${key}' of ${this.label} is bound to ${target}, which can't be resolved. ` +
            (error as Error).message
        );
      }
      let available = segmentsOf(name).length;
      if (available < external.segments.length) {
        throw new Error(
          `The external route '${key}' of ${this.label} takes ${external.segments.length} model(s), ` +
            `but it is bound to '${name}', which has ${available} dynamic segment(s).`
        );
      }
    }
    this.children.forEach((child) => child.validate(segmentsOf));
  }

  #root(): RefScope {
    return this.parent === null ? this : this.parent.#root();
  }

  #all(): RefScope[] {
    return [this, ...this.children.flatMap((child) => child.#all())];
  }

  #explainExternal(ref: ExternalRouteRef): string {
    let owners = this.#root()
      .#all()
      .filter((scope) => scope.bindings.has(ref));
    if (owners.length === 0) {
      return `${ref} is not listed in the \`externalRoutes\` of any mounted engine.`;
    }
    let key = owners[0]!.bindings.get(ref)!.key;
    return (
      `The external route '${key}' belongs to ${owners.map((scope) => scope.label).join(' and ')}, ` +
      `but it was used from ${this.label}. If this is the engine's own code, it is probably using ` +
      `the host's router service. An engine that uses references needs its own.`
    );
  }

  #explainMissing(ref: RouteRef | MountRef): string {
    for (let scope = this.parent; scope !== null; scope = scope.parent) {
      let name = scope.routes.get(ref);
      if (name !== undefined) {
        return (
          `${ref} is the route '${name}' of ${scope.label}, and ${this.label} can't link to it directly. ` +
          `Declare an external reference with \`externalRouteRef()\` and bind it where the engine is mounted.`
        );
      }
    }
    let below = this.#all().filter((scope) => scope.routes.has(ref));
    if (below.length > 0) {
      return (
        `${ref} is a route of ${below.map((scope) => scope.label).join(' and ')}. From ${this.label}, ` +
        `say which mount you mean: \`routeIn(mount, ref)\`. If this is the engine's own code, ` +
        `it is probably using the host's router service.`
      );
    }
    return `${ref} is not in the route map of ${this.label}.`;
  }
}

function upcase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
