// A context (`Publr.context` at a module's top level): one store for each root its
// component draws, and the parts drawn inside a root read that root's, the nearest.
// On a site (pjsx's zig target) each root's element carries its store
// (`Publr.createContextStore`) and a part's `$menu::…` binding walks up to it; in the DOM
// target the root makes its instance in its scope (`family()`), and the parts reach it
// through theirs. A part drawn outside every root is an error naming the context.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRuntime, tick, html, $$, fire, type Runtime } from "./helpers";
import { append, component, element, event, family, mount, text } from "../src/addons/dom";
import { reactive } from "../src/core/reactive";

let rt: Runtime;
let Publr: Runtime["Publr"];

beforeEach(async () => {
  rt = await loadRuntime();
  Publr = rt.Publr;
  Publr.createContextStore("menu", () => {
    const state = rt.reactive({ open: false });
    const toggle = () => void (state.open = !state.open);
    return { state, actions: { toggle } };
  });
});

afterEach(() => vi.restoreAllMocks());

// As pjsx writes a root (`<div data-p-store="menu">`) and its parts: a trigger and a
// content drawn as the root's children.
const parts =
  '<button data-p-on="click:toggle" data-p-bind="aria-expanded:$menu::open">open</button>' +
  '<b class="content" data-p-text="$menu::open">false</b>';
const menu = (inner = "") => `<div data-p-store="menu" class="menu">${parts}${inner}</div>`;

const shown = () => $$("b.content").map((el) => el.textContent);

describe("a context on a site", () => {
  it("gives each root its own: a click opens only its own menu", async () => {
    html(`<main>${menu()}${menu()}</main>`);
    Publr.hydrate(document);
    await tick();
    const [first, second] = $$("button");
    fire(first!, "click");
    await tick();
    expect(shown()).toEqual(["true", "false"]);
    expect(first!.getAttribute("aria-expanded")).toBe("true");
    expect(second!.getAttribute("aria-expanded")).toBe("false");
    fire(second!, "click");
    fire(first!, "click");
    await tick();
    expect(shown()).toEqual(["false", "true"]);
  });

  it("lets a part read the nearest root's when roots nest", async () => {
    html(`<main>${menu(menu())}</main>`);
    Publr.hydrate(document);
    await tick();
    const [outer, inner] = $$("button");
    fire(inner!, "click");
    await tick();
    expect(shown()).toEqual(["false", "true"]);
    fire(outer!, "click");
    await tick();
    expect(shown()).toEqual(["true", "true"]);
  });

  it("names the context when a part is drawn outside every root", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    html(`<main>${menu()}<i class="outside" data-p-text="$menu::open">?</i></main>`);
    Publr.hydrate(document);
    await tick();
    expect(String(error.mock.calls[0]?.[0])).toContain('reads the context "menu"');
    expect($$("i.outside")[0]!.textContent).toBe("?");
    // The root beside it works.
    fire($$("button")[0]!, "click");
    await tick();
    expect(shown()).toEqual(["true"]);
  });
});

describe("a context in the DOM target", () => {
  // As pjsx's DOM target writes a context module: the module's declarations in a factory
  // made per root, the exports the parts import reaching the nearest root's instance.
  const make = () => {
    const $$family = family("Menu", () => {
      const state = reactive({ open: false });
      const toggle = () => void (state.open = !state.open);
      return { state, toggle };
    });
    const state = $$family.field("state");
    const toggle = $$family.action("toggle");
    const Menu = $$family.root(function Menu(props: { children?: () => Node }) {
      return element("div", (div) => {
        div.className = "menu";
        if (props.children) append(div, props.children());
      });
    });
    const Trigger = () =>
      element("button", (button) => {
        event(button, "click", () => toggle());
        append(
          button,
          text(() => String(state.open)),
        );
      });
    return { Menu, Trigger };
  };

  it("gives each root its own and the nested part the nearest", async () => {
    const { Menu, Trigger } = make();
    const host = document.createElement("div");
    const dispose = mount(host, () =>
      element("main", (main) => {
        append(main, component(Menu, { children: () => component(Trigger, {}) }));
        append(
          main,
          component(Menu, {
            children: () =>
              element("section", (section) => {
                append(section, component(Trigger, {}));
                append(section, component(Menu, { children: () => component(Trigger, {}) }));
              }),
          }),
        );
      }),
    );
    const buttons = [...host.querySelectorAll("button")];
    const values = () => buttons.map((button) => button.textContent);
    expect(values()).toEqual(["false", "false", "false"]);
    buttons[0]!.dispatchEvent(new MouseEvent("click"));
    await tick();
    expect(values()).toEqual(["true", "false", "false"]);
    buttons[2]!.dispatchEvent(new MouseEvent("click"));
    await tick();
    expect(values()).toEqual(["true", "false", "true"]);
    buttons[1]!.dispatchEvent(new MouseEvent("click"));
    await tick();
    expect(values()).toEqual(["true", "true", "true"]);
    dispose();
  });

  it("names the root when a part is drawn outside every one", () => {
    const { Trigger } = make();
    const host = document.createElement("div");
    expect(() => mount(host, () => component(Trigger, {}))).toThrow(
      "reads the context of <Menu> but is drawn outside it",
    );
  });
});
