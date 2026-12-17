import { prepareStore } from "./store-setup";
// Store registry: shared stores, local island definitions, SSR seeding,
// deep merge, and `watch` block wiring.
//
// The registry holds StoreRef TUPLES ([state, actions, watch?, init?] — see
// types.ts); user-facing shapes (StoreDefinition in, CreatedStore out)
// convert here at the boundary.

import { getStoreTag, tagStore } from "./symbols";
import { reactive, unwrap } from "./reactive";
import {
  createScope,
  disposeScope,
  effect,
  onCleanup,
  runInScope,
  track,
  trigger,
  untrack,
} from "./reactivity";
import { subscribeIn } from "./subscribe";
import { resolvePath } from "./parse";
import { isFn, isObj } from "./util";
import type {
  Actions,
  CreatedStore,
  LocalStoreDefinition,
  PublrElement,
  State,
  StoreDefinition,
  StoreDefinitionFactory,
  StoreParts,
  StoreRef,
  WatchSpec,
} from "./types";

export const STORE_ATTR = "data-p-store";
/** A list row's alias on a row root that is an island of its own (`_pw` holds the row). */
export const ROW_ATTR = "data-p-row";

/** The stores an element carries, innermost first, by name: its island's, then the list
 * row's when the row's root is that island. A shared store's island has no `_ps` of its
 * own until hydrated; `shared` answers for it. */
export function* storesOn(
  node: Element,
  shared: Map<string, StoreRef>,
): Generator<[name: string, store: StoreRef]> {
  const el = node as PublrElement;
  const name = node.getAttribute(STORE_ATTR);
  const own = name ? (el._ps ?? shared.get(name)) : null;
  if (name && own) yield [name, own];
  const row = el._pw ? node.getAttribute(ROW_ATTR) : null;
  if (row && el._pw) yield [row, el._pw];
}

import { browserStores, defaultStores, containerFor, StoreContainer } from "./container";

export const sharedStores = browserStores.shared;
export const createdStores = browserStores.created;
export const localStores = new Map<
  string,
  StoreDefinitionFactory<any, any, LocalStoreDefinition>
>();

/** Keys that reach an object's prototype: a payload never merges into one, or JSON from a
 * page or a server could change every object there is. */
const prototypeKeys: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export const deepMerge = (target: any, source: any): void => {
  for (const key in source) {
    if (prototypeKeys.has(key)) continue;

    const sourceValue = source[key];
    const targetValue = target[key];

    if (
      sourceValue &&
      isObj(sourceValue) &&
      !Array.isArray(sourceValue) &&
      targetValue &&
      isObj(targetValue)
    ) {
      deepMerge(targetValue, sourceValue);
      continue;
    }

    const descriptor = Object.getOwnPropertyDescriptor(target, key);

    if (!descriptor || descriptor.writable || descriptor.set) {
      target[key] = sourceValue;
    }
  }
};

/** Deep-merge a JSON payload into (the raw target of) `state`. Bad JSON is a no-op. */
/** A root's `data-p` seed without what is not state: keys starting with `$` are the
 * component's props (`$props`, or one `$<prop>` each) and its cache metadata. */
const seedState = (seed: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(seed).filter(([key]) => !key.startsWith("$")));

/** A root's seed read once: its store's props and its state come from the same `data-p`
 * as a root mounts, so the last text read is kept with what it parsed to until its state
 * takes it. Props take the `$` keys and state the rest, so the two never share a part. */
let lastSeedText: string | undefined;
let seedParsed: unknown;

const parseSeed = (jsonText: string): unknown => {
  if (jsonText !== lastSeedText) {
    seedParsed = JSON.parse(jsonText);
    lastSeedText = jsonText;
  }
  return seedParsed;
};

/** The props a root's seed carries for its store: `$props`, and each `$<prop>` beside the state. */
export const seedProps = (jsonText: string | null | undefined): Record<string, unknown> => {
  if (!jsonText) return {};
  try {
    const seed = parseSeed(jsonText) as any;
    if (!seed || typeof seed !== "object" || Array.isArray(seed)) return {};
    const props: Record<string, unknown> = { ...(seed.$props ?? {}) };
    for (const [key, value] of Object.entries(seed)) {
      if (key.startsWith("$") && key !== "$props" && key !== "$cache") props[key.slice(1)] = value;
    }
    return props;
  } catch {
    return {};
  }
};

export const applyInlineSeed = (state: any, jsonText: string | null | undefined): void => {
  if (jsonText) {
    try {
      const seed = parseSeed(jsonText) as Record<string, unknown>;
      // The state takes the seed's parts as they are: the next root parses its own.
      lastSeedText = undefined;
      deepMerge(unwrap(state), seedState(seed));
    } catch {}
  }
};

export const wireWatchBlock = (state: any, watchSpec: WatchSpec, el: Element | null): void => {
  const storeName = getStoreTag(unwrap(state))?.[0];

  for (const rawKey of Object.keys(watchSpec)) {
    const handler = watchSpec[rawKey];

    if (!isFn(handler)) {
      continue;
    }

    if (rawKey === "*" || rawKey.startsWith("*:")) {
      if (!storeName) {
        continue;
      }

      const filter = rawKey === "*" ? null : rawKey.slice(2);

      const unsubscribe = subscribeIn(
        getStoreTag(unwrap(state))?.[2] ?? browserStores,
        storeName,
        (change: import("./types").Change) => {
          if (filter === "static" && change.isComputed) {
            return;
          }

          if (filter === "computed" && !change.isComputed) {
            return;
          }

          handler(change.newValue, change.oldValue, { path: change.path, el });
        },
      );

      onCleanup(unsubscribe);
      continue;
    }

    for (const path of rawKey
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)) {
      let oldValue: unknown;
      let primed = false;

      effect(
        () => {
          const value = resolvePath(state, path);

          if (!primed) {
            oldValue = value;
            primed = true;
            return;
          }

          if (oldValue !== value) {
            handler(value, oldValue, { path, el });
          }

          oldValue = value;
        },
        { label: path },
      );
    }
  }
};

/** Repackage named store parts into the internal StoreRef tuple. */
export const toRef = (parts: StoreParts): StoreRef =>
  // eslint-disable-next-line typescript/unbound-method
  [parts.state, parts.actions, parts.watch, parts.init, parts.refs, parts.expressions];

export const resolveActions = <S extends State, A extends Actions>(
  actions: A | ((context: { state: S }) => A) | undefined,
  state: S,
): A => (isFn(actions) ? actions({ state }) : (actions ?? ({} as A)));

/** Materialize a definition with a stable self-reference to its eventual state. */
export const resolveDefinition = <
  S extends State,
  A extends Actions,
  D extends Omit<StoreDefinition<S, A>, "init">,
>(
  factory: StoreDefinitionFactory<S, A, D>,
  root?: Element,
  container: StoreContainer = root ? containerFor(root) : defaultStores(),
): [definition: D, target: S, bind: (state: S) => void] => {
  let current = {} as S;
  const state = new Proxy(Object.create(null), {
    get(_target, key) {
      return current[key];
    },
    set(_target, key, value) {
      (current as State)[key] = value;
      return true;
    },
    has(_target, key) {
      return key in current;
    },
  }) as S;
  // State the module imports from another module: that module's one store on the page.
  const moduleState = (name: string): State | undefined => moduleStore(container, name)?.[0];
  // A context's state: the nearest root's around this island.
  const above = (name: string): State | undefined => {
    const found = root ? stateAbove(root, name) : undefined;
    if (!found) throw outsideContext(name);
    return found;
  };
  const props = root ? seedProps(root.getAttribute("data-p")) : {};
  const [definition, start] = prepareStore(() => factory({ state, moduleState, above, props }));
  const target = (definition.state ?? {}) as S;

  current = target;

  return [
    definition,
    target,
    (next) => {
      current = next;
      start();
    },
  ];
};

const noShared = new Map<string, StoreRef>();

/** The state of the nearest island named `name` around `root` (portals followed back to
 * where they were authored). */
const stateAbove = (root: Element, name: string): State | undefined => {
  let node: Element | null = root.parentElement;

  while (node?.getAttribute) {
    for (const [named, store] of storesOn(node, noShared)) {
      if (named === name) return store[0];
    }

    const back: ParentNode | null | undefined = (node as Element & { _pp?: [ParentNode] })._pp?.[0];
    node = back instanceof Element ? back : node.parentElement;
  }

  return undefined;
};

/** Flatten state and actions behind one public store facade. */
const createFacade = <S extends State, A extends Actions>(
  state: S,
  actions: A,
): CreatedStore<S, A> =>
  new Proxy(Object.create(null), {
    get(_target, key) {
      return key in state ? state[key] : actions[key as string];
    },
    set(_target, key, value) {
      (state as State)[key] = value;
      return true;
    },
    has(_target, key) {
      return key in state || key in actions;
    },
    ownKeys() {
      return [...new Set([...Reflect.ownKeys(state), ...Reflect.ownKeys(actions)])];
    },
    getOwnPropertyDescriptor(_target, key) {
      if (!(key in state) && !(key in actions)) return;
      return { enumerable: true, configurable: true };
    },
  }) as CreatedStore<S, A>;

/** Create one shared store immediately. */
export const createStore = <S extends State = State, A extends Actions = Actions>(
  name: string,
  factory: StoreDefinitionFactory<S, A>,
  container: StoreContainer = defaultStores(),
): CreatedStore<S, A> => {
  container.assertActive();
  if (container.shared.has(name)) throw new Error(`publr: duplicate store name ${name}`);
  const scope = runInScope(container.scope, createScope);
  try {
    return runInScope(scope, () => {
      const [definition, stateTarget, bindState] = resolveDefinition(factory, undefined, container);

      if (name) {
        tagStore(stateTarget, name, "", container);
      }

      // SSR seed: a <script id="publr-state-NAME"> JSON payload, merged before
      // the state goes reactive.
      if (name && typeof document !== "undefined") {
        applyInlineSeed(
          stateTarget,
          Array.from((container.root ?? document).querySelectorAll("script[id]")).find(
            (node) => node.id === "publr-state-" + name && containerFor(node) === container,
          )?.textContent,
        );
      }

      const state = reactive(stateTarget);

      bindState(state);

      const actions = resolveActions(definition.actions, state);

      const created = createFacade(state, actions);

      if (name) {
        container.shared.set(name, [state, actions, definition.watch, undefined, definition.refs]);
        container.created.set(name, created);
      }

      if (definition.watch) {
        const watch = definition.watch;
        queueMicrotask(() => {
          if (!scope.disposed) runInScope(scope, () => wireWatchBlock(state, watch, null));
        });
      }

      if (definition.init) {
        const cleanup = definition.init();
        if (isFn(cleanup)) onCleanup(cleanup);
      }

      for (const hook of registeredHooks) hook(name);
      return created;
    });
  } catch (error) {
    container.shared.delete(name);
    container.created.delete(name);
    disposeScope(scope);
    throw error;
  }
};

/**
 * What runs after a local store is registered: the lifecycle hydrates any root that
 * named the store before it existed (a page whose stores module evaluates after the
 * runtime's own load-time pass). Registered by the lifecycle module, which store.ts
 * cannot import.
 */
export const registeredHooks: Array<(name: string) => void> = [];

/** Register a store definition instantiated once for each owning DOM root. */
export const createLocalStore = <S extends State = State, A extends Actions = Actions>(
  name: string,
  factory: StoreDefinitionFactory<S, A, LocalStoreDefinition<S, A>>,
): void => {
  localStores.set(name, factory);

  for (const hook of registeredHooks) {
    hook(name);
  }
};

/** The local stores that are contexts, each with the context's name: on a site a context's
 * root (the component that draws `<MenuContext value={…}>`) keeps one store for each one
 * drawn, which the parts drawn inside it read (pjsx's `context.zig`). */
export const contextStores = new Map<string, string>();

/** Register a context's store: made for each root, as a local store is; the parts inside a
 * root read that root's, and a part outside every root is an error naming the context. */
export const createContextStore = <S extends State = State, A extends Actions = Actions>(
  name: string,
  factory: StoreDefinitionFactory<S, A, LocalStoreDefinition<S, A>>,
  context: string = name,
): void => {
  contextStores.set(name, context);
  createLocalStore(name, factory);
};

/** The error for a part that reads the context of the store `name` with no root of it
 * around. */
export const outsideContext = (name: string): Error => {
  const context = contextStores.get(name) ?? name;
  return new Error(
    `publr: this part reads ${context}, but no <${context}> is around it: draw the part inside the component that provides ${context}`,
  );
};

/**
 * The stores of state declared at a module's top level: one object on the page, shared by
 * every island of the module's components and every module that imports it, as module
 * state is in JavaScript. State a component keeps per instance is a local store instead.
 */
export const moduleStores = new Map<
  string,
  StoreDefinitionFactory<any, any, LocalStoreDefinition>
>();

/** Register the store of a module's top-level state; it is made once, when first reached. */
export const createModuleStore = <S extends State = State, A extends Actions = Actions>(
  name: string,
  factory: StoreDefinitionFactory<S, A, LocalStoreDefinition<S, A>>,
): void => {
  moduleStores.set(name, factory);
  trigger(registeredModules, name, undefined, undefined);

  for (const hook of registeredHooks) {
    hook(name);
  }
};

// Modules as they register: a read that reached one before its module loaded (a compiled
// expression beside its islands, evaluated as the page wires) reads again once it does.
const registeredModules = {};

// Module stores being made: one that reaches itself through another gets nothing.
const making = new Set<string>();

/**
 * The page's one store of the module whose store is `name`, made the first time it is
 * reached: by its first island (`root`, whose props and server text it starts from; `prime`
 * adopts that text) or by a read. Null while its module is not registered.
 */
export const moduleStore = (
  container: StoreContainer,
  name: string,
  root?: Element,
  prime?: (root: Element, state: State) => void,
): StoreRef | null => {
  const made = container.shared.get(name);
  if (made) return made;
  const factory = moduleStores.get(name);
  if (!factory) {
    track(registeredModules, name);
    return null;
  }
  if (container.scope.disposed || making.has(name)) return null;
  making.add(name);
  const scope = runInScope(container.scope, createScope);
  try {
    return untrack(() =>
      runInScope(scope, () => {
        const [definition, stateTarget, bindState] = resolveDefinition(factory, root, container);
        if (root) prime?.(root, stateTarget);
        tagStore(stateTarget, name, "", container);
        const state = reactive(stateTarget);
        bindState(state);
        const actions = resolveActions(definition.actions, state);
        const ref = toRef({
          state,
          actions,
          watch: definition.watch,
          refs: definition.refs,
          expressions: definition.expressions,
        });
        container.shared.set(name, ref);
        container.created.set(name, createFacade(state, actions));
        if (definition.watch) wireWatchBlock(state, definition.watch, null);
        return ref;
      }),
    );
  } catch (error) {
    container.shared.delete(name);
    container.created.delete(name);
    disposeScope(scope);
    throw error;
  } finally {
    making.delete(name);
  }
};

/** A browser app or server request owns this object across all async work. */
export function createStoreContainer(options: { root?: ParentNode } = {}) {
  const container = new StoreContainer(options.root);
  return {
    createStore<S extends State = State, A extends Actions = Actions>(
      name: string,
      factory: StoreDefinitionFactory<S, A>,
    ): CreatedStore<S, A> {
      return createStore(name, factory, container);
    },
    get stores(): Record<string, CreatedStore> {
      container.assertActive();
      return Object.fromEntries(container.created);
    },
    subscribe(...args: [import("./types").SubscribeFn] | [string, import("./types").SubscribeFn]) {
      return subscribeIn(container, ...args);
    },
    invalidate(tag: string, revision?: number) {
      container.assertActive();
      container.scope.cache?.invalidate(tag, revision);
    },
    invalidateAll() {
      container.assertActive();
      container.scope.cache?.invalidateAll();
    },
    get replayFrom() {
      return container.scope.cache?.replayFrom;
    },
    dispose() {
      container.dispose();
    },
  };
}
