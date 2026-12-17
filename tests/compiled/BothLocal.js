import * as $$dom from "publr/dom";
import { Publr } from "publr-jsx";

const { state } = Publr;

export function BothLocal() {
  const runs = state(0);
  return (
    $$dom.element("section", $$domElement => { $$dom.append($$domElement, $$dom.element("p", $$domElement => { $$dom.append($$domElement, $$dom.literal("Local: ")); $$dom.append($$domElement, $$dom.insert(() => runs.value)); })); $$dom.append($$domElement, $$dom.element("button", $$domElement => { $$dom.event($$domElement, "click", (() => { runs.value = runs.value + 1; })); $$dom.append($$domElement, $$dom.literal("+1")); })); })
  );
}
