import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { tgv1ToMp4 } from "./video.js";

const BRIDGE_TOKEN = "integration-bridge-token-012345678901234567890";
const TELEGRAM_TOKEN = "integration-telegram-token";
const MINECRAFT_UUID = "minecraft-integration-uuid";
const CHAT_ID = "chat-integration";
const TELEGRAM_USER_ID = "telegram-user-integration";

type JsonResponse = { status: number; body: any };

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function listen(server: http.Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("mock server did not receive a TCP address");
  return address.port;
}

function replyJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readMockJson(req: http.IncomingMessage): Promise<any> {
  let body = "";
  for await (const chunk of req) body += chunk.toString();
  return body ? JSON.parse(body) : {};
}

async function request(baseUrl: string, route: string, init?: RequestInit): Promise<JsonResponse> {
  const response = await fetch(`${baseUrl}${route}`, init);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function withAuth(init: RequestInit = {}): RequestInit {
  return { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${BRIDGE_TOKEN}`, "content-type": "application/json" } };
}

function createTgv1Payload(): string {
  const frame = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqcXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDz6iiivAPqD//Z", "base64");
  const result = Buffer.alloc(23 + 12 + frame.length);
  let offset = 0;
  result.writeInt32BE(0x54475631, offset); offset += 4;
  result.writeUInt8(1, offset); offset += 1;
  result.writeUInt16BE(2, offset); offset += 2;
  result.writeUInt16BE(2, offset); offset += 2;
  result.writeInt32BE(1, offset); offset += 4;
  result.writeBigInt64BE(1_000n, offset); offset += 8;
  result.writeUInt16BE(1, offset); offset += 2;
  result.writeBigInt64BE(500n, offset); offset += 8;
  result.writeInt32BE(frame.length, offset); offset += 4;
  frame.copy(result, offset);
  return result.toString("base64");
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error("timed out waiting for Bridge state");
}

async function stopBridge(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill();
  await Promise.race([once(child, "exit"), sleep(3_000)]);
}

async function startBridge(cwd: string, dataFile: string, telegramBaseUrl: string): Promise<{ child: ChildProcess; baseUrl: string; logs: () => string }> {
  const port = await reservePort();
  const child = spawn(process.execPath, ["--experimental-strip-types", "src/main.ts"], {
    cwd,
    env: {
      ...process.env,
      PORT: String(port),
      BRIDGE_TOKEN,
      TELEGRAM_BOT_TOKEN: TELEGRAM_TOKEN,
      TELEGRAM_API_BASE_URL: telegramBaseUrl,
      TELEGRAM_FILE_BASE_URL: telegramBaseUrl,
      TELEGRAM_POLL_MS: "250",
      BRIDGE_DATA_FILE: dataFile,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout?.on("data", chunk => { logs += chunk.toString(); });
  child.stderr?.on("data", chunk => { logs += chunk.toString(); });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`Bridge exited during startup: ${logs}`);
    try { return (await request(baseUrl, "/health")).status === 200; } catch { return false; }
  });
  return { child, baseUrl, logs: () => logs };
}

async function reservePort(): Promise<number> {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test("Bridge HTTP endpoints, retries, deduplication, and state persistence", { timeout: 120_000 }, async () => {
  const telegramUpdates: any[] = [];
  let inboundVideoMp4: Buffer | null = null;
  let sendVoiceCalls = 0;
  let sendVideoCalls = 0;
  let sendMessageCalls = 0;
  let sendVideoFailuresRemaining = 1;
  let getUpdatesCalls = 0;
  const telegramOffsets: number[] = [];
  const telegramServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const prefix = `/bot${TELEGRAM_TOKEN}/`;
    if (req.method === "GET" && url.pathname === `/bot${TELEGRAM_TOKEN}/voice.ogg`) {
      res.writeHead(200, { "content-type": "audio/ogg" });
      res.end(Buffer.from("OggS-integration"));
      return;
    }
    if (req.method === "GET" && url.pathname === `/bot${TELEGRAM_TOKEN}/video.mp4`) {
      if (!inboundVideoMp4) return replyJson(res, 500, { ok: false, description: "video fixture not ready" });
      res.writeHead(200, { "content-type": "video/mp4" });
      res.end(inboundVideoMp4);
      return;
    }
    if (!url.pathname.startsWith(prefix)) {
      replyJson(res, 404, { ok: false, description: "not found" });
      return;
    }
    const method = url.pathname.slice(prefix.length);
    if (method === "getUpdates") {
      const body = await readMockJson(req);
      telegramOffsets.push(Number(body.offset ?? 0));
      getUpdatesCalls++;
      return replyJson(res, 200, { ok: true, result: telegramUpdates.splice(0) });
    }
    if (method === "getFile") {
      const body = await readMockJson(req);
      return replyJson(res, 200, { ok: true, result: { file_path: body.file_id === "video-file" ? "video.mp4" : "voice.ogg" } });
    }
    if (method === "sendVoice") {
      sendVoiceCalls++;
      if (sendVoiceCalls === 1) return replyJson(res, 500, { ok: false, description: "temporary Telegram outage" });
      return replyJson(res, 200, { ok: true, result: { message_id: 501 } });
    }
    if (method === "sendVideoNote") {
      sendVideoCalls++;
      if (sendVideoFailuresRemaining > 0) {
        sendVideoFailuresRemaining--;
        return replyJson(res, 500, { ok: false, description: "temporary Telegram video outage" });
      }
      return replyJson(res, 200, { ok: true, result: { message_id: 601 } });
    }
    if (method === "sendMessage") { sendMessageCalls++; return replyJson(res, 200, { ok: true, result: { message_id: 701 } }); }
    replyJson(res, 404, { ok: false, description: `unknown method ${method}` });
  });

  const telegramPort = await listen(telegramServer);
  const telegramBaseUrl = `http://127.0.0.1:${telegramPort}`;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tgvoice-integration-"));
  const dataFile = path.join(tempDir, "state.json");
  const cwd = path.resolve(import.meta.dirname, "..");
  let bridge = await startBridge(cwd, dataFile, telegramBaseUrl);

  try {
    const health = await request(bridge.baseUrl, "/health");
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { ok: true, telegram: true, ffmpeg: "ffmpeg" });

    const wrongToken = await request(bridge.baseUrl, "/v1/link/code", {
      method: "POST",
      headers: { authorization: "Bearer wrong-token", "content-type": "application/json" },
      body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID }),
    });
    assert.equal(wrongToken.status, 401);

    const unauthorized = await request(bridge.baseUrl, "/v1/link/code", { method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID }) });
    assert.equal(unauthorized.status, 401);

    const malformedJsonResponse = await fetch(`${bridge.baseUrl}/v1/link/code`, {
      method: "POST",
      headers: { authorization: `Bearer ${BRIDGE_TOKEN}`, "content-type": "application/json" },
      body: "{",
    });
    assert.equal(malformedJsonResponse.status, 400);
    assert.deepEqual(await malformedJsonResponse.json(), { error: "invalid json" });

    const assertUnauthorized = async (route: string, init: RequestInit = {}) => {
      const missing = await request(bridge.baseUrl, route, init);
      assert.equal(missing.status, 401, `missing auth for ${route}`);
      const wrong = await request(bridge.baseUrl, route, {
        ...init,
        headers: { ...(init.headers ?? {}), authorization: "Bearer wrong-token", "content-type": "application/json" },
      });
      assert.equal(wrong.status, 401, `wrong auth for ${route}`);
    };
    await assertUnauthorized(`/v1/link/status?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`);
    await assertUnauthorized("/v1/link/consume", { method: "POST", body: JSON.stringify({}) });
    await assertUnauthorized("/v1/link/unlink", { method: "POST", body: JSON.stringify({}) });
    await assertUnauthorized("/v1/messages", { method: "POST", body: JSON.stringify({}) });
    await assertUnauthorized("/v1/video-notes", { method: "POST", body: JSON.stringify({}) });
    await assertUnauthorized("/v1/chat", { method: "POST", body: JSON.stringify({}) });
    await assertUnauthorized(`/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`);
    await assertUnauthorized("/v1/inbox/ack", { method: "POST", body: JSON.stringify({}) });

    const created = await request(bridge.baseUrl, "/v1/link/code", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID }) }));
    assert.equal(created.status, 200);
    assert.match(created.body.code, /^\d{6}$/);
    assert.equal(typeof created.body.expiresAt, "number");
    await waitFor(async () => {
      try {
        const state = JSON.parse(await fs.readFile(dataFile, "utf8"));
        return state.links?.some((link: any) => link.code === created.body.code) === true;
      } catch {
        return false;
      }
    });

    const initialStatus = await request(bridge.baseUrl, `/v1/link/status?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(initialStatus.body, { linked: false, minecraftUuid: MINECRAFT_UUID });

    const invalidConsume = await request(bridge.baseUrl, "/v1/link/consume", withAuth({ method: "POST", body: JSON.stringify({ code: "000000", telegramUserId: TELEGRAM_USER_ID, chatId: CHAT_ID }) }));
    assert.deepEqual(invalidConsume.body, { error: "invalid_or_expired_code" });
    const incompleteConsume = await request(bridge.baseUrl, "/v1/link/consume", withAuth({ method: "POST", body: JSON.stringify({ code: created.body.code }) }));
    assert.deepEqual(incompleteConsume.body, { error: "telegramUserId and chatId required" });

    const consumed = await request(bridge.baseUrl, "/v1/link/consume", withAuth({ method: "POST", body: JSON.stringify({ code: created.body.code, telegramUserId: TELEGRAM_USER_ID, chatId: CHAT_ID }) }));
    assert.deepEqual(consumed.body, { minecraftUuid: MINECRAFT_UUID, linked: true });
    const linkedStatus = await request(bridge.baseUrl, `/v1/link/status?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.equal(linkedStatus.body.linked, true);

    const chatSent = await request(bridge.baseUrl, "/v1/chat", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, text: "bridge smoke" }) }));
    assert.deepEqual(chatSent.body, { accepted: true });
    assert.equal(sendMessageCalls, 1);
    const emptyChat = await request(bridge.baseUrl, "/v1/chat", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, text: "   " }) }));
    assert.deepEqual(emptyChat.body, { error: "text required" });
    const longChat = await request(bridge.baseUrl, "/v1/chat", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, text: "x".repeat(4097) }) }));
    assert.deepEqual(longChat.body, { error: "text_too_long" });

    const badVoice = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "bad-voice", minecraftUuid: MINECRAFT_UUID, audioBase64: "not-base64", durationMs: 1_000 }) }));
    assert.equal(badVoice.status, 400);
    assert.equal(badVoice.body.error, "invalid_audio_base64");

    const voiceBase64 = Buffer.from("OggS-integration").toString("base64");
    const firstSend = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "voice-retry", minecraftUuid: MINECRAFT_UUID, audioBase64: voiceBase64, durationMs: 1_000 }) }));
    assert.equal(firstSend.status, 400);
    assert.match(firstSend.body.error, /telegram_sendVoice_failed/);
    const retrySend = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "voice-retry", minecraftUuid: MINECRAFT_UUID, audioBase64: voiceBase64, durationMs: 1_000 }) }));
    assert.deepEqual(retrySend.body, { accepted: true, messageId: "voice-retry", telegramMessageId: 501 });
    const duplicateSend = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "voice-retry", minecraftUuid: MINECRAFT_UUID, audioBase64: voiceBase64, durationMs: 1_000 }) }));
    assert.deepEqual(duplicateSend.body, { accepted: true, messageId: "voice-retry", telegramMessageId: 501, duplicate: true });
    assert.equal(sendVoiceCalls, 2);

    const malformedVideo = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-invalid", minecraftUuid: MINECRAFT_UUID, videoBase64: Buffer.from("fake-video").toString("base64"), durationMs: 1_000, width: 512, height: 511, frameRate: 30 }) }));
    assert.deepEqual(malformedVideo.body, { error: "video_note_must_be_square" });
    const malformedTgv1 = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-invalid-container", minecraftUuid: MINECRAFT_UUID, videoBase64: Buffer.from("fake-video").toString("base64"), durationMs: 1_000, width: 512, height: 512, frameRate: 30 }) }));
    assert.equal(malformedTgv1.status, 400);
    assert.equal(malformedTgv1.body.error, "invalid_video_container_size");
    const videoBase64 = createTgv1Payload();
    const voiceVideoConflict = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "voice-retry", minecraftUuid: MINECRAFT_UUID, videoBase64, durationMs: 1_000, width: 2, height: 2, frameRate: 1 }) }));
    assert.equal(voiceVideoConflict.status, 409);
    assert.deepEqual(voiceVideoConflict.body, { error: "message_id_conflict" });
    const firstVideoSend = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-success", minecraftUuid: MINECRAFT_UUID, videoBase64, durationMs: 1_000, width: 2, height: 2, frameRate: 1 }) }));
    assert.equal(firstVideoSend.status, 400);
    assert.match(firstVideoSend.body.error, /telegram_sendVideoNote_failed/);
    const videoSend = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-success", minecraftUuid: MINECRAFT_UUID, videoBase64, durationMs: 1_000, width: 2, height: 2, frameRate: 1 }) }));
    assert.deepEqual(videoSend.body, { accepted: true, messageId: "video-success", telegramMessageId: 601 });
    const videoDuplicate = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-success", minecraftUuid: MINECRAFT_UUID, videoBase64, durationMs: 1_000, width: 2, height: 2, frameRate: 1 }) }));
    assert.deepEqual(videoDuplicate.body, { accepted: true, messageId: "video-success", telegramMessageId: 601, duplicate: true });
    assert.equal(sendVideoCalls, 2);
    const videoVoiceConflict = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-success", minecraftUuid: MINECRAFT_UUID, audioBase64: voiceBase64, durationMs: 1_000 }) }));
    assert.equal(videoVoiceConflict.status, 409);
    assert.deepEqual(videoVoiceConflict.body, { error: "message_id_conflict" });
    inboundVideoMp4 = await tgv1ToMp4(Buffer.from(videoBase64, "base64"));

    const telegramVoiceUpdate = { update_id: 9001, message: { message_id: 77, chat: { id: CHAT_ID }, from: { id: TELEGRAM_USER_ID }, voice: { file_id: "voice-file", duration: 1 } } };
    telegramUpdates.push(telegramVoiceUpdate);
    try {
      await waitFor(async () => ((await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth())).body.messages?.length ?? 0) === 1, 15_000);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : error}; bridge logs: ${bridge.logs()}`);
    }
    const callsAfterFirstUpdate = getUpdatesCalls;
    telegramUpdates.push(telegramVoiceUpdate);
    await waitFor(async () => {
      const current = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
      return getUpdatesCalls > callsAfterFirstUpdate && (current.body.messages?.length ?? 0) === 1;
    }, 15_000);
    const telegramVideoUpdate = { update_id: 9002, message: { message_id: 88, chat: { id: CHAT_ID }, from: { id: TELEGRAM_USER_ID }, video_note: { file_id: "video-file", duration: 1, length: 2 } } };
    telegramUpdates.push(telegramVideoUpdate);
    try {
      await waitFor(async () => ((await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth())).body.messages?.length ?? 0) === 2, 20_000);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : error}; bridge logs: ${bridge.logs()}`);
    }
    const callsAfterVideoUpdate = getUpdatesCalls;
    telegramUpdates.push(telegramVideoUpdate);
    await waitFor(async () => {
      const current = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
      return getUpdatesCalls > callsAfterVideoUpdate && (current.body.messages?.length ?? 0) === 2;
    }, 15_000);
    const inbox = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(inbox.body.messages.map((message: any) => message.messageId).sort(), [`tg-video-${CHAT_ID}-88`, `tg-voice-${CHAT_ID}-77`].sort());
    const inboundVideo = inbox.body.messages.find((message: any) => message.messageId === `tg-video-${CHAT_ID}-88`);
    assert.equal(inboundVideo.kind, "video_note");
    assert.equal(typeof inboundVideo.videoBase64, "string");
    assert.equal(inboundVideo.width, inboundVideo.height);
    assert.ok(inboundVideo.width >= 1);
    assert.ok(inboundVideo.frameRate >= 1);
    assert.ok(inboundVideo.durationMs >= 1);
    const unknownAck = await request(bridge.baseUrl, "/v1/inbox/ack", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, messageId: "unknown" }) }));
    assert.deepEqual(unknownAck.body, { acknowledged: false });

    await sleep(300);
    const persisted = JSON.parse(await fs.readFile(dataFile, "utf8"));
    assert.equal(persisted.bindings[0].minecraftUuid, MINECRAFT_UUID);
    assert.deepEqual(persisted.outboundMedia.map((media: any) => media.messageId).sort(), ["video-success", "voice-retry"].sort());
    assert.equal(persisted.outboundMedia.find((media: any) => media.messageId === "voice-retry").kind, "voice");
    assert.equal(persisted.outboundMedia.find((media: any) => media.messageId === "video-success").kind, "video_note");
    assert.deepEqual(persisted.inbox.map((message: any) => message.messageId).sort(), [`tg-video-${CHAT_ID}-88`, `tg-voice-${CHAT_ID}-77`].sort());
    assert.equal(persisted.telegramOffset, 9003);

    await stopBridge(bridge.child);
    bridge = await startBridge(cwd, dataFile, telegramBaseUrl);
    const restoredStatus = await request(bridge.baseUrl, `/v1/link/status?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.equal(restoredStatus.body.linked, true);
    const restoredInbox = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.equal(restoredInbox.body.messages.length, 2);
    await waitFor(async () => telegramOffsets.slice(telegramOffsets.length - 4).includes(9003), 5_000);
    const restoredDuplicate = await request(bridge.baseUrl, "/v1/messages", withAuth({ method: "POST", body: JSON.stringify({ messageId: "voice-retry", minecraftUuid: MINECRAFT_UUID, audioBase64: voiceBase64, durationMs: 1_000 }) }));
    assert.deepEqual(restoredDuplicate.body, { accepted: true, messageId: "voice-retry", telegramMessageId: 501, duplicate: true });
    assert.equal(sendVoiceCalls, 2);
    const restoredVideoDuplicate = await request(bridge.baseUrl, "/v1/video-notes", withAuth({ method: "POST", body: JSON.stringify({ messageId: "video-success", minecraftUuid: MINECRAFT_UUID, videoBase64, durationMs: 1_000, width: 2, height: 2, frameRate: 1 }) }));
    assert.deepEqual(restoredVideoDuplicate.body, { accepted: true, messageId: "video-success", telegramMessageId: 601, duplicate: true });
    assert.equal(sendVideoCalls, 2);

    const acknowledged = await request(bridge.baseUrl, "/v1/inbox/ack", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, messageId: `tg-voice-${CHAT_ID}-77` }) }));
    assert.deepEqual(acknowledged.body, { acknowledged: true });
    const acknowledgedVideo = await request(bridge.baseUrl, "/v1/inbox/ack", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID, messageId: `tg-video-${CHAT_ID}-88` }) }));
    assert.deepEqual(acknowledgedVideo.body, { acknowledged: true });
    const emptyInbox = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(emptyInbox.body, { messages: [] });
    await waitFor(async () => {
      try {
        const state = JSON.parse(await fs.readFile(dataFile, "utf8"));
        return Array.isArray(state.inbox) && state.inbox.length === 0;
      } catch {
        return false;
      }
    });
    await stopBridge(bridge.child);
    bridge = await startBridge(cwd, dataFile, telegramBaseUrl);
    const restoredEmptyInbox = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(restoredEmptyInbox.body, { messages: [] });

    telegramUpdates.push({ update_id: 9003, message: { message_id: 99, chat: { id: CHAT_ID }, from: { id: TELEGRAM_USER_ID }, voice: { file_id: "voice-file", duration: 1 } } });
    await waitFor(async () => ((await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth())).body.messages?.length ?? 0) === 1, 15_000);
    const unlinked = await request(bridge.baseUrl, "/v1/link/unlink", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID }) }));
    assert.deepEqual(unlinked.body, { minecraftUuid: MINECRAFT_UUID, unlinked: true });
    const unlinkedStatus = await request(bridge.baseUrl, `/v1/link/status?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(unlinkedStatus.body, { linked: false, minecraftUuid: MINECRAFT_UUID });
    const clearedInbox = await request(bridge.baseUrl, `/v1/inbox?minecraftUuid=${encodeURIComponent(MINECRAFT_UUID)}`, withAuth());
    assert.deepEqual(clearedInbox.body, { messages: [] });
    await waitFor(async () => {
      try {
        const state = JSON.parse(await fs.readFile(dataFile, "utf8"));
        return Array.isArray(state.bindings) && state.bindings.length === 0;
      } catch {
        return false;
      }
    });
    const unlinkAgain = await request(bridge.baseUrl, "/v1/link/unlink", withAuth({ method: "POST", body: JSON.stringify({ minecraftUuid: MINECRAFT_UUID }) }));
    assert.deepEqual(unlinkAgain.body, { minecraftUuid: MINECRAFT_UUID, unlinked: false });
  } finally {
    await stopBridge(bridge.child);
    await new Promise<void>((resolve, reject) => telegramServer.close(error => error ? reject(error) : resolve()));
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
