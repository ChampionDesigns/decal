# src/stores/

The reactive state owners: machine snapshot fan-out, capabilities, units, the
settings/storage router, the estimator link. Replaces every module-scope singleton
One owner per piece of state.

Contracts are Part 3's business; this directory only fixes where they live.

<!-- gate4-core -->
## The core — the primitive, the seven feeds, the shot buffer, the time axis

| file | what |
|---|---|
| `store.js` | the primitive: replay to late subscribers, return-new-state enforced (frozen state, and `set(sameObject)` throws), `StoreController` for Lit, `watchAll`. |
| `feed-store.js` | one socket feed as **last-known value plus staleness**. `FEED_STATUS` never/live/stale/unavailable; `DEFAULT_STALE_AFTER_MS` (only feeds with a rate have one). |
| `feed-readers.js` | readers for shot state, display and update — built on `src/data/reading.js`, enums pinned to the Dart by test. |
| `shot-buffer.js` | the shot-so-far buffer: samples in the **recorded shape**, one walk for every scalar, `attachShotBuffer` for the wiring policies. |
| `time-axis.js` | plot ReaPrime's stamp, choose t=0 the way history does, correct nothing. |
| `live-stores.js` | the assembly: `createLiveStores({sockets, devicesLink, sensorDiscovery, clock, sourceSelector})`, plus `sourceSelectorHooks` — the adapter onto `shot-source-selector.js`. |

Three rules this layer enforces rather than documents:

* **C** — no module-scope mutable state. `test/store.test.mjs` scans all of `src/` for a
  top-level `let`/`var` and fails on one. The live layer is built by a function, not by
  module instantiation, so a test can build two.
* **E** — no document `CustomEvent` buses, and no DOM or network anywhere under
  `src/stores/`. Scanned by the same suite.
* **A** — nothing here schedules on its own clock. Time is injected and nothing ticks. The
  scan forbids every spelling of "do this later" and permits only the lines declared in
  `test/store.test.mjs`. Each declared line is the same injected default,
  `setTimer = (fn, ms) => setTimeout(fn, ms),`, in one of four stores: `shot-mirror.js`,
  `calibration-store.js`, `scale-tare-store.js` and `piston-purge-store.js`. Each store
  takes its timer functions from its caller, and its tests pass a fake clock, so the
  default is a real injection seam and not an exemption. A new scheduling site fails the
  scan; so does a declared line that is deleted but not struck off the list.
* **F** — a fold returns new state. State objects are frozen, and handing `set()` the
  object it already holds throws with the pattern named.

**The source is decided on the FIRST SAMPLE, not at open** — at open there is no evidence, and
deciding then would freeze "no source" for the whole shot. `shot-source-selector.js`
supplies the decision through `sourceSelectorHooks`; the buffer holds it for the shot,
releases it when the shot closes, and keeps the RECORD of which source was in force so the
post-shot summary can label the trace.

**Machine truth is never owned here.** A source that closes does not erase the value: it is
kept, marked stale, and a screen decides how to show age. Nothing is recomputed locally
when a channel goes absent — that is the whole reason this layer exists.
