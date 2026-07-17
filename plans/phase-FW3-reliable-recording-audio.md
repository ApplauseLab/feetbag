# Phase FW3 - Reliable Recording Audio

Make exported Feetbag recordings reliably contain reviewer narration and any display audio supplied by the browser. This phase replaces the current multi-track recorder input with one deterministic mixed audio track, makes recording startup and teardown transactional, and exposes enough status and metadata for reviewers to understand what was captured.

FW3 builds on FW1's multiple-recording ZIP contract and FW2's live-loader and pinned-runtime distribution model. It does not change the stable `mountFeedbackWidget(config)` host seam or the local-only privacy model. Depends on Phase FW2, where immutable hosted runtime releases and the pinned runtime escape hatch landed.

## Decisions

| # | Decision | Choice |
| --- | --- | --- |
| 1 | Audio sources | Record microphone narration and browser-provided display audio, mixing both when both are available. |
| 2 | Microphone default | Request microphone permission when recording starts and enable the microphone by default. The recording toolbar keeps an immediate mute control. |
| 3 | Display audio availability | Request display audio but treat its absence as a supported result because the selected share surface and browser control availability. |
| 4 | Mixing architecture | Use Web Audio to combine all available sources into one `MediaStreamAudioDestinationNode` track before constructing `MediaRecorder`. |
| 5 | Microphone mute | Mute through the microphone gain node while keeping the acquired source track alive until session cleanup. |
| 6 | Capture ownership | Give each recording session its own display and microphone streams. Screenshot capture may retain its separate reuse behavior, but recordings do not inherit a previous screenshot share. |
| 7 | Browser share stop | Ending screen sharing through browser chrome finalizes the recording exactly once through the same idempotent stop path as the toolbar. |
| 8 | Encoding | Select the first supported recorder MIME type, preferring WebM with Opus, then use a browser-supported fallback. |
| 9 | Artifact identity | Derive blob content type, filename extension, ZIP path, and JSON filename from the MIME type reported by the recorder or its chunks after stop. Reject unknown container identity. |
| 10 | Startup behavior | Treat startup as one transaction. Any failure releases partially acquired streams and generated resources and reports an actionable error without losing existing feedback. |
| 11 | Empty output | Do not add or export a recording when the recorder produces no non-empty data. Report the failed recording and preserve prior recordings. |
| 12 | Recording UI | Show concise permission copy before capture begins, an elapsed timer while recording, and separate microphone and display-audio status. |
| 13 | Export metadata | Keep `schemaVersion: 1` and add optional per-recording audio-source metadata because the change is additive. |
| 14 | Cleanup invariant | One idempotent session cleanup closes the audio context and stops microphone, dedicated display, and mixed-output tracks on every exit path. |
| 15 | Support target | Guarantee the mixed-audio path in current Chromium first. Other browsers degrade explicitly to the sources and encoding they support, including video-only output. |

Decisions 2, 4, 6, and 8 have non-trivial implications expanded in sections 0.1 through 0.4.

## 0.1 Why The Microphone Starts On

Feetbag recordings are feedback artifacts, and reviewer narration is the most useful audio source in that context. Requiring a second opt-in control before every recording makes silent recordings more likely and works against the explicit requirement that recordings contain audio. The user's click on `Add recording` initiates the browser permission flow, and pre-recording copy explains that microphone access will be requested.

The privacy cost is an additional permission request and a live microphone by default after permission is granted. Feetbag accepts that cost in exchange for predictable narration, while retaining the browser permission boundary and a visible one-click mute control. Denial is not an error for the whole recording: Feetbag continues with display audio when available, or video-only otherwise.

## 0.2 Why One Mixed Audio Track

The current working tree places display and microphone tracks beside one another in the stream passed to `MediaRecorder`. That proves the recorder receives audio tracks, but it does not ensure both sources are encoded. Browser recorder behavior with multiple input audio tracks is not a dependable mixing contract.

Web Audio provides the required seam: each available source enters a source node, microphone mute is represented by gain, and one destination node supplies one recorder audio track. The cost is explicit audio-graph lifecycle management and a Chromium-first support statement. The fallback remains honest: if Web Audio cannot create the mix, record one available source or video-only rather than claiming both were captured.

## 0.3 Why Recordings Own Their Capture Streams

The current shared screen stream reduces repeated browser prompts for screenshots and recordings, but a stream selected for a screenshot may not include audio and may point at the wrong surface for a later recording. Reusing it makes recording audio depend on an earlier, unrelated action.

Each recording therefore owns its display stream, microphone stream, mixed stream, and audio context. This creates a clear lifetime boundary and makes stop, external share termination, startup failure, and unmount converge on the same cleanup operation. Screenshot stream reuse can be reconsidered separately without weakening the recording contract.

## 0.4 Why Negotiate The Recorder Format

Hardcoding `video/webm` couples recorder construction, blob labels, filenames, and ZIP paths to a format that is not universally available. Audio reliability includes choosing a format that actually supports the browser's recorder and preserving its identity through export.

Feetbag prefers a WebM variant with Opus because that is the primary Chromium path, then tests less-specific WebM and browser-supported alternatives. The chosen MIME type becomes session data rather than a constant. This phase does not promise transcoding: if the browser cannot record a usable video format, Feetbag reports that recording is unsupported.

## Architecture

```text
Reviewer clicks Add recording
          |
          v
Permission copy and startup transaction
          |
          +-------------------------+
          |                         |
          v                         v
Dedicated display stream     Microphone stream
 video + optional audio       audio or denied
          |                         |
          |      AudioContext       |
          +----> source + gain <----+
                    |
                    v
          one mixed audio track
                    |
Display video track + mixed audio track
                    |
                    v
        MIME-negotiated MediaRecorder
                    |
                    v
 RecordingState -> preview -> feedback.json + ZIP
```

`RecordingSession` owns every resource created after the reviewer starts recording. Startup builds the session locally and publishes it to widget state only after `MediaRecorder.start()` succeeds. Stop is idempotent: toolbar stop, browser share stop, recorder error, and unmount can all request finalization without duplicating recordings or cleanup.

The audio graph has one branch per available source. Display audio connects directly to the destination. Microphone audio passes through a gain node so the toolbar can set gain to `0` or `1` without stopping the source or prompting again. Source presence and user mute state remain distinct.

## Export Contract

No database or backend schema changes are introduced. `FeedbackReportPayload.recordings[]` gains additive optional fields describing the result:

- `audioSources`: the sources present in the recorded output, using `microphone` and `display` values.
- `microphoneCaptured`: whether a microphone source was connected to the recorder output.
- `displayAudioCaptured`: whether display capture supplied audio to the recorder output.
- `mimeType`: the authoritative recorder or chunk MIME type when more specific than `contentType` is useful.

The existing singular `recording` compatibility field continues to reference the first recording. Existing required fields keep their meanings. `schemaVersion` remains `1` because consumers that ignore the new optional fields can continue reading the payload unchanged.

Filename and ZIP extension follow the container identity reported by the recorder or its chunks. WebM remains the expected Chromium output. Browser-reported MP4 output is labeled and exported as MP4 rather than being renamed to WebM, while unknown output is rejected instead of receiving a fabricated extension.

## Recording UX

- Clicking `Add recording` shows concise copy that Feetbag will ask to share a screen and use the microphone, and that display audio depends on the selected share surface.
- Confirming starts one guarded startup operation; repeated clicks cannot open parallel permission flows.
- Microphone denial does not abort display recording. The toolbar reports `Mic unavailable` rather than silently implying narration is present.
- The live toolbar reports microphone on, microphone muted, or microphone unavailable independently from display audio shared or not shared.
- An elapsed timer starts only after the recorder enters the recording state.
- The existing microphone button mutes and unmutes the microphone mix branch.
- Main previews retain audible native video controls. Recording thumbnails remain muted.
- Startup and recorder failures appear inside Feetbag and do not remove existing comments, screenshots, or recordings.

## Lifecycle And Failure Rules

Startup acquires resources in dependency order and records each acquired resource in a provisional session. Any rejected permission, unsupported API, recorder construction error, or recorder start error unwinds that provisional session. Microphone denial is handled as a supported missing source; display capture denial cancels startup because no recording video remains.

Finalization accepts recorder data once. It creates a `RecordingState` only if at least one non-empty chunk exists with a known container identity. Cleanup then removes the annotation overlay, stops mixed-output, microphone, and dedicated display tracks, disconnects audio nodes, and closes the audio context. The display video track is recorded directly because live recording annotations are not burned into the artifact.

An external `ended` event on the display video track invokes the same stop path. Repeated stop requests and late recorder events are harmless. Unmount requests stop and cleanup without retaining a preview or rendering into the removed widget.

## Workstreams

### A. Mixed Audio Core

Goal: construct one reliable recorder stream and give every recording resource a deterministic lifetime.

- Replace direct multi-audio-track assembly with an owned Web Audio mixing graph.
- Give recordings dedicated display and microphone streams.
- Add gain-based microphone mute and source-status state.
- Make startup, stop, external share termination, recorder failure, and cleanup idempotent.
- Reject empty recorder output.

### B. Encoding, Metadata, And UX

Goal: make the selected audio and encoding visible and preserve their identity through preview and export.

- Negotiate a supported recorder MIME type and derive artifact extensions.
- Extend recording state and payload metadata with captured audio sources.
- Add permission copy, startup guard, timer, source indicators, and actionable errors.
- Preserve audible primary previews and muted thumbnails.
- Update recording documentation and browser permission requirements.

### C. Verification And Release

Goal: prove mixed audio in automation and a real browser, then publish a traceable runtime.

- Expand browser-like tests for source combinations, MIME selection, failures, and cleanup.
- Add a real Chromium acceptance path using a known audio source and verify that the result contains an audio track.
- Run test, typecheck, and build verification.
- Commit reviewed source before deployment so the immutable runtime key maps to the source Git SHA.
- Deploy the runtime and verify the live staging manifest, recording flow, audible playback, and ZIP output.

## Tests

- Mixed stream construction: display plus microphone produces one video track and one mixed audio track.
- Source fallbacks: display-only, microphone-only, and no-audio inputs remain recordable with accurate status and metadata.
- Permission behavior: microphone denial continues recording; display denial cancels startup and releases any microphone resource.
- Mute behavior: microphone gain moves between audible and zero without stopping its source track.
- MIME behavior: preferred Opus format is selected when supported; fallback content type and extension remain aligned.
- Lifecycle behavior: toolbar stop, browser share stop, recorder error, startup failure, and unmount each clean resources exactly once.
- Output behavior: zero-byte output creates no recording; valid output remains previewable and exportable.
- Export behavior: JSON filenames, ZIP paths, content types, and audio-source metadata agree.
- Regression behavior: multiple recordings, screenshot capture, comments, and ZIP export retain existing behavior.
- Browser acceptance: current Chrome records microphone plus known tab audio, playback is audible, and the exported artifact contains an audio track.

Target: at least 12 focused automated assertions covering the matrix above, all existing tests passing, and no skipped browser acceptance gate for staging release.

## Open Questions And Known Limitations

1. **OQ-1 - Non-Chromium support.** Firefox and Safari behavior will be documented from observed capability rather than promised in advance. Revisit a broader guarantee after the Chromium path ships and the same acceptance recording has been exercised in those browsers.
2. **OQ-2 - Audio levels.** Initial mixing uses neutral source gain and does not add normalization, compression, echo cancellation overrides, or per-source volume sliders. Revisit if acceptance testing shows narration is routinely masked by display audio.

## Out Of Scope

- Recording annotation burn-in. The current compositor does not draw the annotation canvas into the output video; that defect needs a separate recording-annotation slice.
- Microphone or output-device selection. The browser default input is sufficient for FW3.
- Per-source volume sliders, meters, normalization, compression, and post-processing.
- Audio-only recordings or separate audio artifacts.
- Server upload, cloud storage, transcription, and backend processing.
- Transcoding between media containers or codecs.
- A broad Safari or Firefox compatibility guarantee beyond explicit graceful degradation.
- Changes to the live-loader host interface or the local-only ZIP privacy model.

## Files Touched

New:

- `plans/phase-FW3-reliable-recording-audio.md`

Modified during implementation:

- `src/index.ts` - recording session, mixer, MIME selection, UI state, metadata, and cleanup.
- `tests/feedback-widget.test.ts` - recording source, lifecycle, export, and failure coverage.
- `tests/setup.ts` - browser media and Web Audio test doubles where required.
- `README.md` - recording audio behavior, browser limitations, and permission requirements.
- `docs/BACKLOG.md` - mark the microphone-default and recording UX choices resolved by FW3.
- `docs/PHASES.md` - phase status and acceptance tracking.
- `docs/HANDOVER.md` - update source/runtime state after implementation and deployment.

No ADR is required for the initial implementation. The decisions remain internal to the recording module and do not change the stable host seam. Promote the mixer or browser-support policy to an ADR only if another runtime or public configuration surface needs to depend on it.

## Slice Gate

Done when:

1. A reviewer can record narration and browser-provided display audio together in current Chrome and hear both in Feetbag playback and the exported artifact.
2. A reviewer can mute and unmute the microphone during recording without restarting capture or losing display audio.
3. Recordings continue with accurate status when microphone permission is denied or display audio is unavailable.
4. Ending screen sharing from browser chrome finalizes one valid recording and leaves no active recording resources.
5. Failed startup, recorder errors, empty output, and widget unmount leave no microphone, display, canvas, mixed-output, animation, or audio-context resource active.
6. Recording previews, JSON metadata, filenames, content types, and ZIP paths agree with the browser-selected media format and captured sources.
7. Existing comments, screenshots, multiple recordings, local preview, removal, and ZIP export behavior remain intact.
8. `bun run test`, `bun run typecheck`, and `bun run build` pass.
9. The implementation is committed before runtime publication, and the immutable release key identifies that source Git SHA.
10. The staging live-loader flow is verified in a real Chromium browser from permission prompt through audible playback and ZIP inspection.

Not done yet:

- Burned-in recording annotations, device selection, audio processing, and non-Chromium guarantees remain separate follow-up work.
