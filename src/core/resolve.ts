// Ref resolution: bind an unqualified wire ref (`$x`, bare path, action name)
// through the DOM's store chain, or a qualified `store::path` directly to a
// shared store — plus the predicate-binding pipeline every conditional
// directive goes through. Stores travel as StoreRef tuples
// ([state, actions, …] — see types.ts).

import { containerFor } from "./container";
import { HTML_STORE } from "./symbols";
import { effect, track, trigger } from "./reactivity";
import { render } from "./render";
import { STORE_ATTR, storesOn } from "./store";
import { evaluatePredicate, parsePredicate, resolvePath, stripStatePrefix } from "./parse";
import { isSlot, slotValue } from "./slots";
import { ga } from "./util";
import type { PublrElement, StoreRef } from "./types";

/** The bag (state or actions) whose top-level key owns `path`, or null. */
const bagFor = ([state, actions]: StoreRef, path: string): object | null => {
  const top = path.split(".")[0];

  return state && top in state ? state : actions && top in actions ? actions : null;
};

const noShared = new Map<string, StoreRef>();

/** Whether an island named `name` is at or above `el` (following portal back-links),
 * hydrated or not. */
export const insideIsland = (el: Element, name: string): boolean => {
  for (let node: Element | null = el; node?.getAttribute;) {
    if (ga(node, STORE_ATTR) === name) return true;
    const portalParent: ParentNode | null | undefined = (node as PublrElement)._pp?.[0];
    node = portalParent instanceof Element ? portalParent : node.parentElement;
  }

  return false;
};

/** The nearest store named `name` at or above `el` (following portal back-links): an
 * island's, or a list row's; null when none. */
export const enclosingStore = (el: Element, name: string): StoreRef | null => {
  for (let node: Element | null = el; node?.getAttribute;) {
    for (const [named, store] of storesOn(node, noShared)) {
      if (named === name) return store;
    }
    const portalParent: ParentNode | null | undefined = (node as PublrElement)._pp?.[0];
    node = portalParent instanceof Element ? portalParent : node.parentElement;
  }

  return null;
};

/** The last hydrated island named `name` inside `root`, or null. */
const lastIsland = (root: ParentNode, name: string): StoreRef | null => {
  const islands = root.querySelectorAll(`[${STORE_ATTR}]`);
  for (let at = islands.length - 1; at >= 0; at--) {
    for (const [named, store] of storesOn(islands[at], noShared)) {
      if (named === name) return store;
    }
  }

  return null;
};

// Islands as they are drawn: a read that found no island of a name follows its drawing here.
const drawnIslands = {};

/** An island named `name` has its store now: reads that found none read again. */
export const islandDrawn = (name: string): void =>
  trigger(drawnIslands, name, undefined, undefined);

/** A store named `name` read where none is above `el` (a family's state read beside the
 * family's root, which the reading island draws): the last `name` island inside the island
 * around `el`, else the last on the page; null when none. */
export const drawnStore = (el: Element, name: string): StoreRef | null => {
  for (let node: Element | null = el; node?.getAttribute;) {
    if (ga(node, STORE_ATTR)) {
      const inside = lastIsland(node, name);
      if (inside) return inside;
      break;
    }
    const portalParent: ParentNode | null | undefined = (node as PublrElement)._pp?.[0];
    node = portalParent instanceof Element ? portalParent : node.parentElement;
  }

  const onPage = lastIsland(el.ownerDocument, name);
  if (!onPage) track(drawnIslands, name);
  return onPage;
};

/**
 * Walk the store chain upward from `el` (following portal back-links so
 * portaled content resolves through its AUTHORED position — same law as React
 * portals) and return [owning store, bare path].
 *
 * A qualified `store::path` ref names its store: the nearest enclosing store of
 * that name when it holds the path (an action handed to a component that draws it
 * inside a store of its own, which may have an action of the same name), else the
 * shared store; with neither, the one the reading island drew (`drawnStore`).
 * The optional `$` state sigil applies to the whole ref:
 * `$cms::permissions.canEdit` and `cms::permissions.canEdit` are equivalent.
 *
 * Unqualified refs fall back to a shared store named by the whole ref, then to
 * the innermost store.
 */
export const resolveRef = (ref: string, el: Element): [store: StoreRef | null, rest: string] => {
  // `$` is the state-ref sigil (identical in ZSX sources and the wire);
  // strip it and resolve the bare path through the scope chain. Bare refs
  // (loop vars bound by @for, action names) carry no sigil.
  const sharedStores = containerFor(el).shared;
  const bare = stripStatePrefix(ref.trim());
  const qualifier = bare.indexOf("::");

  if (qualifier > 0) {
    const storeName = bare.slice(0, qualifier);
    const path = bare.slice(qualifier + 2);

    if (!path) return [null, path];

    // The enclosing store answers only what it holds: a component's own store named like a
    // shared one (a `navigation` component inside the `navigation` store) does not hide it.
    const shared = sharedStores.get(storeName) ?? null;
    const enclosing = enclosingStore(el, storeName) ?? (shared ? null : drawnStore(el, storeName));
    const holds = (store: StoreRef | null) =>
      !!store && (!!bagFor(store, path) || (!!store[1] && path in store[1]));

    return [holds(enclosing) || !shared ? (enclosing ?? shared) : shared, path];
  }

  let first: StoreRef | null = null;
  let node: Element | null = el;

  while (node?.getAttribute) {
    for (const [, store] of storesOn(node, sharedStores)) {
      first ??= store;

      // bagFor probes the top segment; the extra `in actions` check also
      // matches action keys that literally contain dots.
      if (bagFor(store, bare) || (store[1] && bare in store[1])) {
        return [store, bare];
      }
    }

    // Portaled content: follow the authored-parent back-link.
    const portalParent: ParentNode | null | undefined = (node as PublrElement)._pp?.[0];
    node = portalParent instanceof Element ? portalParent : node.parentElement;
  }

  if (!bare.includes(".")) {
    const store = sharedStores.get(bare);

    if (store) {
      return [store, bare];
    }
  }

  return [first, bare];
};

export const resolveValuePath = (store: StoreRef, rawPath: string): any => {
  const path = stripStatePrefix(rawPath);
  const bag = bagFor(store, path);

  return bag ? resolvePath(bag, path) : undefined;
};

/** Resolve `@name` against the nearest authored `data-name` value. */
export const resolveElementValue = (el: Element, reference: string): string | undefined => {
  if (!reference.startsWith("@")) return undefined;
  const key = reference.slice(1);
  let node: Element | null = el;

  while (node) {
    const value = (node as HTMLElement).dataset?.[key];
    if (value !== undefined) return value;
    const portalParent: ParentNode | null | undefined = (node as PublrElement)._pp?.[0];
    node = portalParent instanceof Element ? portalParent : node.parentElement;
  }

  return undefined;
};

/** The right side of a predicate: `@name` the nearest authored data value, else the literal. */
const comparedReader =
  (el: Element, literal: string | undefined): (() => string | undefined) =>
  () =>
    (literal && resolveElementValue(el, literal)) ?? literal;

export const bindRef = (
  el: Element,
  ref: string,
  callback: (store: StoreRef, rest: string) => void,
): void => {
  const [store, rest] = resolveRef(ref, el);

  if (store) {
    effect(() => callback(store, rest));
  }
};

/**
 * A predicate as a thunk that reads when called (inside an effect): a compiled
 * expression's slot, or `['not'] ref [op literal]` over a path.
 */
export const predicateValue = (el: Element, spec: string): (() => unknown) => {
  if (isSlot(spec)) return slotValue(el, spec, predicateValue);
  const [ref, negate, op, literal] = parsePredicate(spec);
  const right = comparedReader(el, literal);
  let read: () => unknown;
  if (isSlot(ref)) {
    read = slotValue(el, ref, predicateValue);
  } else {
    const [store, rest] = resolveRef(ref, el);
    read = () => (store ? resolveValuePath(store, rest) : undefined);
  }
  return () => {
    const raw = read();
    const value = op ? evaluatePredicate(raw, op, right() ?? "") : raw;
    return negate ? !value : value;
  };
};

/**
 * The shared pipeline behind -show / -class / -bind / -if and every
 * value-producing group: parse `['not'] ref [op literal]`, resolve the ref
 * against its owning store, and re-run `apply` with the (possibly negated)
 * value on every change. Plain refs pass their RAW value through (predicates
 * and negation produce booleans).
 */
export const bindPredicate = (
  el: Element,
  spec: string,
  apply: (value: any) => void,
  project: (value: unknown) => unknown = (value) => value,
): void => {
  const [ref, negate, op, literal] = parsePredicate(spec);
  if (isSlot(spec) || isSlot(ref)) {
    const read = predicateValue(el, spec);
    effect(() => apply(project(read())));
    return;
  }
  const right = comparedReader(el, literal);

  const [store, rest] = resolveRef(ref, el);
  if (!store) return;
  if (!store[0][HTML_STORE]) {
    effect(() => {
      const raw = resolveValuePath(store, rest);
      const value = op ? evaluatePredicate(raw, op, right() ?? "") : raw;
      apply(project(negate ? !value : value));
    });
    return;
  }
  render(() => {
    const raw = resolveValuePath(store, rest);
    const value = op ? evaluatePredicate(raw, op, right() ?? "") : raw;
    return project(negate ? !value : value);
  }, apply);
};
