// The DOM target runs the same three modules as plain JavaScript (`pjsx dom` output of
// tests/compiled/Both*.ptsx): `counter` at BothShared's top level is one object every
// BothShared and the read beside share; `state(0)` in BothLocal's body is each instance's.
import { expect, it } from "vitest";
import { mount } from "../src/addons/dom";
import { tick } from "./helpers";

it("moves every shared counter and the read beside together, each local one alone", async () => {
  // @ts-expect-error compiler output
  const { BothPair } = await import("./compiled/BothPair.js");
  // @ts-expect-error compiler output
  const { BothShared } = await import("./compiled/BothShared.js");
  const host = document.createElement("div");
  const dispose = mount(host, BothPair);
  const alone = document.createElement("div");
  const disposeAlone = mount(alone, BothShared);
  const texts = (selector: string) =>
    [...host.querySelectorAll(selector)].map((el) => el.textContent);
  const click = (index: number) =>
    host.querySelectorAll("button")[index]!.dispatchEvent(new MouseEvent("click"));

  click(0);
  click(1);
  alone.querySelector("button")!.dispatchEvent(new MouseEvent("click"));
  click(3);
  await tick();
  expect(texts("section p")).toEqual(["Shared: 3", "Shared: 3", "Local: 0", "Local: 1"]);
  expect(alone.querySelector("p")!.textContent).toBe("Shared: 3");
  expect(host.querySelector("div > p")!.textContent).toBe("Read beside: 3");
  dispose();
  disposeAlone();
});
