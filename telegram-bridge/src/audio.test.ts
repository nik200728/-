import assert from "node:assert/strict";
import test from "node:test";
import { acceptOggOpus, decodeBase64Audio } from "./audio.js";

test("accepts canonical base64 Ogg payloads", () => {
  const ogg = Buffer.from("OggS-test");
  const encoded = ogg.toString("base64");
  assert.deepEqual(decodeBase64Audio(encoded), ogg);
  assert.deepEqual(acceptOggOpus(ogg), ogg);
});

test("rejects malformed or non-canonical audio base64", () => {
  for (const value of ["not-base64", "T2dnUw=", "T2dnUw==junk", "AA==AA=="]) {
    assert.throws(() => decodeBase64Audio(value), /invalid_audio_base64/);
  }
});

test("rejects non-Ogg voice payloads", () => {
  const encoded = Buffer.from("not an ogg stream").toString("base64");
  assert.throws(() => acceptOggOpus(decodeBase64Audio(encoded)), /expected OGG container/);
});
