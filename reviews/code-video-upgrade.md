# Adversarial Code Review — Video Upload & Transcoding Upgrade

- **Scope**: Uncommitted video upgrade diff (`video-worker` C++20, `videoFormats.ts`, `media.service.ts` / `s3.ts`, `PostComposer` / `VideoEditor` / `video.ts` / `ChatMediaActions`, `docker-compose*.yml`, `deploy/Caddyfile`)
- **Severity Summary**: **4 HIGH** (blocking), **5 MEDIUM**, **2 LOW**
- **Verdict**: **REQUEST_CHANGES**

---

## HIGH (Blocking)

### H-1. Privacy Redline: Fast-remux retains H.264 SEI bitstream metadata & both FFmpeg paths copy stream-level metadata
- **Locations**:
  - `server/video-worker/src/ffmpeg_cmd.cpp:208-220` (`buildRemuxArgs`)
  - `server/video-worker/src/ffmpeg_cmd.cpp:274-288` (`buildTranscodeArgs`)
- **Problem**:
  1. `buildRemuxArgs` uses `-c:v copy`, which copies H.264 NAL units verbatim into `mdat`. Drones, action cams, dashcams, and camera apps (DJI, GoPro, Insta360, Sony) embed GPS coordinates, timestamps, and device serial numbers in H.264 SEI (`NAL_SEI`, type 6, `user_data_unregistered` / `user_data_registered_itu_t_t35`). Because `mp4_privacy.cpp:368` skips `mdat`, SEI location payloads survive fast remux and pass `scanMp4PrivacyFile` undetected.
  2. In FFmpeg, `-map_metadata -1` only disables global metadata auto-copy (`metadata_global_manual = 1`); stream-level metadata (`metadata_streams_manual = 0`) is still copied into output streams, including `handler_name` inside `trak/mdia/hdlr` (which `mp4_privacy.cpp` does not inspect or zero).
- **Exact Fix**:
  - In `buildRemuxArgs`, add `"-map_metadata:s", "-1"` and `"-bsf:v", "filter_units=remove_types=6"` (strips all H.264 SEI NAL units in O(N) without re-encoding; safe because `canFastRemuxVideo` restricts to 8-bit SDR `h264`/`yuv420p`).
  - In `buildTranscodeArgs`, add `"-map_metadata:s", "-1"` alongside `"-map_metadata", "-1"`.

### H-2. Prototype Lookup Type Confusion in `videoFormats.ts` (Server 500 & MIME Bypass)
- **Locations**:
  - `src/lib/videoFormats.ts:123-127` (`normalizeVideoMime`)
  - `src/lib/videoFormats.ts:134-149` (`resolveVideoMime`)
- **Problem**:
  - `MIME_ALIAS_MAP` and `EXT_TO_VIDEO_MIME` are plain object literals indexed directly by unvalidated strings (`MIME_ALIAS_MAP[base]`, `EXT_TO_VIDEO_MIME[ext]`).
  - Sending `POST /api/media/video/presign` with `{ "contentType": "constructor", "byteSize": 1000 }` (or `"__proto__"`) causes `MIME_ALIAS_MAP["constructor"]` to return `Object.prototype.constructor` (a truthy `Function`), bypassing `if (!canonicalMime)` in `server/src/services/media.service.ts:580-583` and crashing DB insert / S3 SigV4 presigning with HTTP 500. Likewise, `resolveVideoMime('', 'clip.constructor')` returns `[Function: Object]`.
- **Exact Fix**:
  - Guard lookups with `Object.hasOwn(MIME_ALIAS_MAP, base)` and `Object.hasOwn(EXT_TO_VIDEO_MIME, ext)` (or store both maps as `new Map<string, AllowedVideoMime>(...)`).

### H-3. Stale `120_000` ms Cap in `draftRecord.ts` Silently Corrupts & Leaks 2–60 Min Video Drafts
- **Locations**:
  - `src/app/plaza/draftRecord.ts:174` (`parseVideo`)
  - `src/app/plaza/PostComposer.tsx:715, 738`
- **Problem**:
  - `PostComposer.tsx:715` persists any `browserPlayable` video `<= 50 MiB` to IndexedDB drafts (e.g., a 5-minute, 25 MiB screen recording has `durationMs = 300_000`).
  - `draftRecord.ts:174` still rejects `durationMs > 120_000`, returning `null`.
  - Result: the entire saved draft (text + video) silently disappears from `listDrafts`/`loadDraft`, `deleteDraft` (`src/app/plaza/drafts.ts:281`) refuses to delete it (permanently leaking up to 50 MiB in IndexedDB), and each subsequent auto-save (`drafts.ts:154`) sees `previous === null` and writes a duplicate draft until `DRAFTS_MAX` (20) / quota is exhausted.
- **Exact Fix**:
  - Import `POST_VIDEO_MAX_MS, POST_VIDEO_TOLERANCE_MS` from `@/data` in `src/app/plaza/draftRecord.ts` and replace `120_000` on line 174 with `POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS`.

### H-4. Caddy `request_body max_size 1050MB` Is Smaller Than `1 GiB` (`VIDEO_MAX_BYTES`)
- **Locations**:
  - `deploy/Caddyfile:58`
  - `src/lib/videoFormats.ts:7` (`VIDEO_MAX_BYTES = 1024 * 1024 * 1024`)
- **Problem**:
  - Caddy parses `max_size` via `go-humanize.ParseBytes`, where `MB` is decimal SI (`10^6`) and `MiB` is binary (`2^20`).
  - `1050MB` = `1,050,000,000` bytes < `1 GiB` (`1,073,741,824` bytes). Valid videos between ~1001.4 MiB and 1024 MiB pass frontend checks and `/api/media/video/presign`, then fail the direct PUT upload with HTTP 413 from Caddy.
- **Exact Fix**:
  - Change `deploy/Caddyfile:58` from `max_size 1050MB` to `max_size 1050MiB` (or `max_size 1100MB`).

---

## MEDIUM

### M-1. Floating-Point Overflow / UB Before `std::llround` & `static_cast<int>` in `ffmpeg_cmd.cpp`
- **Locations**: `server/video-worker/src/ffmpeg_cmd.cpp:39, 43, 49, 53, 168`
- **Problem**:
  - `parseFfprobeJson:168` passes `durSec * 1000.0` directly to `std::llround` without upper-bounding `durSec`; a crafted finite string like `"1e300"` overflows to `+inf` and invokes UB / domain error (will abort under `asan`/`UBSAN_OPTIONS=halt_on_error=1`).
  - `extractRotation:39, 49` does not check `std::isfinite(v)` or range before `static_cast<int>(std::llround(v))`.
- **Exact Fix**:
  - In `parseFfprobeJson`, reject `durSec > static_cast<double>(maxDurationMs) / 1000.0 + 1.0` before `std::llround`.
  - In `extractRotation`, require `std::isfinite(v) && std::abs(v) <= 36000.0` before `std::llround` and `static_cast<int>`.

### M-2. Unchecked Output `byteSize` Can Overflow PG `media_videos.byte_size` (`int32`) & Cause Poison Result Loop
- **Locations**: `server/video-worker/src/worker.cpp:329-339`, `server/src/services/media.service.ts:749` (schema `server/migrations/0006_media_stickers.sql:30`)
- **Problem**:
  - A 1 GiB highly compressed 60-min HEVC/AV1/VP9 input transcoded at `libx264 -preset superfast -crf 25` can exceed `INT32_MAX` (`2,147,483,647` B). `applyVideoResult` then throws PG `22003` (`integer out of range`), leaving the result un-ACKed in `gs:vid:results` and looping infinitely via `XAUTOCLAIM` every 15s.
- **Exact Fix**:
  - Check output `file_size <= std::numeric_limits<std::int32_t>::max()` (or `cfg.maxBytes` / `2_000_000_000`) in `worker.cpp` before uploading, failing cleanly if exceeded.
  - Validate/clamp `byteSize`, `width`, `height`, `durationMs` to PG `int32` bounds in `media.service.ts:applyVideoResult` (or migrate `byte_size` to `bigint`).

### M-3. `claimIdleMs` Is Too Short for Full Pipeline Worst-Case Runtime (Multi-Worker XAUTOCLAIM Race)
- **Location**: `server/video-worker/src/worker.cpp:355`
- **Problem**:
  - `claimIdleMs = max(180_000, (cfg_.timeoutSec + 60) * 1000)` = `1860s` (31 min) for default `timeoutSec = 1800s`, whereas a single job can legitimately take `download (600s) + probe (30s) + remux fallback (300s) + transcode (1800s) + poster (40s) + upload (600s) ≈ 3370s`.
  - With >1 worker replica, a second worker can prematurely `XAUTOCLAIM` an in-flight long job at 31 min, racing on `objectKey` / `stagingKey`.
- **Exact Fix**:
  - Increase `claimIdleMs` to cover S3 transfer + remux fallback overhead (e.g., `(cfg_.timeoutSec + 1500) * 1000LL`) and align frontend polling deadline (`src/data/http/upload.ts:191`, currently 35 min) accordingly.

### M-4. Missing `exitCode`/`timedOut` Checks on Output `ffprobe` & `format.duration` Bypass
- **Locations**: `server/video-worker/src/worker.cpp:250-255, 282-288`, `server/video-worker/src/ffmpeg_cmd.cpp:142-145`
- **Problem**:
  1. Output `ffprobe` calls in `worker.cpp` do not check `!timedOut && exitCode == 0` before parsing JSON, and the fast-remux branch runs `neutralizeMp4MetadataFile`/`scanMp4PrivacyFile` even when `remuxInfo` is empty.
  2. `parseFfprobeJson` ignores `format.duration` whenever `videoStream.duration > 0`; a file with a 5s video track and a 2-hour audio track reports `durationMs = 5000` and enters fast remux with up to 60 min of audio.
- **Exact Fix**:
  - Check `!remuxProbeRes.timedOut && remuxProbeRes.exitCode == 0` (and short-circuit before neutralize/scan when `!remuxInfo`); do the same for `outProbeRes`.
  - In `parseFfprobeJson`, compare against `std::max(videoDur, formatDur)` when both are positive (or reject if `formatDur > maxDurationMs`).

### M-5. `gpso` Missing From `isUnneutralizableAtom` & Local-Mode 1 GiB Heap Copy Risk
- **Locations**: `server/video-worker/src/mp4_privacy.cpp:77-80`, `src/components/ChatMediaActions.tsx:110-112`, `src/app/plaza/video.ts:147`
- **Problem**:
  1. `gpso` (dashcam GPS offset index into `mdat`) is in `kForbidden` (`mp4_privacy.cpp:68`) but omitted from `isUnneutralizableAtom` (`mp4_privacy.cpp:77-80`); calling `neutralizeMp4Metadata*` directly turns `gpso` into `free` while leaving GPS bytes in `mdat`.
  2. In local/offline mode (`allowServerTranscode: false`), `video.ts:147` now allows up to `1 GiB`, causing `ChatMediaActions.tsx:110-112` (`arrayBuffer()` + `stripVideoLocation` copies) to allocate ~3 GiB in JS heap and crash the tab.
- **Exact Fix**:
  - Add `fourccEquals(type, {'g', 'p', 's', 'o'})` to `isUnneutralizableAtom`.
  - Cap local-only (`!allowServerTranscode`) video size in `video.ts:147` to `50 * 1024 * 1024` (50 MiB).

---

## LOW

### L-1. `upload.ts` PUT Header Order Can Override Server-Signed `content-type`
- **Location**: `src/data/http/upload.ts:157-160`
- **Problem**: `{ ...presign.requiredHeaders, 'content-type': contentType }` allows caller `contentType` to overwrite the canonical header signed into `uploadUrl`.
- **Exact Fix**: Place `'content-type': contentType` before `...presign.requiredHeaders`.

### L-2. Worker Resilience: Uncaught Exception in `posterUploadThread`, Non-Cancellable 600s Curl & Stale `/tmp/gs-vid` Cleanup
- **Locations**: `server/video-worker/src/worker.cpp:327, 351`, `server/video-worker/src/s3_client.cpp:110, 183`
- **Problem**:
  1. An exception inside `posterUploadThread` (`worker.cpp:327`) calls `std::terminate()`.
  2. 600s curl transfers ignore `stopToken`, forcing `SIGKILL` after `stop_grace_period: 15s` and leaving up to 2 GiB orphaned in `/tmp/gs-vid/<id>` because `TempDir::~TempDir` never runs and startup never sweeps `cfg_.workDir`.
- **Exact Fix**:
  - Wrap `posterUploadThread` lambda body in `try/catch (...)`; sweep stale `cfg_.workDir` entries at `VideoWorker::run` startup; optionally wire `stopToken` into `CURLOPT_XFERINFOFUNCTION`.

---

## Verified Clean Areas
- **O(1) ISO-BMFF file streaming (`mp4_privacy.cpp`)**: `preadExact`/`pwriteExact` handle `EINTR` & short reads/writes; subtraction-based box bounds (`boxSize > end - offset`) prevent uint64 overflow; `size32 == 0` restricted to top-level; `kMaxBoxDepth`/`kMaxBoxCount` enforced; non-AV `mdia/hdlr` rejected.
- **Zero PII/coordinate logging & `execvp` safety**: No coordinates, paths, or user PII in worker logs; `isSafeFsPath`, `isUuidLike`, `isSafeStagingKey`, and `safeExtFromKey` sanitize inputs before `execvp` (no shell).
- **libcurl thread safety**: `curl_global_init` runs once on main thread (`main.cpp:142`); per-call `UniqueCurl` handles use `CURLOPT_NOSIGNAL = 1L`; `gmtime_r` used in SigV4.
- **Bundle budget**: `src/lib/videoFormats.ts` is only imported by lazy chunks (`PostComposer`, `video.ts`, dynamically imported `upload.ts`) and `server/`; `apiMediaUpload.ts` uses `import type` only.

---

## Re-Review (Post-Fix Verification)

All **4 HIGH**, **5 MEDIUM**, and **2 LOW** findings have been verified directly in the modified code:

- **H-1 — RESOLVED**: `server/video-worker/src/ffmpeg_cmd.cpp:225-235, 296-297` now passes `"-map_metadata:s", "-1"` on both fast-remux and transcode paths, and `"-bsf:v", "filter_units=remove_types=6"` on fast-remux to strip H.264 SEI NAL units.
- **H-2 — RESOLVED**: `src/lib/videoFormats.ts:27-110, 124-158` migrated `MIME_ALIAS_MAP`, `EXT_TO_VIDEO_MIME`, and `MIME_TO_EXT` to `ReadonlyMap`, eliminating prototype-key bypasses (`constructor`/`__proto__`/`toString`), with regression tests in `tests/unit/video-formats.test.ts:78-84`.
- **H-3 — RESOLVED**: `src/app/plaza/draftRecord.ts:176-183` updated `parseVideo` duration upper bound to `POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS`.
- **H-4 — RESOLVED**: `deploy/Caddyfile:58` updated to `max_size 1050MiB` (`> 1 GiB`).
- **M-1..M-5 — RESOLVED**: FP range guards added before `std::llround` (`ffmpeg_cmd.cpp:47, 176`); PG `int32` bounds checked pre-upload (`worker.cpp:333-341`) and clamped in `applyVideoResult` (`media.service.ts:729-753`); `claimIdleMs` raised to `(timeoutSec + 1500) * 1000LL` (`worker.cpp:391-392`) and client polling deadline aligned to 55m (`upload.ts:191`); output `ffprobe` checks `!timedOut && exitCode == 0` with short-circuit (`worker.cpp:253-263, 290-292`) and `max(videoDur, formatDur)` (`ffmpeg_cmd.cpp:146-152`); `gpso` added to `isUnneutralizableAtom` (`mp4_privacy.cpp:79-80`); 50 MiB local-mode guard added (`ChatMediaActions.tsx:111-113`).
- **L-1..L-2 — RESOLVED**: `upload.ts:158-159` places `'content-type'` before `...presign.requiredHeaders`; `worker.cpp:347-352, 378-385` wraps `posterUploadThread` in `try/catch` and sweeps stale `cfg_.workDir` entries on startup.

- **Updated Severity Counts**: **0 HIGH**, **0 MEDIUM**, **0 LOW** open
- **Final Verdict**: **APPROVE**
