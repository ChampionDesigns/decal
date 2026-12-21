# Deliberately not built

The dead surface of the previous skin's transport module, listed so a later wave does not
helpfully port it back.

That module is 2,406 lines and **665 of them are DROP**: 274 defensive
scaffolding, 237 dead code, 62 duplicated logic, 43 caches ReaPrime makes pointless,
8 UI-from-transport, 41 wrong comments and dead branches. Absence is hard to review — a
reviewer sees what was written, not what was left out — so the omissions are written down
here with a reason and a citation each.

Everything below was checked against ReaPrime **as written** at
`9aaf60726614af2a97f9127e8a02ef907e73c071`
(the pinned ReaPrime checkout, read-only). Old-skin line numbers are from that module and
go soft the moment anything moves — **re-anchor by symbol**.

**How to remove a row.** Not by needing the thing. By a decision that says the citation is
wrong or no longer holds, recorded next to the row. Two of the rows below already carry
that shape: the LED strip preview and F3's reset are both *wanted*, and both are still
excluded, because the work is somewhere else.

---

## Routes that do not exist

| Not built | Why | Citation |
|---|---|---|
| `calibrateScale`'s `POST /machine/scale/calibrate` and `buildCalibrateBody` | Written against an API that has never existed: wrong path, wrong verb, wrong command set, wrong body key, wrong response model. The real contract is `PUT /api/v1/machine/scaleCalibration`, commands `abort\|zero\|latch`, body `weightGrams`. | `de1handler.dart` `PUT /api/v1/machine/scaleCalibration`; the port notes row. |
| `setCupWarmerPrewarm` — `PUT /machine/cupWarmer` with `{prewarmEnabled, prewarmLeadMinutes}` | That handler returns 400 unconditionally for a body without `temperature` or `enabled`. The real route is `PUT /api/v1/machine/cupWarmer/preheat` with `{enabled, leadMinutes}`. The old comment block documents the wrong response shape in both directions. | `de1handler.dart` `PUT /api/v1/machine/cupWarmer` and `PUT /api/v1/machine/cupWarmer/preheat`. |
| The `orderBy` query parameter on `GET /shots` | No handler reads it. The real parameter is `order=asc\|desc`. `rest_v1.yml` documents `orderBy` anyway, so a generated client would faithfully emit a dead parameter — one of the two upstream schema fixes. | `shots_handler.dart` `_getShots` reads `params['order']` only. |

**The `previewLedStrip` / `clearLedStripPreview` row was REMOVED at the re-pin**, by the rule
above and not by anyone needing the thing: its citation no longer holds. It read "these
endpoints have never existed in ReaPrime", and `POST /machine/ledStrip/preview` and
`.../preview/clear` are both registered at `8fee86dd` (`de1handler.dart`), so the generated
route table now carries them and the path could not stay on the guard list. What the row
recorded is still true and now lives on the contract table's `putMachineLedStrip` row: the
PUT is the SAVE — every one of its four registers is a flash write — and the preview pair is
what drives the strip without storing anything.

## Routes the app serves and this skin does not call

Documented in `rest_v1.yml` at the pin, served, and not called, because no Decal screen
asks for them. They are not dead surface: a screen that wants one adds a caller through
`callRoute` and its own contract row.

| Not called | Why | Citation |
|---|---|---|
| `GET /api/v1/manifest` | The API docs manifest for the docs viewer. A skin reads the routes, not their index. | `webserver_service.dart` `manifestPath` |
| `GET /api/v1/grinder/info`, `GET /api/v1/grinder/state`, `PUT /api/v1/grinder/state/grinding`, `PUT /api/v1/grinder/state/idle`, `PUT /api/v1/grinder/setting`, `PUT /api/v1/grinder/rpm` | Control of a connected grinder. No Decal screen shows or drives a grinder. | `grinder_handler.dart:9-17` |
| `PUT /api/v1/scales/{id}/tare` | Tare of one scale by device id. Decal tares the preferred scale through `PUT /api/v1/scale/tare`. | `scale_handler.dart:95` `_handleAddressedTare` |
| `GET /api/v1/scale/info` | Scale firmware version and battery level. No Decal screen shows them. | `scale_handler.dart:18-36` |
| `GET /api/v1/machine/waterLevels` | Decal reads the water levels off the `/ws/v1/machine/waterLevels` socket, which it opens anyway. | `de1handler.dart:438` |
| `POST /api/v1/machine/firmware/check` | Asks the app to look up the latest firmware release online. Decal installs firmware from the catalog of `GET /api/v1/machine/firmware` and `POST /api/v1/machine/firmware/apply`, and does not start an online check. | `firmware_handler.dart` `_checkReleaseMetadata` |
| `POST /api/v1/machine/firmware/online/prepare`, `DELETE /api/v1/machine/firmware/online/proposals/{operationId}`, `POST .../{operationId}/confirm`, `POST .../{operationId}/cancel`, `GET .../{operationId}/activation`, `POST .../{operationId}/activation` | The online install flow: prepare a proposal, confirm or cancel it, then read or settle its activation. Decal has no online install screen. A screen that adds one takes all six together, with a contract row each. | `firmware_handler.dart` `addRoutes`, `_prepareOnlineInstall` to `_reconcileActivation` |
| `GET /api/v1/data/import/{id}`, `DELETE /api/v1/data/import/{id}`, `POST /api/v1/data/import/{id}/cancel` | Status, removal and cancel of a deferred import. Decal does not start an import, so it has no import id to ask about. Each handler asks for extension management first. | `data_export_handler.dart` `_handlePendingStatus`, `_handlePendingCancel`; `extension_management_auth.dart` `requireLiveExtensionManagement` |
| `POST /api/v1/devices/scan` | The same scan as `GET /api/v1/devices/scan`, which Decal calls. The app keeps the GET form for old callers. | `devices_handler.dart:288-289` `_handleScan` |
| `PUT /api/v1/plugins/{id}/machine-control` | Grants or removes the machine control of a plugin. It is an extension-management route, and no Decal screen manages plugins. | `plugins_handler.dart` `_handleMachineControlGrant`; `extension_management_auth.dart:229` |
| `GET /api/v1/diagnostics/plugins` | Plugin dispatch timings for diagnosis. No Decal screen shows them. | `plugins_handler.dart:77-80` |

## Fields the app serves and this skin does not read

Served or accepted at the pin and not used. A screen that wants one reads it through the
route's own contract row.

| Not read | Why | Citation |
|---|---|---|
| `workflow.machine.de1Emulation` and the top-level `de1Emulation` on a shot record and on `GET /api/v1/workflow` (`rest_v1.yml:10480`, `:10710`) | Only an old shot carries them: the app sends no DE1 emulation switch, so a new shot never has the key. Decal reads neither. | `shot_record.dart:53`, `:77`, `:92`; `workflow.dart:204` |
| `source`, `sourceCode`, `refusal`, `refusalCode`, `latchCount`, `settingsRounded` and `acceptsBlockV2` of `workflow.machine.stepShaper` on a shot record (`rest_v1.yml:10489`), and of `workflow.machine.nativeShaping` on an old shot record | Decal reads only `settings` of the report, to run the model with the Step Shaper settings that the shot ran with. No Decal screen shows where the settings came from, why the machine refused a block, or whether the machine image accepts block version 2. | `workflow.dart:205`; `step_shaper.dart` `StepShaperReport` |
| `profileHash` at the top of `GET /api/v1/workflow`, of the `PUT` answer, and of `workflow` on a shot record (`rest_v1.yml` `WorkflowRequest`) | The host's content hash of the profile in the same object, read-only. Decal resolves the loaded profile through its own identity rule and does not compare hashes. `PUT /api/v1/workflow` ignores the field, and Decal does not send it. | `workflow.dart:111`; `profile_hash.dart` `calculateProfileHash` |
| `lever_spring` and `lever_give` in a Lever step | A second spelling that the parser accepts when `leverSpring` or `leverGive` is absent. `rest_v1.yml` does not document it. Decal writes the camelCase keys only. | `profile.dart:659-668` |

## Duplicates — one of each, by construction

| Not built | Why | Citation |
|---|---|---|
| `getValueFromStore` / `setValueInStore` — the **unencoded** second implementation of the KV routes | Two implementations of the same two routes were live from different callers, and only one percent-encoded. A namespace or key containing `/`, `#` or a space broke one path and not the other. Decal has one KV client, `rea-kv-backend.js`, and `reaPath` in `rea-transport.js` makes encoding the short spelling. | the two live implementations in that module; new bug 2 in the port notes. |
| The inline profile sanitizer inside `updateWorkflow` | It had drifted from the shared one: a weight exit was nulled instead of folded into `step.weight`, so a profile kept its stop-at-weight target when **saved** and silently lost it when **armed**. One sanitizer — `rea-profile.js` — makes the divergence inexpressible. Its two extra rules (pump-field pruning, zero-limiter nulling) are not carried either; both premises are refuted at the pinned commit, reasons in the module header. | the inline copy against the shared one; `profile.dart` `ProfileStep.fromJson`, `ProfileStepPower.fromJson`; `workflow_handler.dart` `_applyUpdate`. |
| `getProfile` | A duplicate of `getWorkflow` plus a `.profile` selector, and it passes `{targetAddressSpace: 'local'}` as a `fetch` init option, which is not one. | `getProfile` in the previous skin's transport module. |

## Caches that do not pay

| Not built | Why | Citation |
|---|---|---|
| `reatsettingscache` (40 s over `GET /api/v1/settings`) | The handler assembles 22 in-memory scalars with **zero I/O**. Caching it buys nothing and costs staleness — and it was never invalidated by `setReaSettings`, only by `ensureGatewayModeTracking`, the one setting nobody edits by hand, so every setting changed from the settings page read back pre-change for up to 40 s. | `settings_handler.dart` `GET /api/v1/settings`. |
| `currentShotSettings`, `updateShotSettingsCache`, `sendShotSettings` | A write-only mirror kept current for a function with no caller anywhere in `src/` or `test/`. | the three symbols in the previous skin's transport module. |
| Local shot-list mirroring | Replaced by revalidation: ReaPrime serves ETag/304 on every list the skin reads and the previous skin never sent `If-None-Match`. See `rea-conditional.js`. | `json_response.dart` `jsonOkConditional`; seven call sites across five handlers. |
| The profiles-to-IDB cache | Its only read is inside an API catch block that cannot fire: ReaPrime serves the skin and the API from one origin, so if the API is down, nothing served the skin. | the port notes' cache section. |
| Returning **expired** cached settings from the error path | `getDe1Settings` answered a failed request with stale data "to avoid breaking functionality" — a stale value standing in for a dead server, indistinguishable on screen from a live one. The two kept caches answer only from a fresh entry and never on the error path. | `rea-cache.js` header. |

## Dead code — zero call sites

| Not built | Why | Citation |
|---|---|---|
| `signalHeartbeat` | A **real** route (`POST /api/v1/machine/heartbeat`), imported by the settings screen's module, and never called — so ReaPrime's presence controller has never known this client exists while the skin renders a whole presence settings pane. Excluded from the transport core deliberately: whoever builds the presence pane adds the call **and its caller** in one change, so the pane and the heartbeat cannot ship apart again. | `presence_handler.dart` `POST /api/v1/machine/heartbeat`. |
| The 15 beans/grinders CRUD wrappers | Zero call sites. The **routes** are real and a future beans or grinders screen will use them through the generated client; what is excluded is porting fifteen hand-written wrappers that nothing calls. | `beans_handler.dart`, `grinders_handler.dart`. |
| `connectProfileGeneratedWebSocket` | An entire 34-line WebSocket connector nobody opens. | the connector in the previous skin's transport module. |
| `getEstimatorLink`, `getDisplayWebSocket`, `getUpdateWebSocket`, `uploadMachineProfile`, `getDisplayState` | Five more zero-call-site exports, verified by grep across `src/` and `test/`. | the five exports in the previous skin's transport module. |
| `resyncIfDrifted` and four of its five `LAST_VALUE` keys | It compensates for something ReaPrime already does: `_setDe1DefaultsFor` re-applies the stored settings on connect, which is the exact premise ("a BLE reconnect or Rea restart leaves the DE1 stale") the function was written for. **The brightness key survives as a note, not as code**: ReaPrime persists no brightness, so that one value genuinely has nowhere else to live, and it belongs to whoever builds the display/brightness policy — not to the transport. | `de1_controller.dart` `_setDe1DefaultsFor`. |

## UI and control flow that do not belong in a transport

| Not built | Why | Citation |
|---|---|---|
| A wildcard import of the UI module, from inside the transport | That module imports twenty names back — a cycle. The transport painted the machine-status label itself and raised toasts from inside upload failures. Nothing in `src/data/` imports from `src/components/`, `src/screens/` or `src/stores/`, and a test asserts it. | the import and its five use sites in that module. |
| The three `alert()`s inside `isValidProfile` | A transport module does not open a modal, and validation is the server's answer, not a guess made before sending. | the three call sites in that module. |
| The five catch blocks that **manufacture an answer** | `getReaSettings` → `null`, `getPlugins` → `null`, `getPluginSettings` → `{}`, `verifyVisualizerCredentials` → `false`, `getScaleDeviceId` → `null`. The fourth is the clearest: an unreachable server becomes indistinguishable from a wrong password — and that is the reason failures here are returned as typed data. | `rea-errors.js` header. |
| `connectScaleDevice`'s catch block | `return response.json()` where `response` is `const`-scoped to the `try` — a `ReferenceError` sitting inside an error path, which is to say the error path has never once run to completion. | the catch block in that module. |
| The 6 s `onclose` reload timer, and three `onreconnect = null` assignments | The timer's `location.reload()` is commented out, so it fires on every disconnect to log "reloading now". `onreconnect` is not a property the socket wrapper defines — the three assignments read as lifecycle management and are no-ops. | `reconnecting-websocket.js` (defines `onopen`/`onclose`/`onconnecting`/`onmessage`/`onerror` only). |
| The two hand-rolled retry timers | Retry is a policy, and the one place it belongs is the reconnecting socket, which encodes it correctly and was patched on the bench for exactly this. Nothing in the REST path retries. | the DROP breakdown: 274 defensive lines. |

## Excluded because the work is elsewhere

| Not built | Why | Citation |
|---|---|---|
| The socket-slot manager and the machine-link resync driver | Their founding premise — that ReaPrime bound machine sockets to a De1 *instance* and never re-bound them on swap — was fixed in ReaPrime `31ea7c1a`: `_withDe1Ws` detaches and re-attaches every machine-bound socket when the instance changes. Neither module ports. Recorded here as well as in its own item, because "the socket layer got simpler" is exactly the kind of change a later wave re-complicates. | Socket lifecycle is now mostly ReaPrime's problem; `de1handler.dart` `_withDe1Ws`; `gate3-drop-socket-slot-machine-link`. |
| Reset-to-default, in any form — including `DELETE /api/v1/machine/settings/reset` | **Upstream item F3 — no work of any kind.** The semantics are blocked on a decision. The route exists in the handler and is not called from this repo. `createDe1SettingsClient(...).invalidate()` is public so that whoever builds it has the correct cache hook and does not invent a second one. | upstream item F3; `de1handler.dart` `DELETE /api/v1/machine/settings/reset`. |
| A local recomputation behind any missing server field | A missing field goes through the one R-tagged adapter module, one named adapter per R-number, so the swap is mechanical when upstream lands. Never a skin-side workaround. | Upstream work stays out of the run; `r-tagged-adapter-module`. |
