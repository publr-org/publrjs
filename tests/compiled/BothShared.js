import * as $$dom from "publr/dom";
import { Publr } from "publr-jsx";

const { reactive } = Publr;

export const counter = reactive({ runs: 0 });

export function BothShared() {
  return (
    $$dom.element("section", $$domElement => { $$dom.append($$domElement, $$dom.element("p", $$domElement => { $$dom.append($$domElement, $$dom.literal("Shared: ")); $$dom.append($$domElement, $$dom.insert(() => counter.runs)); })); $$dom.append($$domElement, $$dom.element("button", $$domElement => { $$dom.event($$domElement, "click", (() => { counter.runs = counter.runs + 1; })); $$dom.append($$domElement, $$dom.literal("+1")); })); })
  );
}
