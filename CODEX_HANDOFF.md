# Codex Handoff — Plasmo Telegram Voice / Video Notes

## What this project is
Minecraft Fabric mod + external Telegram Bridge. The goal is Telegram-style voice messages and video notes inside Minecraft, with two-way synchronization between Minecraft and Telegram.

Repository: `nik200728/-`
Active branch: `video-webcam-capture`
Do NOT merge PRs unless explicitly requested.

## Main goals
1. Voice messages that feel like Telegram:
   - hold LMB to record
   - release to send
   - RMB cancels
   - recording indicator
   - playback with pause/resume/seek/stop
   - Plasmo Voice compatibility without breaking normal voice chat
2. Video notes:
   - hold `V` to record webcam video
   - release to send
   - automatic max duration 60s
   - webcam capture through OpenPnP Capture
   - 512x512 target, center-square crop/scale
   - JPEG frames packed into TGV1
   - `J` opens local video-note browser
   - Telegram bridge converts TGV1 <-> MP4 and sends/downloads Telegram video notes
3. Two-way synchronization:
   - Minecraft -> Telegram
   - Telegram -> Minecraft
   - bounded payloads and strict validation
   - idempotency / message metadata must remain consistent

## Important constraints
- Java/JDK 25
- Minecraft 26.1.2
- Fabric Loader 0.18.4
- Fabric API 0.155.2+26.1.2
- Plasmo Voice API 2.1.13
- OpenPnP Capture 0.0.28-0
- Node >=22 for bridge
- TypeScript 5.8.x
- ffmpeg/ffprobe required by bridge

## Current progress
Verified status after the current audit: GitHub Actions run 291 passed both the Minecraft and Bridge jobs on `018453d`. Its downloaded artifact contains the bundled OpenPnP Capture and JNA jars, and its active Fabric entrypoints are correct. Local Node 22.23.4 and ffmpeg 9.1 checks pass Bridge build plus all 17 tests, including the HTTP integration round-trip. Full Telegram account and physical-webcam round-trip remains untested, so the project is still below production-ready status.

## Major work already implemented
### Minecraft
- Voice recording/playback integration with Plasmo Voice.
- Video webcam capture service.
- Video recorder with bounded frame/video size and 60s limit.
- TGV1 container encoding/decoding with strict validation.
- Video note payload validation.
- Local video-note manager/browser UI.
- Decoded-frame cache with bounded size and collision-safe cache keys.
- GPU texture manager that reuses the same uploaded texture for the same decoded frame and releases textures correctly.
- Playback state manager with bounded access-order cache.
- Playback lifecycle fixes: switching notes stops previous playback; closing the screen stops active playback; evicted/removed/cleared playback states are stopped.

### Telegram bridge
`telegram-bridge/src/video.ts`
- strict base64 validation and canonical re-encoding check
- TGV1 validation
- MP4 <-> TGV1 conversion using ffmpeg/ffprobe
- limits: 8 MiB TGV1, 60s duration, 512x512, max 30 FPS, Telegram MP4 input/output bound 50 MiB
- bounded ffmpeg stderr and process timeout
- strict validation in sendTelegramVideoNote/downloadTelegramVideoNote
- strict canonical Base64 and Ogg validation for voice payloads
- deterministic Telegram inbox IDs and queue deduplication
- configurable Telegram API and file base URLs with production defaults, used by the local integration mock
- Windows `.cmd` and `.bat` support for configured ffmpeg and ffprobe paths

### CI
`.github/workflows/build.yml` builds Minecraft and bridge.
- Minecraft: Java 25 + Gradle 9.4
- Bridge: Node 22, explicitly installs ffmpeg/ffprobe, then npm install/build/test

## Playback lifecycle audit result
`VideoNotePlaybackManager.tick()` is registered from `TelegramVoiceClient` with `ClientTickEvents.END_CLIENT_TICK`. It receives wall-clock elapsed time from `System.nanoTime()`, so playback does not depend on render FPS. Disconnect and client-stop callbacks clear playback, inbox state, and webcam capture.

## Minecraft 26.1.2 GUI migration notes
This project targets Minecraft 26.1.2 where GUI rendering uses the extraction model.
Current `VideoNoteScreen` uses:
- `GuiGraphicsExtractor`
- `extractRenderState(...)`
- `MouseButtonEvent`
- `KeyEvent`
- `RenderPipelines.GUI_TEXTURED`
Do not blindly reintroduce old 1.21.x APIs such as `Screen.render`, old mouse/key signatures, or old `GuiGraphics` assumptions.

## Known previous build failures
An earlier real CI run had many Minecraft compile errors, including:
- duplicate `TelegramVoiceMod` class
- missing OpenPnP packages on compile classpath
- old GUI APIs (`GuiGraphics`, old `Screen.render`, old mouse/key signatures)
- old `NativeImage` pixel methods
- old `DynamicTexture` constructor
- old `Player.displayClientMessage`
- `InboundVideoMessage` UUID/String mismatch
Subsequent compatibility commits addressed these issues. GitHub Actions run 291 confirms a successful Minecraft build and successful Bridge build/tests on the current branch.

## Latest relevant commits
- `75eb4a0` — `fix: stop evicted video playback states`
- `d579bff920e806c01aa3efd44e9c137931a15a96` — `fix: stop video playback when leaving or switching notes`
- `0679fff` — `perf: reuse decoded video frames for GPU upload`
- `cc8aaab` — `perf: upload decoded video frame directly`
- `b17b706` — `fix: make video frame cache collision-safe`
- `25fc4edaa1af215d500c03b4f7d49f596d917302` — `ci: install ffmpeg explicitly for video bridge`
- `bf10e24` — `test: cover bridge HTTP round trips`
- `018453d` — `docs: record artifact and integration audit`
- `f357796` — `fix: share video key mapping category`
- `110295c` — `fix: rebuild mappings after Plasmo key rebind`
- `dd372cd` — `test: cover bridge auth and repeated updates`

## Files worth inspecting first
Minecraft:
- `src/main/java/dev/nikita/tgvoice/client/TelegramVoiceClient.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteScreen.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNotePlayback.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNotePlaybackManager.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteRenderState.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteFrameCache.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteTextureManager.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteCaptureController.java`
- `src/main/java/dev/nikita/tgvoice/client/VideoNoteRecorder.java`
- `src/main/java/dev/nikita/tgvoice/client/WebcamCaptureService.java`
- `src/main/java/dev/nikita/tgvoice/network/VideoNotePayload.java`
- `src/main/java/dev/nikita/tgvoice/network/VideoNoteContainer.java`
- `src/main/java/dev/nikita/tgvoice/network/VideoNoteManager.java`
- `build.gradle`
- `gradle.properties`
- `fabric.mod.json`

Bridge:
- `telegram-bridge/src/video.ts`
- `telegram-bridge/src/video.test.ts`
- `telegram-bridge/src/main.ts`
- `telegram-bridge/package.json`
- `.github/workflows/build.yml`

## Technical behavior already implemented
### TGV1
TGV1 contains magic/version, width/height, FPS, duration, frame count, then timestamped JPEG frames. Validation is intentionally strict:
- increasing timestamps
- timestamps inside duration
- max 1800 frames
- max 512 KiB per frame
- max 8 MiB container
- dimensions <= 512
- FPS <= 30
- duration <= 60s
- no trailing bytes

### Video frame pipeline
Webcam -> OpenPnP frame -> center square crop/scale -> JPEG -> recorder -> TGV1 -> payload -> bridge -> MP4/Telegram.
Playback: TGV1 -> decoded JPEG frame cache -> one reusable GPU texture -> UI.

### Resource ownership
- Frame cache owns decoded `NativeImage` instances and closes evicted/cleared frames.
- Texture manager owns GPU texture and releases it when replaced/closed.
- Playback manager owns playback states and must stop states when evicted/removed/cleared.
- Screen stops active playback and clears resources in `removed()`, when the inbox becomes empty, and after preparation failures.

## What NOT to claim
- Do not claim CI passed unless a current GitHub Actions run actually reports success.
- Do not claim real webcam capture works unless tested on a machine with a webcam.
- Do not claim full Minecraft -> Telegram -> Minecraft round trip works unless actually tested end-to-end.
- Do not claim Telegram conversion is production-ready solely because TypeScript tests pass.

## Stage 3 local Minecraft check
The local client check was performed on Windows with Temurin JDK 25, Minecraft 26.1.2, Fabric Loader 0.18.4, Fabric API 0.155.2+26.1.2, Plasmo Voice 2.1.13, and the current `tgvoice` artifact. The client was launched in an isolated game directory with only the three required mods.

Confirmed observations
- GitHub Actions runs 293, 294, 295, and 296 passed for both Minecraft and Bridge. Run 296 produced the artifact used for the final launch.
- The first launch reached Fabric mod initialization and exposed duplicate registration of `tgvoice:video_notes`. Commit `f357796` makes both video key mappings share one category object.
- The isolated client then reached the main menu and a local singleplayer world without a crash.
- The options file contains the expected mappings for left-click voice recording, right-click cancellation, J video capture, and J video-note UI access.
- Plasmo Voice originally claimed V for its settings menu. Commits `f4d0af1`, `9959b00`, and `110295c` move that menu to F9 only when it conflicts with the video key and rebuild the key mapping table. In the final run V no longer opened Plasmo Voice settings, while F9 opened them.
- Plasmo Voice initialized the microphone capture pipeline and logged closure of its input and output devices when the client stopped.
- OpenPnP reported `devices=0`. Windows reported no Camera-class or camera-named PnP device.
- The Minecraft process exited cleanly and no Java process remained after the final run.

Still unverified in this environment
- True hold-and-release behavior for left-click voice recording and V video capture. The desktop automation interface can send a key or click but cannot maintain a native key-down or mouse-down state for this test.
- Real webcam frame capture, JPEG recording, and TGV1 output because the machine has no physical webcam.
- Opening the video-note screen with a non-empty inbox. The J mapping is present, but no network video payload was available to populate `VideoNoteManager`.
- Video pause, resume, seeking, switching, and GPU texture cleanup. Those paths require a playable video note.
- Minecraft to Telegram and Telegram to Minecraft round trips. They require a running Bridge, Telegram credentials, a connected Minecraft server, and an available webcam for video scenarios.

## Latest Bridge integration check
On Windows, Node.js 22.23.4 and ffmpeg 9.1 were installed in a temporary test environment. The Bridge test suite passed 17 of 17 tests and `npm run build` passed. The integration test covers invalid Bearer tokens, malformed JSON, repeated Telegram updates across separate polling cycles, persisted `telegramOffset`, and inbound video-note conversion through ffmpeg. GitHub Actions run 301 passed for both Bridge and Minecraft on commit `89c0ce9`.

## Stage 4 round-trip audit
The Bridge transport round-trip was executed with the local mock Telegram API. It covered Minecraft-shaped voice and video submissions, Telegram delivery responses, inbound voice and video updates, real MP4 to TGV1 conversion for the inbound video fixture, inbox retrieval, acknowledgement, retries, deduplication, and state restoration. The current suite passed 17 of 17 tests and the TypeScript build passed.

The real Minecraft to Telegram and Telegram to Minecraft round-trip was not executed because this environment has no `BRIDGE_TOKEN`, no `TELEGRAM_BOT_TOKEN`, no configured or reachable Minecraft server, and no physical webcam. No credentials were written to the repository. These checks remain open and require a user-provided Bridge and Telegram deployment plus a connected Minecraft server. Voice hold gestures also need a native key-down test, which the current desktop automation interface cannot provide.

## Stage 5 Bridge integration coverage
The Bridge integration test now checks missing and invalid Bearer tokens on the protected HTTP endpoints, persisted and invalid link codes, link consumption validation, chat delivery and text limits, link unlinking, inbox cleanup after unlink, voice and video retries after a Telegram failure, sequential deduplication, cross-kind `messageId` conflicts, repeated inbound video updates, persistence of both outbound media records, restoration of voice and video deduplication after restart, and persistence of an empty inbox after acknowledgement. Local Node.js 22.23.4 and ffmpeg 9.1 checks passed 17 of 17 tests and `npm run build`. GitHub Actions run 314 passed for both Bridge and Minecraft on commit `63a7532`. Its artifact digest was `sha256:eac23f7a857a912d0b1dd50f2e3b2376e9a7820f4aa72de325f0c4469cbf09c8`.

## Latest Minecraft artifact check
GitHub Actions run 304 completed successfully on commit `dd20cbe`. Its `plasmo-telegram-voice` artifact was downloaded and inspected. The main JAR contains `META-INF/jars/jna-5.13.0.jar`, `META-INF/jars/openpnp-capture-java-0.0.28-0.jar`, and a `fabric.mod.json` whose active entrypoints are `nik200728.tgvoice.TelegramVoiceMod` and `dev.nikita.tgvoice.client.TelegramVoiceClient`. The bundled `jars` list references both libraries. An additional `nik200728.tgvoice.client.TelegramVoiceClient.class` is present as an inactive legacy class, with no corresponding active Fabric entrypoint declaration.

## Direct Fabric client launch recheck
The artifact from run 304 was launched directly with Temurin JDK 25 in the isolated directory `C:\Users\Whiskas338\AppData\Local\Temp\mc-fabric-stage4-minimal`. Only Fabric API 0.155.2+26.1.2, Plasmo Voice 2.1.13, and the current `tgvoice` artifact were present in that directory.

Confirmed observations
- Fabric Loader 0.18.4 loaded Minecraft 26.1.2 without an initialization crash.
- The mod list exposed JNA 5.13.0 and OpenPnP Capture 0.0.28-0 from the nested artifact dependencies.
- `Telegram Voice Messages initialized` was logged.
- Plasmo Voice connected its client API and loaded `pv-addon-tgvoice`.
- OpenAL initialized and the render thread created the Minecraft texture atlases.
- The `J` key was sent once while no inbox video payload was available. No video screen opening was confirmed from that action.
- The regular Minecraft Launcher UI separately failed with error `0x800700c1`. The direct Fabric launch was the usable local launch path for this check.

Limitations
- The Java process was stopped after log capture with `Stop-Process`, so graceful shutdown and runtime resource release were not verified by this run.
- Native left-click and key-hold recording gestures were not verified. The desktop automation interface cannot keep a native mouse or key-down state for this test.
- The machine has no physical webcam, so webcam frames, JPEG recording, and TGV1 output from a real camera remain unverified.
- Video playback pause, resume, seeking, switching, and GPU texture cleanup require a playable inbox video.
- Minecraft to Telegram and Telegram to Minecraft round trips require a configured Bridge, Telegram credentials, a reachable Minecraft server, and a webcam for video scenarios.
- The isolated run produced expected missing-sound warnings and a JNA native-access warning. Neither caused the client initialization to fail.

GitHub Actions run 305 completed successfully for commit `026a954`, including the documentation update for the artifact check. Run 306 also completed successfully for commit `efcbb8c`.

## Latest local Bridge recheck
The Bridge was rechecked with temporary Node.js 22.23.4, ffmpeg 9.1, and ffprobe 9.1 installations outside the repository. After installing the declared npm dependencies, `npm test` passed all 17 tests and `npm run build` passed. The test run covers the HTTP integration scenario, persisted link codes, invalid and incomplete link consumption, link and inbox cleanup during unlink, chat validation and delivery, malformed payload handling, retries, persistence, deduplication, and TGV1 to MP4 conversion. The temporary `node_modules` and lock file were removed after the check, leaving the working tree clean.

## Remaining scenario audit
The no-camera fallback was checked dynamically with a temporary Java harness using the run 304 artifact and its bundled OpenPnP and JNA libraries. OpenPnP reported no available device, `WebcamCaptureService.open()` raised `IllegalStateException: No webcam detected`, and `VideoNoteRecorder.start()` stayed stopped after the failure. Closing the recorder completed without a worker or camera stream remaining. Windows PnP enumeration also found no present Camera-class device.

The Bridge was started with a valid 32-character token and without `TELEGRAM_BOT_TOKEN`. Its `/health` response reported `ok: true` and `telegram: false`, the Telegram polling-disabled message appeared in the log, an unauthorised `/v1/link/code` request returned `401`, and an authorised request returned a six-digit link code with an expiry. This verifies the offline control-plane path without claiming Telegram delivery.

Still impossible in this environment
- Physical webcam capture, JPEG frame production, TGV1 recording from a real camera, and the native V hold gesture require a connected webcam and interactive Minecraft input.
- Telegram polling, Telegram voice and video delivery, Telegram update deduplication against the real service, and the four real Minecraft to Telegram round trips require a user-provided `TELEGRAM_BOT_TOKEN` and reachable Telegram deployment.
- Minecraft voice and video transport, inbox playback, pause, resume, seeking, switching, and resource release require a connected Minecraft server with a running client. The current direct client launch only reached mod initialisation.
- Graceful client shutdown remains unverified because the isolated Minecraft process was stopped after log capture.

GitHub Actions run 307 completed successfully for commit `e9784de` with both the Bridge and Minecraft jobs passing. Readiness remains at 55% because these external scenarios have not been executed.

## External environment runbook

### Required environment
- Windows host with a physical UVC webcam. The camera must appear in Device Manager and must not be held by another application.
- Minecraft 26.1.2 with Fabric Loader 0.18.4, Fabric API 0.155.2+26.1.2, Java 25, Plasmo Voice 2.1.13, and the same `tgvoice` artifact on the Fabric server and the client.
- Node.js 22 or newer, ffmpeg, and ffprobe available in `PATH`.
- A Telegram bot token created for the test and a Telegram account that can open a private chat with that bot.
- A reachable Minecraft server. The server process must inherit the Bridge URL and token environment variables.
- No second Bridge process polling with the same Telegram bot token. Telegram polling conflicts can otherwise produce HTTP 409 responses.

### Prepare Bridge and secrets
Run these commands from `telegram-bridge` in a private PowerShell session. Keep the token values out of the console transcript and never commit them.

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 48
$rng.GetBytes($bytes)
$rng.Dispose()
$env:BRIDGE_TOKEN = [Convert]::ToBase64String($bytes)
$env:TELEGRAM_BOT_TOKEN = '<token-from-BotFather>'
$env:PORT = '8080'
$env:BRIDGE_DATA_FILE = Join-Path $PWD 'data\state.json'

node --version
ffmpeg -version
ffprobe -version
npm install
npm run build
npm test
npm start
```

Expected local checks

```powershell
Invoke-RestMethod http://127.0.0.1:8080/health

$body = '{"minecraftUuid":"00000000-0000-0000-0000-000000000001"}'
curl.exe -i -X POST http://127.0.0.1:8080/v1/link/code `
  -H 'content-type: application/json' --data $body
curl.exe -i -X POST http://127.0.0.1:8080/v1/link/code `
  -H "Authorization: Bearer $env:BRIDGE_TOKEN" `
  -H 'content-type: application/json' --data $body
```

The response must contain `ok: true`, `telegram: true`, and an ffmpeg command name. A request to `/v1/link/code` without `Authorization` must return `401`. Send the same JSON body with `Authorization: Bearer $env:BRIDGE_TOKEN` and confirm a six-digit code and an `expiresAt` value.

Before starting Minecraft, record the Bridge process ID and the absolute `state.json` path. After the first link operation, inspect the JSON and confirm that the `bindings` array contains the expected Minecraft UUID. Do not record the bot token or Bridge token in the evidence.

### Prepare and start Minecraft
Set the variables in the same environment that launches the Fabric server.

```powershell
$env:TGVOICE_BRIDGE_URL = 'http://127.0.0.1:8080'
$env:TGVOICE_BRIDGE_TOKEN = $env:BRIDGE_TOKEN
```

Start the installed Fabric server with its existing server launcher and `nogui`. Use the real path to that installation. Confirm a log entry for `Telegram Voice Messages initialized`. Start a client with the same Minecraft version, Fabric Loader, Fabric API, Plasmo Voice, and `tgvoice` artifact. Remove unrelated mods from the test profile so a 1.21.x mod cannot invalidate a 26.1.2 result.

Connect the client to the server and run the following control-plane sequence

1. Run `/tgstatus` and record the expected disconnected state.
2. Run `/tglink` and copy the six-digit code shown by the server.
3. In the private Telegram bot chat send `/link CODE`.
4. Run `/tgstatus` again and record the connected state and Telegram user ID.
5. Optionally run `/tgchat bridge smoke` and confirm the text arrives in Telegram.

If the Telegram command cannot be used, a controlled fallback is `POST /v1/link/consume` with the code, Telegram user ID, and chat ID. Record that this fallback bypassed the Telegram polling path.

### Camera smoke check
Before the media round trips, run `Get-PnpDevice -Class Camera -PresentOnly` and record the camera model. Close the Windows Camera application and any conferencing software.

In a loaded Minecraft world with no GUI open

1. Hold `V` for two to three seconds and release it.
2. Record the overlay message and the time of the request.
3. Confirm that Telegram receives one video note.
4. Inspect `state.json` and record the new `outboundMedia` item with `kind` equal to `video` and its `messageId`.
5. Confirm the payload stayed within 60 seconds, 512 by 512 dimensions, 15 FPS capture, and the 8 MiB TGV1 limit.

Repeat with voice input

1. Hold the left mouse button for two seconds and release it.
2. Confirm one Telegram voice message and one `outboundMedia` item with `kind` equal to `voice`.
3. Start another voice recording, press the right mouse button while it is held, and confirm that no Telegram message or new outbound state entry appears.

### Four required round trips

| Scenario | Action | Required evidence |
| --- | --- | --- |
| Minecraft to Telegram voice | Hold left mouse button, then release | One Telegram voice message, one persisted voice delivery, and the message ID |
| Telegram to Minecraft voice | Send a one to two second OGG voice message in the linked bot chat | `/v1/inbox` is briefly non-empty, the Minecraft voice inbox opens with `G`, playback works, and `/v1/inbox/ack` leaves an empty queue |
| Minecraft to Telegram video | Hold `V`, then release | One Telegram video note, one persisted video delivery, and a valid TGV1 payload within limits |
| Telegram to Minecraft video | Send a Telegram video note in the linked bot chat | `/v1/inbox` contains one `video_note`, the client receives it, `J` opens the non-empty video list, playback starts, and the message is acknowledged after delivery |

For the inbound voice row, open the `G` interface and exercise play, pause, resume, stop, and seek. For the inbound video row, open the `J` interface and exercise play, pause, resume, seeking on the timeline, switching between two messages, and closing with `Esc`. Repeat the open and close cycle several times and check the client log for exceptions or resource allocation failures.

### Failure and restart matrix
- Stop the Bridge, attempt one voice send, restart the Bridge, resend once, and verify one Telegram message with no silently created duplicate.
- Replay the same HTTP media request with the same `messageId` and confirm the Bridge returns its duplicate response and does not create another Telegram message.
- Stop the Bridge during Telegram polling, restart it with the same `BRIDGE_DATA_FILE`, and verify that `telegramOffset`, `bindings`, and deduplication records survive.
- Repeat the same Telegram update through a controlled mock or recorded test fixture. A real Telegram poll normally advances the update offset and cannot be replayed manually.
- Submit malformed Base64, an oversized media body, and a damaged TGV1 container through the protected endpoints. Confirm a 4xx response and no new `state.json` delivery record.
- Disconnect the Minecraft client, stop the Bridge gracefully, and confirm that both processes exit without a lingering Java, ffmpeg, or ffprobe process.

### Evidence and completion rule
Save a redacted report with the commit SHA, artifact name, OS, camera model, Bridge port, Minecraft server address, scenario timestamps, Telegram message IDs, relevant server and Bridge log lines, and the final `state.json` shape. Remove tokens, chat IDs, personal Telegram IDs, and raw media from the report.

Mark a scenario `PASS` only when its required evidence exists. Mark a scenario `BLOCKED` when the camera, Telegram credentials, or reachable Minecraft server is absent. Do not increase the readiness percentage for a blocked scenario. The four real round trips and interactive resource checks remain open until all four rows are `PASS`.

## External runbook execution preflight
The runbook was executed against the current Windows environment.

| Check | Result | Evidence |
| --- | --- | --- |
| Node.js and npm | `PASS` | Node.js 22.23.4 and npm 10.9.9 were available |
| Bridge dependencies and tests | `PASS` | Temporary ffmpeg and ffprobe were added to `PATH`, `npm run build` passed, and `npm test` passed 17 of 17 tests |
| Physical webcam | `BLOCKED` | `Get-PnpDevice -Class Camera -PresentOnly` returned no device |
| System ffmpeg and ffprobe | `BLOCKED` | Neither command exists in the normal PATH. Temporary binaries work when explicitly added for a test |
| Telegram credentials | `BLOCKED` | `BRIDGE_TOKEN` and `TELEGRAM_BOT_TOKEN` are absent from the environment |
| Bridge service | `BLOCKED` for the external run | TCP port 8080 is closed. The earlier offline smoke check passed with a generated token and no Telegram polling |
| Minecraft server | `BLOCKED` | TCP port 25565 is closed and no Minecraft Java server process is running |

The temporary npm dependencies and lock file were removed after the check. No secrets were created, no Telegram request was sent, and no Minecraft server was started. Readiness remains at 55% until the blocked rows can be rerun with the external environment.

## Reusable external preflight script
`scripts/external-preflight.ps1` now automates the environment checks without printing token values. It checks Node.js 22 or newer, npm, ffmpeg, ffprobe, Java, Camera-class PnP devices, the Bridge and Minecraft environment variables, and listening ports. The `-RequireCamera`, `-RequireTelegram`, `-RequireBridge`, and `-RequireMinecraftServer` switches turn the corresponding missing component into a blocking result.

The current invocation used all four required switches and returned exit code `1`. It reported Node.js 22.23.4, npm 10.9.9, and Java as available. It reported missing system ffmpeg and ffprobe, no Camera-class PnP device, absent credentials, no Bridge listener on port 8080, and no Minecraft listener on port 25565. No token values were printed.

## Six external verification groups
The six groups were checked against the current Windows session. All six are `BLOCKED` by the missing external environment.

| Group | Current result | Observed blocker |
| --- | --- | --- |
| Webcam capture | `BLOCKED` | No present Camera-class PnP device |
| Minecraft to Telegram voice | `BLOCKED` | No Bridge listener, Bridge token, Telegram token, or Minecraft server |
| Telegram to Minecraft voice and playback | `BLOCKED` | No Telegram token, Bridge listener, or Minecraft server |
| Minecraft to Telegram video | `BLOCKED` | No webcam, Bridge listener, Telegram token, or Minecraft server |
| Telegram to Minecraft video and GUI playback | `BLOCKED` | No Telegram token, Bridge listener, or Minecraft server |
| Failure, restart, network loss, and resource release matrix | `BLOCKED` | No running Bridge, Minecraft server, client session, or external media device |

The preflight itself passed Node.js 22.23.4, npm 10.9.9, and Java availability. System ffmpeg and ffprobe were absent from `PATH`, although temporary binaries remain usable for local automated tests. No manual PASS is claimed for any external group.

## Minecraft chat design status
`VoiceMessageScreen` already uses a compact Telegram-style media inbox with dark cards, sender and duration labels, waveform playback, seek, pause, stop, and a Done button. `VideoNoteScreen` uses a Telegram-like video-note browser with a circular frame, progress ring, seek bar, and previous/next controls. These are media interfaces and their manual rendering remains unverified.

There is no separate Telegram-style text chat screen in the current code. `/tgchat <message>` is a server command that sends text through `/v1/chat`, while the normal Minecraft chat remains unchanged. A Telegram-style text thread would require a new screen, message model, inbox integration, widgets, and assets. No such redesign was made in this pass because it would be a separate UI feature and would not unblock the six external verification groups.

## Global verification pass
The complete local verification pass was run from commit `7ef3f0b`.

- Repository state was clean before and after the checks.
- GitHub Actions run 311 passed both the Minecraft and Bridge jobs. The workflow published artifact `18068453005` with SHA-256 digest `3f66fbb41c3d994d3e165a2fabf474972053523e411f6e9703e8af7e2bc07d79`.
- Local `gradle build --stacktrace` passed with Java 25 and Gradle 9.4.0. The build completed compileJava, processResources, processIncludeJars, sourcesJar, jar, assemble, and build. Gradle emitted existing Kotlin annotation and deprecated-feature warnings.
- Local Bridge `npm run build` passed and `npm test` passed 17 of 17 tests with temporary ffmpeg and ffprobe binaries added to `PATH`.
- The external preflight returned exit code `1` with eight blocked checks. No camera, Telegram credentials, Bridge listener, or Minecraft server listener was visible in the current Windows session.
- Real camera capture, Telegram delivery, Minecraft connection, and the four external round trips remain `BLOCKED`. No manual success is claimed for those scenarios.

## Next recommended order
1. Test webcam capture locally on a machine with a physical camera.
2. Test the complete Minecraft -> bridge -> Telegram -> bridge -> Minecraft voice and video round trips with a configured deployment.
3. Validate native key holds, GUI playback controls, and resource release in a running Minecraft client.
4. Only then raise completion percentage substantially.

## Working style for Codex
Be implementation-first. Inspect the current repository before changing anything. Prefer small, reviewable commits. Preserve working voice-message functionality and Plasmo Voice compatibility. Avoid speculative API migrations. After each meaningful change, report:
- what was changed
- commit SHA
- what was actually verified
- what remains
- completion percentage
