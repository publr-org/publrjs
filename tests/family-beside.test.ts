// A family's state read beside its root: `import { Update, state as update }` with
// `{update.runs}` next to `<Update />`. The read sits in the outer island, with no `update`
// store above it, so it takes the `update` island the outer one drew (the last, when it drew
// several), else the last on the page.

import { beforeEach, describe, expect, it } from "vitest";
import { loadRuntime, tick, html, $, $$, fire, type Runtime } from "./helpers";

let rt: Runtime;
let Publr: Runtime["Publr"];

// As pjsx's zig target writes Detail's slot: `update` read through `update::<field>`.
const beside =
  (run: (scope: any) => unknown) =>
  (scope: Record<string, unknown>): unknown =>
    run(
      new Proxy(scope, {
        get: (target, key) =>
          key === "update"
            ? new Proxy(
                {},
                {
                  get: (_, field) =>
                    typeof field === "string" ? target["update::" + field] : undefined,
                },
              )
            : target[key as string],
      }),
    );

beforeEach(async () => {
  rt = await loadRuntime();
  Publr = rt.Publr;
  Publr.createLocalStore("update", () => {
    const state = rt.reactive({ runs: 0 });
    return { state, actions: { run: () => void (state.runs += 1) } };
  });
  Publr.createLocalStore("detail", () => ({
    state: rt.reactive({ title: "Project" }),
    actions: {},
    expressions: {
      e_Detail_1: beside(({ update }) =>
        update.runs > 0 ? `ran ${update.runs} times` : "never ran",
      ),
    },
  }));
});

const update =
  '<section data-p-store="update"><b data-p-text="$runs">0</b>' +
  '<button data-p-on="click:run">Run</button></section>';

describe("a family's state read beside its root", () => {
  it("shows the island's value and follows its clicks, plain read and expression", async () => {
    html(
      `<div data-p-store="detail"><h2 data-p-text="$title">Project</h2>${update}` +
        '<p class="plain"><b data-p-text="$update::runs">0</b></p>' +
        '<p class="expression" data-p-text="$e_Detail_1">never ran</p></div>',
    );
    expect(() => Publr.hydrate(document)).not.toThrow();
    await tick();
    expect($(".plain b").textContent).toBe("0");
    expect($(".expression").textContent).toBe("never ran");
    fire($("button"), "click");
    fire($("button"), "click");
    await tick();
    expect($("section b").textContent).toBe("2");
    expect($(".plain b").textContent).toBe("2");
    expect($(".expression").textContent).toBe("ran 2 times");
  });

  it("takes the last of two islands drawn beside it", async () => {
    html(
      `<div data-p-store="detail">${update}${update}` +
        '<p class="plain"><b data-p-text="$update::runs">0</b></p>' +
        '<p class="expression" data-p-text="$e_Detail_1">never ran</p></div>',
    );
    Publr.hydrate(document);
    await tick();
    const [first, last] = $$("button");
    fire(first, "click");
    await tick();
    expect($(".plain b").textContent).toBe("0");
    expect($(".expression").textContent).toBe("never ran");
    fire(last, "click");
    await tick();
    expect($(".plain b").textContent).toBe("1");
    expect($(".expression").textContent).toBe("ran 1 times");
  });

  it("reads the island once its store arrives, after the reading island's", async () => {
    html(
      `<div data-p-store="detail">${update.replaceAll('"update"', '"later"')}` +
        '<p class="plain"><b data-p-text="$later::runs">0</b></p>' +
        '<p class="expression" data-p-text="$e_Detail_2">never ran</p></div>',
    );
    Publr.createLocalStore("detail", () => ({
      state: rt.reactive({ title: "Project" }),
      actions: {},
      expressions: {
        e_Detail_2: (scope) => {
          const runs = scope["later::runs"] as number;
          return runs > 0 ? `ran ${runs} times` : "never ran";
        },
      },
    }));
    Publr.hydrate(document);
    await tick();
    Publr.createLocalStore("later", () => {
      const state = rt.reactive({ runs: 0 });
      return { state, actions: { run: () => void (state.runs += 1) } };
    });
    await tick();
    fire($("button"), "click");
    await tick();
    expect($("section b").textContent).toBe("1");
    expect($(".plain b").textContent).toBe("1");
    expect($(".expression").textContent).toBe("ran 1 times");
  });

  it("takes the one on the page when its own island drew none", async () => {
    html(
      `${update}<div data-p-store="detail">` +
        '<p class="plain"><b data-p-text="$update::runs">0</b></p></div>',
    );
    Publr.hydrate(document);
    await tick();
    fire($("button"), "click");
    await tick();
    expect($(".plain b").textContent).toBe("1");
  });
});
