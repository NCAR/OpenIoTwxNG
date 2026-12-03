import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickSetCookie } from "./cookies.ts";

const TOKEN = "__Host-openiotwx.session_token";
const STEP = "__Host-openiotwx.two_factor";
const DATA = "__Host-openiotwx.session_data";

describe("which Set-Cookie of an auth response is kept", () => {
  it("keeps the session token when a session starts", () => {
    const cookies = [`${DATA}=abc; Path=/; Secure`, `${TOKEN}=tok.sig; Path=/; HttpOnly; Secure`, `${STEP}=; Max-Age=0; Path=/`];
    assert.equal(pickSetCookie(cookies, TOKEN, STEP), cookies[1]);
  });

  it("keeps the two-step cookie when the password was right but a code is still needed", () => {
    const cookies = [`${TOKEN}=; Max-Age=0; Path=/`, `${DATA}=; Max-Age=0; Path=/`, `${STEP}=id.sig; Max-Age=600; Path=/; HttpOnly; Secure`];
    assert.equal(pickSetCookie(cookies, TOKEN, STEP), cookies[2]);
  });

  it("keeps the session token's clearing on sign-out", () => {
    const cookies = [`${TOKEN}=; Max-Age=0; Path=/`, `${DATA}=; Max-Age=0; Path=/`];
    assert.equal(pickSetCookie(cookies, TOKEN, STEP), cookies[0]);
  });

  it("does not mistake a cookie with a similar name for the real one", () => {
    const cookies = [`${TOKEN}-other=x; Path=/`, `${STEP}=id.sig; Path=/`, `${TOKEN}=; Max-Age=0`];
    assert.equal(pickSetCookie(cookies, TOKEN, STEP), cookies[1]);
  });

  it("leaves a response with a single cookie alone", () => {
    assert.equal(pickSetCookie([`${TOKEN}=tok; Path=/`], TOKEN, STEP), null);
    assert.equal(pickSetCookie([], TOKEN, STEP), null);
  });

  it("returns null when there is no session cookie to prefer and nothing else useful", () => {
    assert.equal(pickSetCookie([`${DATA}=a; Path=/`, `other=b; Path=/`], TOKEN, STEP), null);
  });
});
