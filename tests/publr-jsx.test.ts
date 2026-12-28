// The authoring face over the DOM target: a polymorphic Dynamic root that
// forwards the caller's ARIA and data props, a Slot that adopts its one child,
// and the two helpers the server renders identically.
import { expect, it } from "vitest";
import * as jsx from "../src/addons/jsx";
import { state } from "../src/runtime";
import { createRegion, flushRegion, inRegion } from "../src/core/render";
import { tick } from "./helpers";

it("renders Dynamic as the named tag and forwards the caller's data and aria props", async () => {
  const pressed = state(false);
  const Button = (props: { label: string; children?: unknown }) =>
    jsx.Dynamic({
      as: "button",
      class: "btn",
      get "aria-pressed"() {
        return pressed.read();
      },
      onClick: () => pressed.write(true),
      children: [props.label, ...(Array.isArray(props.children) ? props.children : [])],
    });
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.component(Button, {
      label: "Go",
      "data-part": "trigger",
      role: "tab",
      label2: "no",
    } as never),
  );
  const button = host.querySelector("button")!;
  expect(button.className).toBe("btn");
  expect(button.dataset.part).toBe("trigger");
  expect(button.getAttribute("role")).toBe("tab");
  expect(button.hasAttribute("label2")).toBe(false);
  expect(button.textContent).toBe("Go");
  expect(button.getAttribute("aria-pressed")).toBe("false");
  button.click();
  await tick();
  expect(button.getAttribute("aria-pressed")).toBe("true");
  dispose();
});

it("adopts the one authored element through Slot and merges props onto it", () => {
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.Slot({
      "data-part": "content",
      children: [jsx.element("a", (el) => jsx.attribute(el, "href", "/x"))],
    }),
  );
  const link = host.querySelector("a")!;
  expect(link.dataset.part).toBe("content");
  expect(link.getAttribute("href")).toBe("/x");
  expect(() => jsx.Slot({ children: ["text"] })).toThrow(/one Element child/);
  dispose();
});

it("keeps the adopted element's own classes through Slot", () => {
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.element("p", (paragraph) => {
      jsx.append(
        paragraph,
        jsx.Slot({
          class: "",
          children: [jsx.element("button", (el) => jsx.classes(el, () => "own look"))],
        }),
      );
      jsx.append(
        paragraph,
        jsx.Slot({
          class: "w-full",
          children: [jsx.element("a", (el) => jsx.classes(el, () => "own"))],
        }),
      );
    }),
  );
  expect(host.querySelector("button")!.className).toBe("own look");
  expect(host.querySelector("a")!.className).toBe("own w-full");
  dispose();
});

it("leaves the adopted element's own attributes alone while the Slot has none to give", async () => {
  const label = state<string | undefined>(undefined);
  const open = state(false);
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.Slot({
      get "aria-label"() {
        return label.read();
      },
      get "aria-expanded"() {
        return open.read();
      },
      get title() {
        return label.read();
      },
      id: undefined,
      disabled: false,
      hidden: undefined,
      style: undefined,
      children: [
        jsx.element("button", (el) => {
          jsx.attribute(el, "aria-label", "Options");
          jsx.attribute(el, "id", "own");
          jsx.attribute(el, "disabled", true);
          jsx.attribute(el, "hidden", true);
          jsx.attribute(el, "style", "color: red");
        }),
      ],
    }),
  );
  const button = host.querySelector("button")!;
  expect(button.getAttribute("aria-label")).toBe("Options");
  expect(button.id).toBe("own");
  expect(button.disabled).toBe(true);
  expect(button.hidden).toBe(true);
  expect(button.getAttribute("style")).toContain("red");
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.hasAttribute("title")).toBe(false);
  label.write("Account");
  open.write(true);
  await tick();
  expect(button.getAttribute("aria-label")).toBe("Account");
  expect(button.title).toBe("Account");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  label.write(undefined);
  await tick();
  expect(button.getAttribute("aria-label")).toBe("Options");
  expect(button.hasAttribute("title")).toBe(false);
  dispose();
});

it("adds a Slot's class and style to the child's own once they are set, and takes them back", async () => {
  const look = state<string | undefined>(undefined);
  const width = state<string | undefined>(undefined);
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.Slot({
      get class() {
        return look.read();
      },
      get style() {
        return width.read() && { maxWidth: width.read() };
      },
      children: [
        jsx.element("button", (el) => {
          jsx.classes(el, () => "own");
          jsx.attribute(el, "style", "color: red");
        }),
      ],
    }),
  );
  const button = host.querySelector("button")!;
  expect(button.className).toBe("own");
  expect(button.style.color).toBe("red");
  look.write("added");
  width.write("10px");
  await tick();
  expect(button.className).toBe("own added");
  expect(button.style.color).toBe("red");
  expect(button.style.maxWidth).toBe("10px");
  look.write(undefined);
  width.write(undefined);
  await tick();
  expect(button.className).toBe("own");
  expect(button.style.maxWidth).toBe("");
  dispose();
});

it("reads the adopted element's own attributes after a region has written them", async () => {
  const look = state("");
  const button = document.createElement("button");
  const region = createRegion();
  const dispose = jsx.mount(document.createElement("div"), () =>
    inRegion(region, () => {
      jsx.classes(button, () => "own look");
      jsx.attr(button, "aria-label", () => "Options");
      jsx.attr(button, "title", () => "Options");
      return jsx.Slot({
        get class() {
          return look.read();
        },
        "aria-label": undefined,
        title: "More",
        children: button,
      });
    }),
  );
  region.building = false;
  flushRegion(region);
  expect(button.className).toBe("own look");
  expect(button.getAttribute("aria-label")).toBe("Options");
  expect(button.title).toBe("More");
  look.write("added");
  await tick();
  expect(button.className).toBe("own look added");
  look.write("");
  await tick();
  expect(button.className).toBe("own look");
  dispose();
});

it("derives initials and gravatar urls the way the server does", () => {
  expect(jsx.initials("dawid urbanski")).toBe("DU");
  expect(jsx.initials("  Ada   Lovelace Byron ")).toBe("AL");
  expect(jsx.initials("")).toBe("");
  expect(jsx.gravatarUrl(" MyEmailAddress@example.com ", 80)).toBe(
    "https://gravatar.com/avatar/0bc83cb571cd1c50ba6f3e8a78ef1346?d=blank&s=80",
  );
});

it("exposes the dataset read on the runtime it re-exports", () => {
  expect(jsx.Publr.dataset("anything")).toBeUndefined();
});

it("keeps a text child live and reads node children once", async () => {
  const label = state("Draft");
  let built = 0;
  const host = document.createElement("div");
  const dispose = jsx.mount(host, () =>
    jsx.component(jsx.Dynamic, {
      as: "p",
      get children() {
        return label.read();
      },
    } as never),
  );
  expect(host.textContent).toBe("Draft");
  label.write("Saved");
  await tick();
  expect(host.textContent).toBe("Saved");
  dispose();
  const nodes = document.createElement("div");
  const disposeNodes = jsx.mount(nodes, () =>
    jsx.component(jsx.Dynamic, {
      as: "p",
      get children() {
        built += 1;
        return [document.createElement("b")];
      },
    } as never),
  );
  await tick();
  expect(built).toBe(1);
  disposeNodes();
});
