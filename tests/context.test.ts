// A context: the root draws `<MenuContext value={{ open, toggle }}>` around its parts, and
// a part calls `MenuContext.use()` for the value of the nearest one around it.
// On a site (pjsx's zig target, `context.zig`) each root's element carries a store of its
// own (`Publr.createContextStore`) and a part's `$menu::…` binding walks up to it; in the
// DOM target the provider keeps its value in its scope (`Publr.context`), and a part's
// `use()` reaches it through its own. A part drawn outside every root is an error naming
// the context.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRuntime, tick, html, $$, fire, type Runtime } from "./helpers";
import { append, component, context, element, event, mount, text, when } from "../src/addons/dom";
import { state } from "../src/core/graph";

let rt: Runtime;
let Publr: Runtime["Publr"];

beforeEach(async () => {
  rt = await loadRuntime();
  Publr = rt.Publr;
  Publr.createContextStore(
    "menu",
    () => {
      const MenuContext = rt.reactive({ open: false });
      const toggle = () => void (MenuContext.open = !MenuContext.open);
      return { state: MenuContext, actions: { toggle } };
    },
    "MenuContext",
  );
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
    expect(String(error.mock.calls[0]?.[0])).toContain(
      "reads MenuContext, but no <MenuContext> is around it",
    );
    expect($$("i.outside")[0]!.textContent).toBe("?");
    // The root beside it works.
    fire($$("button")[0]!, "click");
    await tick();
    expect(shown()).toEqual(["true"]);
  });

  it("runs a part's own handler on the nearest root's state", async () => {
    // A part whose handler is written in place keeps a store of its own, which reads its
    // root's through `above`.
    Publr.createLocalStore("menu-trigger", ({ above }) => {
      const MenuContext = above!("menu")!;
      const own = rt.reactive({});
      const onClick = () => void (MenuContext.open = !MenuContext.open);
      return { state: own, actions: { onClick } };
    });
    const trigger =
      '<button data-p-store="menu-trigger" data-p-on="click:onClick" data-p-bind="aria-expanded:$menu::open">open</button>';
    const root = (inner = "") =>
      `<div data-p-store="menu">${trigger}<b class="content" data-p-text="$menu::open">false</b>${inner}</div>`;
    html(`<main>${root()}${root(root())}</main>`);
    Publr.hydrate(document);
    await tick();
    const buttons = $$("button");
    fire(buttons[2]!, "click");
    await tick();
    expect(shown()).toEqual(["false", "false", "true"]);
    fire(buttons[0]!, "click");
    await tick();
    expect(shown()).toEqual(["true", "false", "true"]);
  });
});

describe("a context in the DOM target", () => {
  // As pjsx's DOM target writes a root and its parts: the root keeps `Publr.state` in its
  // body and draws the provider around its children; a part takes the value with `use()`.
  const make = () => {
    const MenuContext = context<{ open: ReturnType<typeof state<boolean>>; toggle: () => void }>(
      "MenuContext",
    );
    const Menu = (props: { children?: unknown }) => {
      const open = state(false);
      const toggle = () => void (open.value = !open.value);
      return element("div", (div) => {
        div.className = "menu";
        append(
          div,
          component(MenuContext, {
            get value() {
              return { open, toggle };
            },
            get children() {
              return props.children;
            },
          }),
        );
      });
    };
    const Trigger = () => {
      const { open, toggle } = MenuContext.use();
      return element("button", (button) => {
        event(button, "click", () => toggle());
        append(
          button,
          text(() => String(open.value)),
        );
      });
    };
    return { Menu, Trigger };
  };

  it("gives each root its own and the nested part the nearest", async () => {
    const { Menu, Trigger } = make();
    const host = document.createElement("div");
    const dispose = mount(host, () =>
      element("main", (main) => {
        append(
          main,
          component(Menu, {
            get children() {
              return component(Trigger, {});
            },
          }),
        );
        append(
          main,
          component(Menu, {
            get children() {
              return element("section", (section) => {
                append(section, component(Trigger, {}));
                append(
                  section,
                  component(Menu, {
                    get children() {
                      return component(Trigger, {});
                    },
                  }),
                );
              });
            },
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

  it("reaches the provider from a part drawn later, under a condition", async () => {
    const { Menu, Trigger } = make();
    const shown = state(false);
    const host = document.createElement("div");
    const dispose = mount(host, () =>
      component(Menu, {
        get children() {
          return when(
            () => shown.value,
            () => component(Trigger, {}),
          );
        },
      }),
    );
    expect(host.querySelector("button")).toBeNull();
    shown.value = true;
    await tick();
    const button = host.querySelector("button")!;
    expect(button.textContent).toBe("false");
    button.dispatchEvent(new MouseEvent("click"));
    await tick();
    expect(button.textContent).toBe("true");
    dispose();
  });

  it("names the context when a part is drawn outside every provider", () => {
    const { Trigger } = make();
    const host = document.createElement("div");
    expect(() => mount(host, () => component(Trigger, {}))).toThrow(
      "reads MenuContext, but no <MenuContext> is around it",
    );
  });
});
