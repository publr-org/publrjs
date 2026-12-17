import * as $$dom from "publr/dom";
import { BothShared, counter } from "./BothShared.js";
import { BothLocal } from "./BothLocal.js";

export function BothPair() {
  return (
    $$dom.element("div", $$domElement => { $$dom.append($$domElement, $$dom.component(BothShared, {})); $$dom.append($$domElement, $$dom.literal(" ")); $$dom.append($$domElement, $$dom.component(BothShared, {})); $$dom.append($$domElement, $$dom.component(BothLocal, {})); $$dom.append($$domElement, $$dom.literal(" ")); $$dom.append($$domElement, $$dom.component(BothLocal, {})); $$dom.append($$domElement, $$dom.element("p", $$domElement => { $$dom.append($$domElement, $$dom.literal("Read beside: ")); $$dom.append($$domElement, $$dom.insert(() => counter.runs)); })); })
  );
}
