// State at a module's top level is one object on the page (`createModuleStore`): every
// island of the module's components binds to it, and so does every read of it from another
// module, beside the islands or in an island of its own, also one that arrives later. State
// a component keeps per instance (`createLocalStore`) stays one per island. As pjsx's zig
// target writes Shared.ptsx (`export const counter = reactive({ runs: 0 })`), Local.ptsx
// (`const runs = state(0)`) and Pair.ptsx (`{counter.runs}` beside them).

import { beforeEach, describe, expect, it } from "vitest";
import { loadRuntime, tick, html, $, $$, fire, type Runtime } from "./helpers";

let rt: Runtime;
let Publr: Runtime["Publr"];

beforeEach(async () => {
  rt = await loadRuntime();
  Publr = rt.Publr;
  Publr.createModuleStore("shared", () => {
    const counter = rt.reactive({ runs: 0 });
    const onClick2 = () => void (counter.runs += 1);
    return { state: counter, actions: { onClick2 } };
  });
  Publr.createLocalStore("local", () => {
    const own = rt.reactive({ runs: 0 });
    const onClick2 = () => void (own.runs += 1);
    return { state: own, actions: { onClick2 } };
  });
  Publr.createLocalStore("pair", () => ({
    state: rt.reactive({}),
    actions: {},
    expressions: {
      e_Pair_1: (scope) => {
        const runs = scope["shared::runs"] as number;
        return runs > 0 ? `ran ${runs} times` : "never ran";
      },
    },
  }));
});

const shared =
  '<section data-p-store="shared" class="shared"><b data-p-text="$runs">0</b>' +
  '<button data-p-on="click:onClick2">+1</button></section>';
const local =
  '<section data-p-store="local" class="local"><b data-p-text="$runs">0</b>' +
  '<button data-p-on="click:onClick2">+1</button></section>';
const beside =
  '<p class="plain"><b data-p-text="$shared::runs">0</b></p>' +
  '<p class="expression" data-p-text="$e_Pair_1">never ran</p>';

const counts = (selector: string) => $$(selector).map((el) => el.textContent);

describe("state at a module's top level", () => {
  it("is one object: every island and the reads beside them move together", async () => {
    html(`${shared}<div data-p-store="pair">${shared}${shared}${beside}</div>`);
    Publr.hydrate(document);
    await tick();
    const buttons = $$(".shared button");
    fire(buttons[0], "click");
    fire(buttons[2], "click");
    fire(buttons[1], "click");
    await tick();
    expect(counts(".shared b")).toEqual(["3", "3", "3"]);
    expect($(".plain b").textContent).toBe("3");
    expect($(".expression").textContent).toBe("ran 3 times");
  });

  it("is read beside before any of its islands is drawn, and they join it", async () => {
    html(`<div data-p-store="pair">${beside}</div>`);
    Publr.hydrate(document);
    await tick();
    expect($(".plain b").textContent).toBe("0");
    const later = document.createElement("div");
    later.innerHTML = shared + shared;
    document.body.append(later);
    Publr.hydrate(later);
    fire($(".shared button"), "click");
    await tick();
    expect(counts(".shared b")).toEqual(["1", "1"]);
    expect($(".plain b").textContent).toBe("1");
    expect($(".expression").textContent).toBe("ran 1 times");
  });

  it("keeps its value when an island of it arrives later (a dynamic part's fragment)", async () => {
    html(`${shared}<div data-p-store="pair">${beside}</div>`);
    Publr.hydrate(document);
    await tick();
    fire($(".shared button"), "click");
    fire($(".shared button"), "click");
    await tick();
    // The server drew the fragment from the first values: the page's object stays as it is.
    const fragment = document.createElement("div");
    fragment.innerHTML = shared;
    document.body.append(fragment);
    Publr.hydrate(fragment);
    await tick();
    expect(counts(".shared b")).toEqual(["2", "2"]);
    fire($$(".shared button")[1], "click");
    await tick();
    expect(counts(".shared b")).toEqual(["3", "3"]);
    expect($(".plain b").textContent).toBe("3");
  });

  it("is reached by another module's store through moduleState", async () => {
    Publr.createLocalStore("reader", ({ moduleState }) => {
      const counter = moduleState!("shared") as { runs: number };
      const state = rt.reactive({
        get doubled() {
          return counter.runs * 2;
        },
      });
      return { state, actions: {} };
    });
    html(`${shared}<p data-p-store="reader"><b data-p-text="$doubled">0</b></p>`);
    Publr.hydrate(document);
    await tick();
    fire($(".shared button"), "click");
    await tick();
    expect($("[data-p-store=reader] b").textContent).toBe("2");
  });

  it("waits for its module when the read comes first", async () => {
    html(`<p class="early"><b data-p-text="$later::runs">0</b></p>`);
    Publr.hydrate(document);
    await tick();
    Publr.createModuleStore("later", () => ({ state: rt.reactive({ runs: 5 }), actions: {} }));
    await tick();
    expect($(".early b").textContent).toBe("5");
  });
});

describe("a component's own values", () => {
  it("stay one per island, beside the module's", async () => {
    html(`${local}<div data-p-store="pair">${shared}${local}${local}${beside}</div>`);
    Publr.hydrate(document);
    await tick();
    const buttons = $$(".local button");
    fire(buttons[1], "click");
    fire(buttons[1], "click");
    fire(buttons[2], "click");
    await tick();
    expect(counts(".local b")).toEqual(["0", "2", "1"]);
    expect($(".shared b").textContent).toBe("0");
    expect($(".plain b").textContent).toBe("0");
  });
});

describe("an expression beside a module's islands", () => {
  it("follows the module's store when its module registers after the reading island", async () => {
    // As Detail.ptsx on a site: Detail's store (with `e_Detail_2`) registers before Update's,
    // so the page wires the expression while `update` is not there yet.
    Publr.createLocalStore("detail", () => ({
      state: rt.reactive({}),
      actions: {},
      expressions: {
        e_Detail_2: (scope) => {
          const runs = scope["update::runs"] as number;
          return runs > 0 ? `ran ${runs} times` : "never ran";
        },
      },
    }));
    html(
      '<div data-p-store="detail"><section data-p-store="update"><b data-p-text="$runs">0</b>' +
        '<button data-p-on="click:run">Run</button></section>' +
        '<p class="plain"><b data-p-text="$update::runs">0</b></p>' +
        '<p class="expression" data-p-text="$e_Detail_2">never ran</p></div>',
    );
    Publr.hydrate(document);
    await tick();
    Publr.createModuleStore("update", () => {
      const state = rt.reactive({ runs: 0 });
      return { state, actions: { run: () => void (state.runs += 1) } };
    });
    await tick();
    fire($("button"), "click");
    fire($("button"), "click");
    await tick();
    expect($("section b").textContent).toBe("2");
    expect($(".plain b").textContent).toBe("2");
    expect($(".expression").textContent).toBe("ran 2 times");
  });
});
