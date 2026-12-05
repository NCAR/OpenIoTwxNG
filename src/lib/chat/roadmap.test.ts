import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleUserMessage, initialState } from "./engine.ts";
import { emptyContext, pickNudge, type ChatContext } from "./nudge.ts";
import { ROADMAP, STEP_IDS, answerProgress, nextStep, readProgress, statuses, type RoadmapInput } from "./roadmap.ts";

const base: RoadmapInput = { surveyDone: true, planReady: true, reporting: false, gdexConsent: false, ticks: {} };
const ctxOf = (roadmap: RoadmapInput, extra: Partial<ChatContext> = {}): ChatContext => ({ ...emptyContext, signedIn: true, plan: { ready: roadmap.planReady, name: "Roof" }, roadmap, ...extra });

describe("the road", () => {
  it("has the steps in the order the project describes", () => {
    assert.deepEqual(STEP_IDS, ["survey", "plan", "purchase", "print", "assemble", "flash", "deploy", "gdex", "analysis", "forecast"]);
    assert.equal(ROADMAP.find((s) => s.id === "gdex")?.optional, true);
  });

  it("sees what it can and leaves the rest to the person", () => {
    const list = statuses(base);
    assert.deepEqual(list.filter((s) => s.done).map((s) => s.step.id), ["survey", "plan"]);
    assert.equal(nextStep(list)?.id, "purchase");
    const ticked = statuses({ ...base, ticks: { purchase: true, print: true } });
    assert.equal(nextStep(ticked)?.id, "assemble");
  });

  it("skips the optional step when working out what is next", () => {
    const list = statuses({ ...base, reporting: true, ticks: { purchase: true, print: true, assemble: true, flash: true } });
    assert.equal(nextStep(list)?.id, "analysis");
  });

  it("deploy is seen when the station sends readings, not ticked", () => {
    const list = statuses({ ...base, reporting: true });
    assert.equal(list.find((s) => s.step.id === "deploy")?.done, true);
    assert.equal(list.find((s) => s.step.id === "deploy")?.seen, true);
  });

  it("is done when all the required steps are", () => {
    const all = statuses({ surveyDone: true, planReady: true, reporting: true, gdexConsent: false, ticks: { purchase: true, print: true, assemble: true, flash: true, analysis: true, forecast: true } });
    assert.equal(nextStep(all), null);
  });
});

describe("what a message says about the road", () => {
  const read = (t: string) => readProgress(t);

  it("what next", () => {
    for (const t of ["what's next?", "what should I do next", "what now?", "what do I do next", "next step", "where do I go next?"]) assert.equal(read(t)?.kind, "next", t);
  });

  it("I did this, what next? marks the step I was on", () => {
    assert.equal(read("ok I did this, what should I do next?")?.kind, "done");
    assert.equal(read("done")?.kind, "done");
    assert.equal(read("I finished it")?.kind, "done");
    assert.equal(read("ok I did that")?.kind, "done");
  });

  it("names the step when it says which", () => {
    assert.deepEqual(read("I ordered the parts"), { kind: "mark", step: "purchase" });
    assert.deepEqual(read("I bought all the sensors"), { kind: "mark", step: "purchase" });
    assert.deepEqual(read("I printed the housing"), { kind: "mark", step: "print" });
    assert.deepEqual(read("I assembled everything"), { kind: "mark", step: "assemble" });
    assert.deepEqual(read("I put the parts in the housing"), { kind: "mark", step: "assemble" });
    assert.deepEqual(read("I flashed the board"), { kind: "mark", step: "flash" });
    assert.deepEqual(read("I looked at the analysis"), { kind: "mark", step: "analysis" });
    assert.deepEqual(read("I checked the forecast"), { kind: "mark", step: "forecast" });
  });

  it("where am I", () => {
    assert.equal(read("where am I?")?.kind, "status");
    assert.equal(read("show me my progress")?.kind, "status");
  });

  it("leaves planning answers alone", () => {
    for (const t of ["solar panel", "wifi", "my garden", "community", "rain and soil moisture", "I want to watch my own place", "yes"]) assert.equal(read(t), null, t);
  });
});

describe("what the chat says", () => {
  it("says what comes next, with its guide and a place to go", () => {
    const said = answerProgress({ kind: "next" }, base);
    assert.match(said.reply, /step 3 of 10: Order the parts/);
    assert.match(said.reply, /Parts checklist/);
    assert.equal(said.go?.id, "plan");
    assert.equal(said.mark, undefined);
  });

  it("I did this ticks the step I was on and guides to the one after", () => {
    const said = answerProgress({ kind: "done" }, { ...base, ticks: { purchase: true } });
    assert.equal(said.mark, "print");
    assert.match(said.reply, /Nice, print the housing is done/);
    assert.match(said.reply, /step 5 of 10: Put the parts in the housing/);
  });

  it("a step it cannot tick for the person is explained, not ticked", () => {
    const stuck: RoadmapInput = { ...base, ticks: { purchase: true, print: true, assemble: true, flash: true } };
    const said = answerProgress({ kind: "done" }, stuck);
    assert.equal(said.mark, undefined);
    assert.match(said.reply, /Deploy and Publish is not one I can tick for you/);
  });

  it("a named step is ticked even when it is not the next one", () => {
    const said = answerProgress({ kind: "mark", step: "flash" }, base);
    assert.equal(said.mark, "flash");
    assert.match(said.reply, /Nice, flash the microcontroller is done/);
    assert.match(said.reply, /step 3 of 10: Order the parts/);
  });

  it("lists where the person is", () => {
    const said = answerProgress({ kind: "status" }, { ...base, ticks: { purchase: true } });
    assert.match(said.reply, /✓ 1\. Answer the survey/);
    assert.match(said.reply, /✓ 3\. Order the parts/);
    assert.match(said.reply, /○ 4\. Print the housing/);
    assert.match(said.reply, /Next: Print the housing/);
  });
});

describe("the chat uses it", () => {
  it("answers what next from the person's own road", async () => {
    const turn = await handleUserMessage(initialState(), "what's next?", undefined, undefined, ctxOf({ ...base, ticks: { purchase: true } }));
    assert.match(turn.reply, /step 4 of 10: Print the housing/);
    assert.equal(turn.mark, undefined);
    assert.ok(turn.actions?.some((a) => a.go === "library"));
  });

  it("ticks the step when told it is done", async () => {
    const turn = await handleUserMessage(initialState(), "ok I did this, what should I do next?", undefined, undefined, ctxOf(base));
    assert.equal(turn.mark, "purchase");
    assert.match(turn.reply, /step 4 of 10: Print the housing/);
  });

  it("says nothing about a road when it does not know where the person is", async () => {
    const turn = await handleUserMessage(initialState(), "ok I did this, what should I do next?");
    assert.equal(turn.mark, undefined);
  });

  it("suggests the next step when the chat opens, for someone with a saved plan", () => {
    const n = pickNudge(ctxOf(base, { plansSaved: 1 }), [])!;
    assert.match(n.text, /step 3 of 10/);
    assert.equal(n.actions[0].progress, "next");
  });
});
