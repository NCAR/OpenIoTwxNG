import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleUserMessage, initialState, validateExtraction } from "./engine.ts";
import type { Extractor } from "./engine.ts";
import { KNOWLEDGE, KNOWLEDGE_BY_ID, KNOWLEDGE_IDS, NO_ANSWER, readKnowledge } from "./knowledge.ts";
import { buildSystemPrompt } from "./llm.ts";

describe("approved answers", () => {
  const id = (text: string) => readKnowledge(text)?.id ?? null;

  it("every answer is written text, with a source or a place to go", () => {
    const seen = new Set<string>();
    for (const e of KNOWLEDGE) {
      assert.ok(!seen.has(e.id), `duplicate id ${e.id}`);
      seen.add(e.id);
      assert.ok(e.answer.length > 40 && e.answer.length < 1200, `${e.id}: answer length`);
      assert.ok(e.match.length > 0, `${e.id}: has words that name it`);
      assert.ok(e.source || e.go || e.id === "help" || e.id === "dark-mode" || e.id === "station-key" || e.id === "mqtt" || e.id === "poe" || e.id === "chords", `${e.id}: a source or a place to go`);
      if (e.source) assert.match(e.source.url, /^https:\/\//);
    }
  });

  it("GDEX is described in GDEX's own words", () => {
    const e = KNOWLEDGE_BY_ID.gdex;
    assert.match(e.answer, /NSF NCAR's Findable, Accessible, Interoperable, and Reusable \(FAIR\) and CoreTrustSeal certified data commons for Earth System Science/);
    assert.match(e.answer, /brings together datasets, model output, and analysis tools in one platform/);
    assert.equal(e.source?.url, "https://gdex.ucar.edu/about-gdex/");
  });

  it("answers what is GDEX, and the neighbouring questions", () => {
    assert.equal(id("what is GDEX"), "gdex");
    assert.equal(id("What is the Geoscience Data Exchange?"), "gdex");
    assert.equal(id("why use gdex?"), "gdex-why");
    assert.equal(id("who can access GDEX"), "gdex-access");
    assert.equal(id("what is CoreTrustSeal?"), "coretrustseal");
    assert.equal(id("what is DECS"), "decs");
    assert.equal(id("what does FAIR mean"), "fair");
    assert.equal(id("how do I submit a dataset to GDEX?"), "gdex-submit");
    assert.equal(id("how long does GDEX keep data"), "gdex-retention");
    assert.equal(id("how do I contact GDEX help?"), "gdex-help");
    assert.equal(id("what is a DOI"), "gdex-doi");
  });

  it("answers what is on this site", () => {
    assert.equal(id("what is a station key?"), "station-key");
    assert.equal(id("what is the flasher?"), "flasher");
    assert.equal(id("what is MQTT"), "mqtt");
    assert.equal(id("what is the NCAR research network?"), "ncar-network");
    assert.equal(id("what is the sharing record"), "sharing-record");
    assert.equal(id("how do I share my plan with a QR code?"), "view-link");
    assert.equal(id("what is the Analysis page"), "analysis");
    assert.equal(id("how do I switch to dark mode?"), "dark-mode");
    assert.equal(id("what can you do?"), "help");
    assert.equal(id("what are the steps?"), "roadmap");
    assert.equal(id("how do I print the housing?"), "print-housing");
  });

  it("is not triggered by an answer to a planning question, only by a question", () => {
    assert.equal(id("GDEX"), null);
    assert.equal(id("yes, publish in GDEX"), null);
    assert.equal(id("solar panel"), null);
    assert.equal(id("community"), null);
    assert.equal(id("rain and soil moisture"), null);
  });

  it("every entry can be found by asking about it", () => {
    const asks: Record<string, string> = {
      gdex: "what is gdex", "gdex-here": "how does publishing to GDEX work here", fair: "what is FAIR", "gdex-submit": "how do I submit data to GDEX",
      "gdex-doi": "what is a DOI", "gdex-retention": "how long does GDEX keep data", "gdex-help": "who do I contact for GDEX help", "nsf-ncar": "what is NSF NCAR",
      cisl: "what is CISL", decs: "what is DECS", "data-commons": "what is the data commons", cirrus: "what is CIRRUS", credit: "what is CREDIT",
      openiotwx: "what is OpenIoTwx", roadmap: "what are the steps", plan: "what is a plan", station: "what is a station", "station-key": "what is a station key",
      flasher: "what is the flasher", "atom-lite": "what is the Atom Lite", mqtt: "what is MQTT", "pi-gateway": "what is LoRa", poe: "what is PoE",
      "ncar-network": "what is the NCAR network", "sharing-record": "what is the sharing record", "view-link": "what is a QR code", analysis: "what is analysis",
      forecast: "what is the forecast", svi: "what is SVI", ejscreen: "what is EJScreen", chords: "what is CHORDS", licence: "what licence do I choose",
      "print-housing": "how do I print the housing", parts: "where do I buy the parts", assemble: "how do I assemble the station", "dark-mode": "how do I turn on dark mode",
      help: "what can you do", "gdex-why": "why use gdex", "gdex-access": "who can use gdex", coretrustseal: "what is CoreTrustSeal",
    };
    for (const e of KNOWLEDGE) assert.ok(asks[e.id], `${e.id}: add a test question`);
    for (const [want, q] of Object.entries(asks)) assert.equal(id(q), want, q);
  });
});

describe("the chat answers from that list, and does not guess", () => {
  it("gives the approved text and a button to read the source", async () => {
    const turn = await handleUserMessage(initialState(), "what is GDEX");
    assert.ok(turn.reply.startsWith(KNOWLEDGE_BY_ID.gdex.answer));
    assert.ok(turn.actions?.some((a) => a.href === "https://gdex.ucar.edu/about-gdex/"));
    assert.equal(turn.understood.length, 0);
  });

  it("carries on with the question it was on", async () => {
    const turn = await handleUserMessage(initialState(), "what is GDEX");
    assert.match(turn.reply, /When you're ready, we carry on with the plan:/);
    assert.ok(turn.asking);
  });

  it("says so, and does not guess, when it has no approved answer", async () => {
    const turn = await handleUserMessage(initialState(), "what is a frobnicator");
    assert.ok(turn.reply.startsWith(NO_ANSWER));
    assert.equal(turn.state.answers.intent, null);
  });

  it("a model can point at an approved answer, never write one", async () => {
    assert.equal(validateExtraction({ ask: "gdex" }).ask, "gdex");
    assert.equal(validateExtraction({ ask: "made-up-topic" }).ask, undefined);
    const model: Extractor = async () => ({ ask: "fair" });
    const turn = await handleUserMessage(initialState(), "could you tell me about the meaning of those four letters in GDEX's description", model);
    // matched by the keyword list first (GDEX), which is also an approved answer
    assert.ok(turn.reply.length > 40);
    const guess: Extractor = async () => ({ ask: "fair", intent: "watch" });
    const t2 = await handleUserMessage(initialState(), "I like to keep an eye on my place", guess);
    assert.equal(t2.actions, undefined);
    assert.ok(!t2.reply.startsWith(KNOWLEDGE_BY_ID.fair.answer));
  });

  it("is told about the topics in its prompt", () => {
    const prompt = buildSystemPrompt(null);
    for (const id of KNOWLEDGE_IDS) assert.ok(prompt.includes(`${id} = ${KNOWLEDGE_BY_ID[id].title}`), id);
  });
});
