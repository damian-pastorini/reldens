# Maps Elements Editor - Guide

End-user flow and implementer reference for the post-generation map element editor.

## Behaviour model (authoritative)

The required behaviour for elements, duplicates and layer order. This is the spec the editor must implement.

### Element naming

- The tileset editor emits each element as `key-number` (e.g. `tree`, `tree-001`, `tree-002`). Each `key-number` is a DIFFERENT element style (colour, size, etc.). The instance number identifies the style and must never be changed by the editor.

### Duplicating an element

- A duplicate keeps the source instance number and fuses a counter into the KEY: `tree-001` -> `tree1-001` -> `tree2-001` (a keyless `tree` -> `tree1` -> `tree2`). Reusing the instance number (duplicating into a new `tree-002`) is forbidden: it collides with the generator's existing styles and causes version issues.
- The duplicate counter is per ORIGINAL family and only ever increases. Duplicating a duplicate resolves back to the original family and takes its next counter, so numbers never repeat: after duplicating the original into `tree1`..`tree11`, duplicating `tree1` yields `tree12`, not `tree11`. The editor must track which instances are duplicates and their original element to pick the next counter.

### Layer order (z-order)

- Element layers stay PER-INSTANCE: one layer-set per element AND per duplicate. They are tracked in the exact order of the map JSON `layers` array.
- Order is by tile row (Y): the element lower on the map (larger row, in front) renders over the one behind it. So a duplicate dropped at the same row as, or above (smaller/equal Y), the source renders BEHIND the source; dropped below (larger Y) it renders in front. This holds for any element against any other element, so every element and every layer must be tracked together to position them.
- Client depth (`lib/game/client/scene-dynamic.js`): each `over-player` layer is given depth = (arrayIndex + 1) x mapHeight x tileHeight (so an `over-player` layer at index 0 is still drawn over the players), and every `below-player` layer gets the single configured depth `client/map/layersDepth/belowPlayer` (so their relative order is resolved by add order); so a layer LATER in the `layers` array renders on top. Element layers are therefore ordered ascending by bottom row (front/larger-row element ends up later = on top).
- Foot rows (`OverPlayerFootRowsWriter`, `lib/import/server/over-player-foot-rows-writer.js`): the published map saves in every `over-player` layer the property `overPlayerFootRows`, a JSON `{"<row>": [cells]}` (cell = row x mapWidth + column) with the map row where each tile stands on the ground: the last row of the first group of `collisions` tiles of its element at or under the tile in its own column, or the lowest `collisions` row of the element when that column has none. The tiles of an element without `collisions` tiles are not saved and stay over every character. Several trees or houses one behind the other need one element for each row of trunks: in a single element the ones at the back get the foot row of the ones in front.
- The client (`lib/game/client/over-player-foot-row-layers.js`) moves the tiles of each row to a small layer with depth = row x tileHeight + `client/map/layersDepth/footRowMargin` (4 by default). The players, objects and enemies depth is the bottom of their body (never of their picture), so a character standing behind the tree or house is drawn under it, and beside or in front of it is drawn over it. A map published before this has no property and draws every `over-player` tile over the characters until it is published again.

### Merge / un-merge

- Merge happens only at the PUBLISH boundaries (import to the runtime folders, and room-view save), applied by `PublishedMapMerger` (`lib/import/server/published-map-merger.js`) per the app config `server/rooms/maps/autoMergeLayersByKeys`. The merge PRESERVES THE ORIGINAL LAYER ORDER - there is no type-grouping or reordering. `ElementsToLayersBuilder` walks the element layers in their record (Y-sorted) order and merges each one into the LOWEST existing same-type merged layer whose tiles it does NOT overlap (and that sits above any layer it does overlap); when a tile would land on an already-occupied cell, a NEW layer (`merge-{type}-2`, `-3`, ...) is created on top instead. So non-overlapping same-type layers collapse into a single `merge-{type}` layer, overlapping ones spill to the next layer up, and the front (lower-on-map / later-in-record) element always ends on top - no tile is ever overwritten. Spot layers merge by their spot group; static (non-element) layers are untouched. The config defaults to every mergeable type plus `spot` (`['collisions-over-player','collisions','over-player','below-player','path','base','spot']`); set it to an empty value to disable. Map GENERATION always stays UN-MERGED. Editing a map (from the wizard before import, or from the room view) always loads and operates on the UN-MERGED version under `generate-data/generated`: the editor sources both the map JSON and the element record from `/reldens-admin/generated/` and never loads the merged runtime copy for editing, so `keepGeneratedForEditing` must stay enabled (its default) for room maps to remain editable after import.

## End-user flow

### Where to launch the editor

- Maps Wizard preview page: an "Edit Map Elements" button next to each generated map's preview canvas (main map or sub-map). Click to enter edit mode on that canvas.
- Rooms entity view/edit page: button rendered in the extra-contents block and relocated next to the `map_filename` field. Hidden when the room has no map.

### What you can do in edit mode

- Hover an element: every tile of every layer of that element highlights blue.
- Mousedown on an element: drag starts immediately. Only the dragged element's tiles are overlaid with the green ghost at the cursor's tile-aligned position (no whole-layer fade - co-located elements stay untouched). Ghost renders red if any tile would land out of bounds. Mouseup commits the move, or snaps back if out of bounds. Other elements are inert during a drag.
- Right-click an element: a sub-menu offers Move back, Move front, Duplicate, Edit tiles layers and Delete. The sub-menu closes when a drag begins or when clicking outside the menu.
- Move back / Move front: swaps this element's sort key with its previous/next neighbour in `mapElements.elements`, moves it to that slot and re-runs the sort, so the element's layers end up earlier (further behind) or later (closer / on top). Useful for tweaking the 2.5D paint order when the automatic bottom-row sort isn't what you want.
- Duplicate (placing mode, not instant): right-click -> Duplicate -> a ghost (the source element's tiles, shifted to the cursor) follows the mouse. Click on the canvas to place at the current tile position. Press **Escape** OR click the toolbar's red **Cancel duplication** button to abort. The ghost renders red when out-of-bounds (cannot place there). On commit, the duplicate is a new VERSION of the same source instance: the next free version number is fused onto the elementKey and the source's index suffix is kept (`tree-001` -> `tree1-001`, then `tree2-001`).
- Delete: confirmation modal -> removes every tile of every layer of that element. The cleared layer is also pruned from `mapJson.layers` if it becomes all zeros, so no empty layers persist. Drags blocked while the modal is open.
- Resize Map: opens a panel with a 3x3 anchor picker, `Remove horizontal` and `Remove vertical` number inputs, an `Apply resize` button and a `Force resize` button (hidden until a resize is blocked). The anchor defaults to `center`. `Apply resize` POSTs to the `resize-map` endpoint (the shrink is done server-side, the client never re-stamps tiles). If any element would fall outside the new bounds, the resize is blocked and the offending instance IDs are surfaced in a `.resize-error` paragraph, together with the `Force resize` button that crops the map anyway (the outside tiles are removed).
- Reset: toolbar button. Restores the LAST LOADED state - the in-memory snapshot is refreshed on every `editor.load()` (initial load AND after a backup restore via the Backups panel). Shows a confirmation dialog before discarding changes.
- Zoom controls: at the right edge of the toolbar (`-` button, `<percent>%` label, `+` button). Range 25%-400% in 25% steps. Implemented by setting `canvas.style.width`/`canvas.style.height` (NOT a CSS transform). The canvas sits inside a `.editor-canvas-scroll` wrapper with `overflow: auto` (the wizard's own `.map-canvas-container` also has `overflow: auto`), so scrollbars show when the scaled canvas exceeds the wrapper. `canvasToTile()` uses `getBoundingClientRect().width` so click-to-tile coords stay correct at every zoom level.
- Ctrl + mouse wheel over the canvas: `EditorUi.handleZoomWheel()` (bound on `.editor-canvas-scroll` with
`{passive: false}`) intercepts the browser zoom gesture through `adminFunctions.blockCtrlWheelZoom(wheelEvent)` and
routes it to `zoomBy()` with `+/- zoomStep`, so the wheel drives the MAP zoom and stays clamped to the same
25%-400% range as the toolbar buttons. The browser page zoom never fires over the editor. Ctrl + `+` / `=` / `-`
also zoom, and Ctrl + `0` resets to 100% (`EditorUi.handleZoomKeys()`). Every other admin map canvas (`.mapCanvas`,
used by the map selection, the object tile picker and the room starting point picker) has no zoom of its own, so
`AdminClientMaps.bindMapCanvas()` (`theme/admin/js/reldens-admin-client-maps.js`) binds `adminFunctions.blockCtrlWheelZoom(wheelEvent)` per canvas (also
`{passive: false}`), which only calls `preventDefault()` on Ctrl + wheel to stop the page zooming while the pointer
is over a map.
- Save button flash: shows "Saved" or "Save failed" briefly (1.5s) after click; timer cancels and resets if the user clicks again.
- Dirty indicator: orange "Unsaved changes" text shown whenever any mutation happens; cleared after a successful save or after Reset.
- Cancel duplication button: hidden by default, shown only while the duplicator is in placing mode.

### Saving and rolling back

- Save: the client POSTs ONLY the element record (`mapElements`) plus the moved spots (`mapSpots: {spots: mover.collectMovedSpots()}`), never the full map - the server already has the map on disk, so re-uploading it (multi-MB) is both wasteful and hits the request body limit. The server reads the live map (`generate-data/generated/{mapName}.json`, seeded from the runtime copy for room context), rebuilds its element layers from the record via `@reldens/tile-map-generator`'s `ElementsToLayersBuilder`, and writes the rebuilt map plus the record. From the room entry point, the runtime copies in `theme/default/assets/maps/` and `dist/assets/maps/` are then overwritten too (without backups - they are always reproducible from the source-of-truth). Only after the live files are written, a timestamped backup pair of the SAVED state (`{mapName}-{YYYY-MM-DD-HH-mm-ss}-back.json` plus the matching elements record) is written to `generate-data/generated/backups/`, so every save adds one restorable version to the Backups panel. The order in `MapsElementsEditorSubscriber.handleSaveMapEdit()`:

```js
if(!FileHandler.writeFile(livePath, sc.toJsonString(mapJson))){
    Logger.error('Could not write map JSON.', mapName);
    return res.status(500).json({error: 'mapWriteError'});
}
FileHandler.writeFile(this.backupArchive.path('liveElements', mapName), sc.toJsonString(mapElements));
this.publishIfRoomContext(req.body, mapName);
let backupInfo = this.backupArchive.writeBackupPair(mapName);
```

- Game server reboot: required for in-game pickup after saving from the room entry point (same constraint as map regeneration).
- Initial backup: auto-created on `editor.load()`. The first time the editor opens a map, if there are no existing backups, the server writes the first pair via `backupArchive.writeBackupPair(mapName)` (`handleEnsureInitialBackup()`). So the oldest backup always holds the state before the first editor save and works as a roll-back path even on a map that has never been saved through the editor.
- Backups panel: `hidden` by default and toggled via the Backups toolbar button (no longer "collapsed"). Lists existing backups newest-first. Each row uses `editor.ui.buildButton()` for Reload and Delete (removes the backup pair). Reload restores the chosen backup by copying its pair over the live map and record; NO pre-restore backup is written (`handleRestoreBackup()` only calls `backupArchive.restore()`), so unsaved changes are discarded and the live state is only recoverable when it matches a listed backup, which is the case right after an editor save or resize since both write their own pair. The panel is `width: fit-content`, `max-height: 11rem`, `overflow-y: auto` so up to ~3 rows show with vertical scroll.

### Legacy maps

If a room has no elements record on disk, the editor falls back to the server-side `build-elements-from-layers` endpoint, which parses layer names. Two forms are recognised: the FUSED `{elementName}{index}-{layerType}` (e.g. `tree0-collisions`), which is what the generator emits, and the standalone `{elementName}-{index}-{layerType}`. Only elements the detector recognises are interactive; anything else renders but cannot be moved / duplicated / deleted.

## Implementer reference

### Files

Server:

- `lib/admin/server/map-elements-builder.js`: Reldens wrapper that adds Reldens metadata (schemaVersion, mapName, mapFileName, tilesetSessionId, compositeFile, generatedBy, generatedAt, tile/map dims) and owns the persistence filename convention. Exposes `build(props)` (runs `ElementsFromLayersLoader.load` then stamps the metadata) and `elementsFileName(mapName)`. The raw map<->record transforms live in the package - `ElementsFromLayersLoader` (map -> record) and `ElementsToLayersBuilder` (record -> map); callers that only need a transform use those package classes directly instead of a Reldens pass-through.
- `lib/admin/server/map-elements-backup-archive.js`: owns the backups folder; writes/lists/restores/deletes backup pairs. `writeBackupPair(mapName)` copies the current live map and record into a new timestamped pair; the editor calls it from `save-map-edit` and `resize-map` (`MapResizePersister`), both AFTER the live files are written, and from `ensure-initial-backup` (on first editor open). `restore(mapName, backupTimestamp)` only copies the chosen pair over the live files, it writes no backup.
- Rooms `customData` is NOT written by the import flow (the former `lib/admin/server/map-elements-custom-data-writer.js` was removed): both the elements file and the tileset session are resolved by name convention. `RoomsEntitySubscriber.resolveMapElementsFile` still reads a `mapElementsFile` value from `customData` if a user set one manually, then falls back to `{mapName}-room-map-elements.json`.
- `lib/admin/server/map-elements-records-emitter.js`: emits the elements record file at generation time by walking the wizard runner output (per main map, per multi-map, per sub-map). Every emit path runs the generated map through `mapJsonForRecords(generatedMap, generator)` which picks `generator.preMergeLayers` when present and then routes the layers through `LayerComponentSplitter.splitMapLayers()` (imported from `@reldens/tile-map-generator`).
- `@reldens/tile-map-generator` -> `LayerComponentSplitter` (package file `lib/map/layer-component-splitter.js`): groups element layers by source `instanceId`; finds connected components in the UNION of all layers per instance (so `tree-001-base` and `tree-001-collisions` components line up spatially); each component emits one renamed layer per source layer using a globally unique counter PER elementKey base. End result: spatially distinct placements that were merged into a single shared layer come back out as one record per instance (`tree-1`, `tree-2`, ...) with no instanceId collisions across element groups. KNOWN LIMITATION: instances whose tiles are spatially TOUCHING (sharing an edge under 4-connectivity flood-fill) are treated as one component. Most placements don't touch in practice; this is an edge case.
- `@reldens/tile-map-generator` -> `ElementsToLayersBuilder` (package file `lib/map/elements-to-layers-builder.js`): the inverse of `ElementsFromLayersLoader`. `apply(mapJson, mapElements)` keeps the static (non-element) layers in place and rebuilds the element layers from the record's per-instance tiles, in record (Y-sorted) order; element layers are identified with the loader's `shouldSkipLayer` + `elementLayerName.parse`. With NO `autoMergeLayersByKeys` it emits the layers un-merged (one per instance, original order); with keys it runs `mergeElementLayers` - a single order-preserving pass (`placeLayer` -> `findMergeTarget`/`highestOverlap`/`canMergeInto`/`absorbLayer`, then `nameMergedLayers`) that merges each layer into the lowest non-overlapping same-type layer above anything it overlaps, spilling to `merge-{type}-2`/`-3` only on a real tile overlap; spots are merged separately by `mergeSpotLayers`. Its `constructor(props)` holds the `autoMergeLayersByKeys` and an `elementsLoader` instance. The save route uses it WITHOUT keys (generate-data stays un-merged); `PublishedMapMerger` uses it WITH the config keys for the runtime copies. Covered by the `@reldens/tile-map-generator` package test `tests/test-elements-to-layers-builder.js` (incl. the `five-trees` and `five-houses` fixture tests).
- `lib/admin/server/subscribers/maps-elements-editor-subscriber.js`: hosts the 8 admin routes (see below); instantiates `ElementsFromLayersLoader` and `ElementsToLayersBuilder` directly for the load/save transforms.
- `lib/admin/server/subscribers/maps-wizard-subscriber.js`: instantiates `MapElementsRecordsEmitter`; invokes the emitter after `MapsWizardRunner.run()` succeeds.

Client (`theme/admin/js/maps-elements-editor/`):

- `maps-elements-editor.js`: `MapsElementsEditor` top-level controller. Idempotent `attachEventListeners()` + `dispose()` (called by the launcher when re-launching on the same canvas). `requestRender()` coalesces draw calls via `requestAnimationFrame` (`renderScheduled` flag). `afterMutation()` runs `zOrderSorter.sort()`, rebuilds the mover tile index, marks the painter base cache dirty (`painter.baseDirty = true`), and requests a render. `canvasToTile()` reads `canvas.getBoundingClientRect()` on every call. Owns `save()`, `loadElements()` and `loadSpots()` directly (no longer delegated to `EditorSave` / `ElementsLoader` helpers); `load()` fetches the map, the element record, then the spots record (`build-spots-from-layers`). `load()` and every save refresh the backups list, and `refreshBackupsList()` reports `backupsPanel.isUnpublished()` through the `onPublishedState` callback option (used by the launcher's unpublished badge). Delegates UI to `this.ui = new EditorUi(this)`, confirmation dialogs to `this.confirmations = new EditorConfirmations(this)`, the per-layer tiles editor to `this.tilesLayerEditor = new ElementTilesLayerEditor(this)`, reset/snapshot to `this.resetController = new EditorResetController(this)`, and layer ordering to `this.zOrderSorter = new ElementZOrderSorter(this)`.
- `editor-confirmations.js`: `EditorConfirmations`. Owns every `adminFunctions.showConfirmDialog` flow: `confirmDeleteElement()`, `confirmReload()`, `confirmDeleteBackup()`, `handleSaveClick()` (shows the save confirmation for `room` context - "the map will be overwritten, and a server restart is required to publish the updates" - before `editor.performSave()`; wizard context saves directly) and `saveConfirmOptions()` (reused by the resizer).
- `element-tiles-layer-editor.js` + `element-tiles-layer-canvas.js`: the "Edit tiles layers" modal for a single element, opened from the context menu.
- `map-elements-canvas-painter.js`: canvas rendering with an offscreen base cache. `ensureBaseCache(mapJson)` repaints the full multi-layer base into an offscreen canvas only when `baseDirty` is set; every other frame is a single `drawImage(baseCanvas, 0, 0)` blit + the hover/drag/duplicate overlays. `ensureCanvasSize(mapJson)` only re-sizes the live canvas when the map width × tilewidth or height × tileheight changes (no per-frame `canvas.width = ...` reset). `ensureTilesetLut(mapJson)` precomputes `columns / spacing / margin / tileWidth / tileHeight` once per resize so the per-cell math doesn't repeat the columns formula. The painter is reused (single instance on the editor, not `new` on every render). Tileset column formula: `Math.floor((imagewidth - 2 * margin + spacing) / (tilewidth + spacing))`. There is no `markBaseDirty()` method: callers set `painter.baseDirty = true` directly (`editor.load()`, `editor.afterMutation()`, `EditorResetController.restore()`, and `ensureCanvasSize()` itself).
- `element-z-order-sorter.js`: `ElementZOrderSorter`. After every mutation, walks `mapElements.elements`, computes each element's sort key (`bounds.row + bounds.height`, plus `element.zOrderOffset` when the context menu's Move back / Move front set one), and reorders the element-owned entries inside `mapJson.layers` so element layers with a SMALLER bottom row render earlier and LARGER bottom row render later (2.5D painter's algorithm: bottom row = on top). Non-element layers (e.g. ground, borders) keep their original positions; only the element-layer slots are sorted among themselves. It also sorts `mapElements.elements` by that same bottom row, so the Y order is persisted in the saved record; the server then rebuilds the map's element layers in that record order via `ElementsToLayersBuilder` (the client no longer merges layers or sends the map). `editor.load()` runs the sort once after `explode`, so the saved map's element layer order matches the on-screen 2.5D order across save/reload. Also exposes `moveElement(instanceId, direction)` for the context-menu Move back (-1) / Move front (+1) buttons - it swaps the sort keys (via `zOrderOffset`) between the element and its neighbour in `mapElements.elements`, splices the element into the neighbour's slot and re-runs `sort()`; it never touches `mapJson.layers` directly.
- `element-mover.js`: drag/move logic over ENTRIES - `entries()` returns the map spots (`editor.mapSpots.spots`) followed by the elements, so spots are draggable too; `isSpot(entry)` tells them apart (spots get no context menu) and `collectMovedSpots()` returns the spots flagged `moved` for the save payload. Owns a `tileIndex` (`Map<"col,row" -> instanceId>`) built by `buildTileIndex()` for O(1) `findEntryAt(col, row)`. `editor.afterMutation()` rebuilds it after drag-commit / delete / duplicate-commit / resize-apply. `translateEntry(entry, deltaCol, deltaRow)` moves every layer of the entry and updates its `bounds`. `translateLayer` no longer rebuilds the whole layer from scratch - it clears OLD positions then stamps NEW positions in-place (preserves co-located other elements). `anyTileOutOfBounds(element, deltaCol, deltaRow)` now uses the cached `element.bounds` rectangle (4 comparisons) instead of iterating every tile of every layer. `findContainingMapLayer(elementLayer, mapWidth)` does a name-match first, then falls back to `findMapLayerContainingTile(tile, mapWidth)` (matches by `layer.data[row*width+col] === tile.gid`) - handles the case where records have per-instance split names but the actual mapJson has a merged layer name.
- `element-duplicator.js`: placing-mode state machine with `placingState`. Methods: `isPlacing()`, `startPlacing(instanceId)`, `updatePlacing(col, row)`, `confirmPlacing()`, `cancelPlacing()`, `anyTileOutOfBounds(source, ghostCol, ghostRow)` (bounds-rect check against `mapJson.width`/`height` - no per-tile iteration), `makeCopy(...)`, `shiftAndStamp(...)`. Bounds-checked before commit. After `confirmPlacing()`, `afterMutation()` -> `zOrderSorter.sort()` re-positions the new element's layers by its bottom row.
- `element-deleter.js`: tile removal across layers, element removal from the record. `clearLayerTilesAndPruneIfEmpty(elementLayer)` clears the tiles AND splices the layer out of `mapJson.layers` if its data becomes all-zero (no zombie empty layers in saved JSON). Layer lookup uses the same name-or-tile-position fallback (`findContainingMapLayerIndex` / `findMapLayerIndexContainingTile`).
- `map-layers-normalizer.js`: `MapLayersNormalizer`. `explode(mapJson, mapElements)` (called by `editor.load()`) splits merged layers into per-instance dedicated layers using the record's per-element tile lists (so a freshly-loaded merged map becomes editable per-instance) and prunes empty layers. The former `mergeForSave` was removed: the save now sends only the record and the server rebuilds the map via `ElementsToLayersBuilder`.
- `map-resizer.js`: builds the resize panel, holds the anchor / remove-amounts state, paints the removal preview bands and POSTs `{mapName, sessionId, context, anchor, removeHorizontal, removeVertical, force}` to `api/resize-map` (the shrink itself is server-side; there is no client-side border re-stamp). Anchor cells now carry the `resize-anchor-picker-cell` class so the container CSS can style them without a bare `button` rule.
- `editor-context-menu.js`: right-click menu. Appended to `editor.ui.container` and styled by the `.element-context-menu` rules nested inside `.maps-elements-editor` in `theme/admin/css/container-maps-elements-editor.css`. Menu rows: Move back, Move front, Duplicate, Edit tiles layers, Delete (in that order). `onMove(direction)` calls `editor.zOrderSorter.moveElement(target, direction)`, then `markDirty()` + `afterMutation()`. `outsideClickHandler` closes the menu on document mousedown outside it. `clampToViewport()` repositions if the rect exceeds the window.
- `editor-backups-panel.js`: list/reload/delete backups - delegates HTTP to `EditorJsonFetcher`. Backup rows call `this.editor.ui.buildButton(...)` for Reload / Delete (no more `EditorButtonFactory`). The row label `<span>` carries the `backups-panel-row-label` class so the container CSS can target it without a bare `span` rule. `list()` also stores `publishedTimestamp` from the list-backups response; the matching row gets a `backups-panel-row-published` "Published" tag, and `isUnpublished()` returns true when the newest backup is not the published one.
- `editor-json-fetcher.js`: `EditorJsonFetcher` instance class with `fetch(url, options)` and `post(url, body)` methods. Try/catch + HTTP status guard + `lastError`. `MapsElementsEditor` and `EditorBackupsPanel` each own one.
- `editor-ui.js`: `EditorUi` class. Owns the toolbar / backups panel / resize panel / canvas-scroll wrapper DOM. Exposes `buildButton(label, extraClass, handler)` (the former `EditorButtonFactory.create` logic, now a method on the UI so callers do `this.editor.ui.buildButton(...)`), `refreshDirty(isDirty)`, `refreshCancelDuplicate(isPlacing)`, `flashSaveButton(success)`, `toggleBackupsPanel()`, `toggleResizePanel()`, `applyZoom()`, `zoomBy(delta)`, `formatZoom()`, `handleZoomWheel(wheelEvent)`, `handleZoomKeys(keyEvent)` and `closeOtherPanels(keepPanelEl)` / `isPanelOpen(panelEl, keepPanelEl)` (every toolbar button closes the other panel first). Zoom state: `zoomLevel`, `zoomMin = 0.25`, `zoomMax = 4`, `zoomStep = 0.25`, `zoomKeys = ['+', '=', '-', '0']` (Ctrl + key zoom, Ctrl + `0` resets to 100%).
- `editor-reset-controller.js`: `EditorResetController` class. Owns the in-memory `JSON.stringify` snapshot of the last loaded `mapJson` + `mapElements` + `mapSpots`. Methods: `captureSnapshot()`, `restore()` (also sets `editor.painter.baseDirty = true`), `confirmRestore()`, `ensureInitialBackup()` (POSTs to the ensure-initial-backup endpoint).

Client (`theme/admin/js/`):

- `admin-map-elements-editor-launcher.js`: `AdminMapElementsEditorLauncher`. Bound from `AdminClientMaps` on `.edit-elements-btn` (and separately on the rooms entity `.edit-map-elements-entity-btn`). Each click is a TOGGLE: when the button already holds an editor it closes it (`button.editorInstance.dispose()` plus `reattachExternalListeners()`, which restores the modal `click` listener on the canvas); otherwise it opens one. On open it CLONES the canvas via `detachExternalListeners(canvas)` to drop the modal `click` listener that `adminFunctions.activateModalElements()` (`theme/admin/js/admin-functions.js`) attached at page load, then instantiates `MapsElementsEditor` on the clone. The tileset image gets both `onload` (creates the editor and calls `editor.load()`) and `onerror` (sets `tileset.dataset.loadError = '1'`). For the rooms entity view it also creates a `map-unpublished-badge` span next to the edit button ("Unpublished - server restart required to publish"), fetched on page load from list-backups and kept in sync by the editor via the `onPublishedState` option. DOM insertion uses plain methods only (`appendChild`, `after`, `before`, `replaceChild`; `EditorUi` uses `insertBefore`), per GameDom practices.
- `element-name-suffix.js`: shared next-suffix helper used by the tileset editor's namer and the duplicator.

Server route paths (all prefixed with `/reldens-admin`):

- `POST /reldens-admin/maps-elements-editor/api/save-map-edit` - body `{ mapName, sessionId, context, mapElements, mapSpots }` (the element record plus the moved spots; the map is NOT uploaded). Reads the live map from disk (seeded from the runtime copy for room context), rebuilds its element layers from the record via `ElementsToLayersBuilder.apply`, writes the rebuilt map + the record, syncs runtime copies for `context: 'room'`, and only then writes a backup pair of the saved state to `generate-data/generated/backups/`.
- `GET /reldens-admin/maps-elements-editor/api/list-backups?mapName=X` - returns `{ backups: [{ timestamp, mapJsonPath, elementsFilePath, sizeBytes }], publishedTimestamp }` newest-first. `publishedTimestamp` is the newest backup whose timestamp is at or before the subscriber's `serverStartTime` (captured at construction): that backup pair matches the map version the running server loaded, i.e. the PUBLISHED version. A newer backup than `publishedTimestamp` means the live files changed after start and a restart is required to publish.
- `POST /reldens-admin/maps-elements-editor/api/restore-backup` - body `{ mapName, backupTimestamp, context }`. Copies the chosen pair over the live map and record through `backupArchive.restore()`; no pre-restore backup is written. Room context re-copies to runtime folders.
- `POST /reldens-admin/maps-elements-editor/api/delete-backup` - body `{ mapName, backupTimestamp, context }`. Removes the chosen pair from the backups folder.
- `GET /reldens-admin/maps-elements-editor/api/build-elements-from-layers?mapName=X` - returns `{ mapElements: {...}, warnings: [...] }` for the legacy-map fallback.
- `GET /reldens-admin/maps-elements-editor/api/build-spots-from-layers?mapName=X` - returns `{ mapSpots: {...} }`, the draggable spot entries; handled by `MapSpotsFromLayersReader`. Called by `editor.loadSpots()` on every `load()`.
- `POST /reldens-admin/maps-elements-editor/api/resize-map` - body `{ mapName, sessionId, context, anchor, removeHorizontal, removeVertical, force }`. Handled by `MapResizePersister`; crops the map server-side and republishes for `context: 'room'`.
- `POST /reldens-admin/maps-elements-editor/api/ensure-initial-backup` - body `{ mapName, context }`. If `backupArchive.listBackups(mapName)` is empty, calls `backupArchive.writeBackupPair(mapName)` to create an initial backup. Returns `{success, created, timestamp?, existingCount?}`. Called by `EditorResetController.ensureInitialBackup()` on every `editor.load()`.

### Sidecar schema

`generate-data/generated/{mapName}-room-map-elements.json`:

```
{
  "schemaVersion": 1,
  "mapName": "town-001",
  "mapFileName": "town-001.json",
  "tilesetSessionId": "2026-05-28-12-34-56-my-town",
  "compositeFile": "composite.json",
  "generatedAt": "...",
  "generatedBy": "elements-composite-loader",
  "tileWidth": 32,
  "tileHeight": 32,
  "mapWidth": 60,
  "mapHeight": 40,
  "elements": [
    {
      "instanceId": "tree-001",
      "elementKey": "tree",
      "index": 1,
      "bounds": { "col": 12, "row": 7, "width": 2, "height": 3 },
      "layers": [
        { "name": "tree-001-below-player", "type": "below-player", "tiles": [{ "col": 12, "row": 7, "gid": 158 }] },
        { "name": "tree-001-collisions", "type": "collisions", "tiles": [{ "col": 12, "row": 9, "gid": 168 }] }
      ]
    }
  ]
}
```

### Records emission (generation time)

The records file (one per generated map) is produced by `MapElementsRecordsEmitter.emitForRunner()` after `MapsWizardRunner.run()` finishes:

1. `MapLayersComposer.generateLayersList()` (in `@reldens/tile-map-generator`, called from `RandomMapGenerator.generate()` as `this.mapLayersComposer.generateLayersList()`) snapshots `this.generator.preMergeLayers = sc.deepJsonClone(layers)` BEFORE `mergeLayersByNameSubstring` runs. The runtime map keeps the smaller merged layer set; the snapshot preserves per-source-element data for the records emitter.
2. `MapElementsRecordsEmitter.mapJsonForRecords(generatedMap, generator)` picks `generator.preMergeLayers` if present (otherwise `generatedMap.layers`) and runs the result through `LayerComponentSplitter.splitMapLayers(layers, mapWidth, mapHeight)`. All three emit paths (`emitMain`, `emitMultiMaps`, `emitSubMaps`) go through it.
3. `MapElementsBuilder.build({mapJson, ...})` then parses the split layers into elements via `ElementsFromLayersLoader` and writes `{mapName}-room-map-elements.json`.

Practical effect: records files contain one element record per spatially distinct instance (e.g. five separate `tree-1` / `tree-2` / ... / `tree-5` records instead of one grouped `tree-001`).

### Priority chain (editor load)

`MapsElementsEditor.loadElements(mapName, mapElementsFile)` (inlined into the main editor; no longer a separate `ElementsLoader` class):

1. If `mapElementsFile` is supplied, try `/reldens-admin/generated/{mapElementsFile}`. If a record JSON is returned, use it.
2. Otherwise, call `GET /reldens-admin/maps-elements-editor/api/build-elements-from-layers?mapName=X` (the subscriber runs `@reldens/tile-map-generator`'s `ElementsFromLayersLoader.load()` directly on the live map).
3. If neither works, the editor refuses to load.

### Folder layout

- Source-of-truth: `generate-data/generated/{mapName}.json` and `generate-data/generated/{mapName}-room-map-elements.json`. The elements record lives ONLY in the generated folder and is always read from there (`/reldens-admin/generated/`); it is NEVER copied to the theme/dist runtime folders - those hold game-ready assets only.
- Backups: `generate-data/generated/backups/{mapName}-{YYYY-MM-DD-HH-mm-ss}-back.json` and `{mapName}-{YYYY-MM-DD-HH-mm-ss}-back-room-map-elements.json`.
- Runtime: `theme/default/assets/maps/{mapName}.json` and `dist/assets/maps/{mapName}.json`. Not backed up; always reproducible.
- Pre-extrusion tileset image backups (import flow): `generate-data/generated/original-map-images/{image}-original.png`. Written by `MapImageExtruder.copyExtrudedFiles`, read back as the extruder input, removed by `MapsImporter.removeImportedMapFromGenerated` when `keepGeneratedForEditing` is off.

### Editor script include

The editor's script tags live in a single template at `theme/admin/templates/maps-elements-editor-scripts.html`, registered in `lib/admin/server/templates-list.js` as `mapsElementsEditorScripts: 'maps-elements-editor-scripts.html'`. It is NOT a Mustache partial - there is no `{{> }}` syntax and no partials map. `TemplateEngine.render(content, params)` is the plain two-argument Mustache wrapper, and the admin `renderCallback` is `(content, params) => themeManager.templateEngine.render(content, params)`.

The loaded content is passed as a Mustache variable. Both consumer templates declare the slot at the end of their markup:

```html
{{&mapsElementsEditorScripts}}
```

`AdminTemplatesLoader.fetchAdminFilesContents(themeManager.adminTemplates)` loads every registered template (including `mapsElementsEditorScripts`) into `adminFilesContents`. From there the variable is supplied at each consumer's render point - both reldens-owned, so no `@reldens/cms` edit is needed:

- `maps-wizard-maps-selection.html` is rendered per request by `MapsWizardSubscriber.mapsWizardMapsSelection`, which controls the render `data`. It sets `data.mapsElementsEditorScripts = sc.get(adminManager.adminFilesContents, 'mapsElementsEditorScripts', '')` before rendering, so the variable resolves at render time.
- `sections/view/rooms.html` is the entity view section, pre-rendered once at setup by `ContentsBuilder.buildEntitiesContents` with only `{id, entitySerializedData}` kept literal (any other variable is emptied during that render). So `MapsElementsEditorSubscriber.injectScriptsVariableIntoRoomsSection` fills the slot in `adminManager.adminFilesContents.sections.view.rooms` with the loaded scripts content before that render. The subscriber is constructed inside `reldens.beforeSetupAdminManager` (`lib/admin/server/plugin.js`), which runs before `AdminManager.setupAdmin` calls `buildEntitiesContents`, and the fill is synchronous so it always completes first.

To include the scripts in another template: add `{{&mapsElementsEditorScripts}}` to it and supply the variable in whatever code renders it (for a CMS-rendered entity section, fill the slot on `adminFilesContents.sections...` before setup, as the editor subscriber does for rooms). The old static `partials`/`partialsDir`/`setPartialsDir`/`loadPartials` infrastructure on `TemplateEngine` was removed, and no Mustache `{{> }}` partials are used anywhere in the admin.

### Logging

`Logger.info` on successful save / restore / delete / initial backup write. `Logger.warning` when layer-name detection is used. `Logger.error` on validation or write failures. Never log full payloads.
