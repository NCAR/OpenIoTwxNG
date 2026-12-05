import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pageGuide } from "./guide.ts";
import { NAV_IDS } from "./navigation.ts";

describe("what the chat says on a page it took someone to", () => {
  it("says how the flasher goes, in order, and offers to tick it", () => {
    const g = pageGuide("flash")!;
    assert.match(g.text, /You're in the flasher\. Here's how it goes:/);
    assert.match(g.text, /1\. At the top, name your station/);
    assert.match(g.text, /2\. Type your Wi-Fi name and password/);
    assert.match(g.text, /3\. Plug the board into the computer with a USB cable that carries data/);
    assert.match(g.text, /4\. Wait for the green message/);
    assert.deepEqual(g.actions, [{ label: "I've flashed the board", mark: "flash" }]);
  });

  it("has words for the pages whose content is known, and none for the rest", () => {
    for (const id of ["deploy", "analysis", "forecast", "track", "plan", "map", "library", "wizard", "gdex", "stations"] as const) assert.ok(pageGuide(id)?.text.length, id);
    assert.equal(pageGuide("signin"), null);
    assert.equal(pageGuide("community"), null);
  });

  it("analysis and forecast offer to tick the step", () => {
    assert.equal(pageGuide("analysis")!.actions[0].mark, "analysis");
    assert.equal(pageGuide("forecast")!.actions[0].mark, "forecast");
  });

  it("covers every place the chat can take someone to, or leaves it out on purpose", () => {
    const silent = ["signin", "community"];
    for (const id of NAV_IDS) if (!silent.includes(id)) assert.ok(pageGuide(id), id);
  });
});
