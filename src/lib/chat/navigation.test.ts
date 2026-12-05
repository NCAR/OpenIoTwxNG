import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleUserMessage, initialState, validateExtraction } from "./engine.ts";
import type { Extractor } from "./engine.ts";
import { NAV, NAV_IDS, readNavigation } from "./navigation.ts";
import { emptyContext, pickNudge, type ChatContext } from "./nudge.ts";
import { buildSystemPrompt } from "./llm.ts";

describe("asking to go somewhere", () => {
  const go = (text: string) => readNavigation(text)?.id ?? null;

  it("understands the plain requests", () => {
    assert.equal(go("I want analysis"), "analysis");
    assert.equal(go("take me to the forecast"), "forecast");
    assert.equal(go("I want to flash"), "flash");
    assert.equal(go("can I see the map?"), "map");
    assert.equal(go("open the library"), "library");
    assert.equal(go("show me my plan"), "plan");
    assert.equal(go("I want to see my station's data"), "deploy");
    assert.equal(go("let's go to the wizard"), "wizard");
    assert.equal(go("take me to my stations"), "stations");
    assert.equal(go("I want to sign in"), "signin");
  });

  it("takes a bare name for the places whose name is not also an answer", () => {
    assert.equal(go("analysis"), "analysis");
    assert.equal(go("Flash"), "flash");
    assert.equal(go("the map"), "map");
  });

  it("does not go for words that are answers in the planning questions", () => {
    assert.equal(go("community"), null);
    assert.equal(go("plan"), null);
    assert.equal(go("I want a community station"), null);
    assert.equal(go("rain and soil moisture"), null);
    assert.equal(go("solar panel"), null);
    assert.equal(go("my garden"), null);
    assert.equal(go("wifi"), null);
  });

  it("does not take a long story for a request", () => {
    assert.equal(go("I want to understand " + "the forecast ".repeat(20)), null);
  });

  it("every place can be asked for by its own name", () => {
    for (const t of NAV) assert.ok(NAV_IDS.includes(t.id));
  });
});

describe("the chat goes at once", () => {
  it("answers a request with Opening <place>… and the place to open", async () => {
    const turn = await handleUserMessage(initialState(), "I want analysis");
    assert.deepEqual(turn.go, { id: "analysis", label: "Analysis" });
    assert.equal(turn.reply, "Opening Analysis…");
    assert.equal(turn.understood.length, 0);
  });

  it("leaves the plan answers alone", async () => {
    const turn = await handleUserMessage(initialState(), "I want to flash");
    assert.equal(turn.go?.id, "flash");
    assert.equal(turn.state.answers.intent, null);
  });

  it("a real answer to the question being asked is still an answer", async () => {
    // "community" is an answer to the first question and not a request to leave.
    const turn = await handleUserMessage(initialState(), "community");
    assert.equal(turn.go, undefined);
    assert.equal(turn.state.answers.intent, "community");
  });

  it("a request in the middle of the questions keeps the answers so far", async () => {
    const first = await handleUserMessage(initialState(), "I want to watch my own place");
    assert.ok(first.state.answers.intent);
    const turn = await handleUserMessage(first.state, "take me to the map");
    assert.equal(turn.go?.id, "map");
    assert.equal(turn.state.answers.intent, first.state.answers.intent);
  });

  it("asking for a person still goes to support first", async () => {
    const turn = await handleUserMessage(initialState(), "I want to talk to a person");
    assert.equal(turn.go, undefined);
    assert.ok(turn.handoff);
  });
});

describe("the model may name a place, but only a real one and only when asked", () => {
  it("keeps a place that is on the list and drops one that is not", () => {
    assert.equal(validateExtraction({ go: "forecast" }).go, "forecast");
    assert.equal(validateExtraction({ go: "https://evil.example" }).go, undefined);
    assert.equal(validateExtraction({ go: "admin" }).go, undefined);
    assert.equal(validateExtraction({ go: 3 }).go, undefined);
  });

  it("opens it when the words ask to go there", async () => {
    const model: Extractor = async () => ({ go: "forecast" });
    const turn = await handleUserMessage(initialState(), "could you show me the weather outlook please", model);
    assert.equal(turn.go?.id, "forecast");
  });

  it("ignores it when the words do not ask to go anywhere (a model that guessed)", async () => {
    const model: Extractor = async () => ({ go: "forecast", intent: "watch" });
    const turn = await handleUserMessage(initialState(), "I like to keep an eye on my place", model);
    assert.equal(turn.go, undefined);
  });

  it("is told about the places in its prompt", () => {
    const prompt = buildSystemPrompt(null);
    for (const t of NAV) assert.ok(prompt.includes(`${t.id} = ${t.label}`), t.id);
  });
});

describe("what the chat says first when it is opened", () => {
  const base: ChatContext = { ...emptyContext, signedIn: true };

  it("says nothing special to someone with nothing yet", () => {
    assert.equal(pickNudge(base, []), null);
    assert.equal(pickNudge(emptyContext, []), null);
  });

  it("offers to show how to see the data of a board that was just set up", () => {
    const n = pickNudge({ ...base, flashed: { slug: "roof" }, stations: [{ slug: "roof", name: "Roof", reporting: false }] }, [])!;
    assert.match(n.text, /bring this device online on our system and see its data, right\?/);
    assert.match(n.text, /If you want, tell me and I'll show you how/);
    assert.equal(n.actions[0].how, "see-data");
    assert.equal(n.actions[0].station, "roof");
  });

  it("does not offer that once the board is already sending", () => {
    const n = pickNudge({ ...base, flashed: { slug: "roof" }, stations: [{ slug: "roof", name: "Roof", reporting: true }] }, []);
    assert.ok(n && n.id.startsWith("reporting:"));
  });

  it("offers a plan that is not saved, and only to someone signed in with nothing saved", () => {
    const plan = { ready: true, name: "NCAR Spot" };
    assert.ok(pickNudge({ ...base, plan }, [])?.text.includes("NCAR Spot"));
    assert.ok(!pickNudge({ ...base, plan, plansSaved: 2 }, [])?.id.startsWith("plan-unsaved"));
    assert.ok(pickNudge({ ...emptyContext, plan }, [])?.actions.some((a) => a.go === "signin"));
  });

  it("does not repeat a suggestion that was already made this session", () => {
    const ctx = { ...base, flashed: { slug: "roof" }, stations: [{ slug: "roof", name: "Roof", reporting: false }] };
    const first = pickNudge(ctx, [])!;
    assert.equal(pickNudge(ctx, [first.id]), null);
  });
});
