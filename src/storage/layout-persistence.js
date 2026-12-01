/*
 * Layout persistence against backend storage, localStorage, and YAML/card config.
 *
 * It decides where layout snapshots are saved or recovered from, queues autosave safely, and keeps
 * backend/local fallback behavior consistent.
 */

import { configFingerprint } from './storage-mode.js';

export function normalizeBackendStorageKeys(response) {
  const values = Array.isArray(response)
    ? response
    : (Array.isArray(response?.keys) ? response.keys : null);
  if (!values) return null;
  return new Set(values.map((value) => String(value || '').trim()).filter(Boolean));
}

const DDC_MERGE_MISSING = Symbol('ddc-merge-missing');

function ddcStorageKeyFromCard(card = {}) {
  return String(
    card?.storage_key
    ?? card?.storageKey
    ?? card?.options?.storage_key
    ?? card?.options?.storageKey
    ?? ''
  ).trim();
}

export function collectDdcCardStorageLocations(lovelaceConfig = {}) {
  const locations = [];
  const views = Array.isArray(lovelaceConfig?.views) ? lovelaceConfig.views : [];
  const visit = (value, viewIndex, path = [], seen = new Set()) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (String(value.type || '').toLowerCase() === 'custom:drag-and-drop-card') {
      locations.push({ viewIndex, path: [...path], card: value });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((child, index) => visit(child, viewIndex, path.concat(index), seen));
      return;
    }
    Object.entries(value).forEach(([key, child]) => {
      if (child && typeof child === 'object') visit(child, viewIndex, path.concat(key), seen);
    });
  };
  views.forEach((view, viewIndex) => visit(view, viewIndex, ['views', viewIndex]));
  return locations;
}

export function resolveDdcCardStorageLocation(lovelaceConfig = {}, {
  id = '',
  storageKey = '',
  currentView = null,
  sourceConfig = null,
} = {}) {
  const locations = collectDdcCardStorageLocations(lovelaceConfig);
  const wantedId = String(id || '').trim();
  const wantedStorageKey = String(storageKey || '').trim();
  const chooseUnique = (candidates) => candidates.length === 1 ? candidates[0] : null;

  if (wantedId) {
    const exactId = locations.filter((location) => String(location.card?.id || '').trim() === wantedId);
    const match = chooseUnique(exactId);
    if (match) return match;
  }
  if (wantedStorageKey) {
    const exactKey = locations.filter((location) => ddcStorageKeyFromCard(location.card) === wantedStorageKey);
    const match = chooseUnique(exactKey);
    if (match) return match;
  }
  if (sourceConfig && typeof sourceConfig === 'object') {
    const exactConfig = locations.filter((location) => dashboardValuesEqual(location.card, sourceConfig));
    const match = chooseUnique(exactConfig);
    if (match) return match;
  }
  const viewIndex = Number(currentView);
  if (Number.isInteger(viewIndex) && viewIndex >= 0) {
    const inCurrentView = locations.filter((location) => location.viewIndex === viewIndex);
    const match = chooseUnique(inCurrentView);
    if (match) return match;
  }
  return chooseUnique(locations);
}

function isPlainDashboardObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cloneDashboardValue(value) {
  if (value === DDC_MERGE_MISSING) return DDC_MERGE_MISSING;
  if (value === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function dashboardValuesEqual(left, right) {
  if (left === right) return true;
  if (left === DDC_MERGE_MISSING || right === DDC_MERGE_MISSING) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => dashboardValuesEqual(value, right[index]));
  }
  if (isPlainDashboardObject(left) || isPlainDashboardObject(right)) {
    if (!isPlainDashboardObject(left) || !isPlainDashboardObject(right)) return false;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key) => (
      Object.prototype.hasOwnProperty.call(right, key)
      && dashboardValuesEqual(left[key], right[key])
    ));
  }
  return false;
}

function canMergeArrayById(...arrays) {
  const values = arrays.flatMap((value) => (Array.isArray(value) ? value : []));
  return values.length > 0 && values.every((entry) => (
    isPlainDashboardObject(entry)
    && entry.id !== undefined
    && entry.id !== null
    && String(entry.id).trim() !== ''
  ));
}

function mergeDashboardSyncValue(base, local, remote) {
  if (dashboardValuesEqual(local, base)) return cloneDashboardValue(remote);
  if (dashboardValuesEqual(remote, base)) return cloneDashboardValue(local);

  if (local === DDC_MERGE_MISSING) return DDC_MERGE_MISSING;
  if (remote === DDC_MERGE_MISSING) return cloneDashboardValue(local);

  if (isPlainDashboardObject(local) && isPlainDashboardObject(remote)) {
    const baseObject = isPlainDashboardObject(base) ? base : {};
    const keys = new Set([
      ...Object.keys(baseObject),
      ...Object.keys(remote),
      ...Object.keys(local),
    ]);
    const merged = {};
    for (const key of keys) {
      const next = mergeDashboardSyncValue(
        Object.prototype.hasOwnProperty.call(baseObject, key) ? baseObject[key] : DDC_MERGE_MISSING,
        Object.prototype.hasOwnProperty.call(local, key) ? local[key] : DDC_MERGE_MISSING,
        Object.prototype.hasOwnProperty.call(remote, key) ? remote[key] : DDC_MERGE_MISSING
      );
      if (next !== DDC_MERGE_MISSING) merged[key] = next;
    }
    return merged;
  }

  if (Array.isArray(local) && Array.isArray(remote) && canMergeArrayById(base, local, remote)) {
    const baseMap = new Map((Array.isArray(base) ? base : []).map((entry) => [String(entry.id), entry]));
    const localMap = new Map(local.map((entry) => [String(entry.id), entry]));
    const remoteMap = new Map(remote.map((entry) => [String(entry.id), entry]));
    const orderedIds = [
      ...local.map((entry) => String(entry.id)),
      ...remote.map((entry) => String(entry.id)).filter((id) => !localMap.has(id)),
    ];
    const merged = [];
    for (const id of orderedIds) {
      const next = mergeDashboardSyncValue(
        baseMap.has(id) ? baseMap.get(id) : DDC_MERGE_MISSING,
        localMap.has(id) ? localMap.get(id) : DDC_MERGE_MISSING,
        remoteMap.has(id) ? remoteMap.get(id) : DDC_MERGE_MISSING
      );
      if (next !== DDC_MERGE_MISSING) merged.push(next);
    }
    return merged;
  }

  // A true same-field conflict is resolved in favor of the editor that is currently saving.
  return cloneDashboardValue(local);
}

function withoutDashboardSyncMetadata(value) {
  const next = cloneDashboardValue(value && typeof value === 'object' ? value : {});
  for (const key of ['updated_at', 'updatedAt', 'saved_at', 'savedAt']) delete next[key];
  return next;
}

export function mergeDashboardSnapshots(base, local, remote, updatedAt = new Date().toISOString()) {
  const merged = mergeDashboardSyncValue(
    withoutDashboardSyncMetadata(base),
    withoutDashboardSyncMetadata(local),
    withoutDashboardSyncMetadata(remote)
  );
  const payload = isPlainDashboardObject(merged) ? merged : {};
  payload.version = Math.max(3, Number(payload.version) || 0);
  payload.updated_at = updatedAt;
  return payload;
}

const persistenceMethods = {
  _pendingDashboardReplacementKey_(key = this.storageKey) {
    return `ddc_pending_replace_${key || 'default'}`;
  },

  _hasPendingDashboardReplacement_(key = this.storageKey) {
    try { return localStorage.getItem(this._pendingDashboardReplacementKey_(key)) === '1'; } catch { return false; }
  },

  _markPendingDashboardReplacement_(key = this.storageKey) {
    try { localStorage.setItem(this._pendingDashboardReplacementKey_(key), '1'); } catch {}
  },

  _clearPendingDashboardReplacement_(key = this.storageKey) {
    try { localStorage.removeItem(this._pendingDashboardReplacementKey_(key)); } catch {}
  },

  // ---------------- Dashboard URL helpers ----------------
  _getCurrentDashboardUrlPath_() {
    // e.g. "/", "/lovelace/0", "/myboard/0", "/lovelace-myboard/0"
    const path = (window.location.pathname || "/").replace(/^\/+/, "");
    const first = path.split("/")[0] || "lovelace";

    // Primary dashboard uses "/lovelace"
    if (first === "lovelace") return null;

    // Additional dashboards: first segment is the url_path (works for "/myboard" and "/lovelace-myboard")
    return first;
  },

  _hasHassApi_() {
    return !!(this.hass && typeof this.hass.callApi === 'function');
  },

  _hasHassWebSocketApi_() {
    return !!(this.hass && typeof this.hass.callWS === 'function');
  },

  _captureStorageOperation_(key = this.storageKey) {
    let dashboardRoute = null;
    try { dashboardRoute = this._getCurrentDashboardUrlPath_?.() ?? null; } catch {}
    return {
      key: String(key || '').trim(),
      epoch: Number(this.__storageIdentityEpoch || 0) || 0,
      dashboardRoute,
    };
  },

  _isStorageOperationCurrent_(operation = null) {
    if (!operation) return false;
    let dashboardRoute = null;
    try { dashboardRoute = this._getCurrentDashboardUrlPath_?.() ?? null; } catch {}
    return String(this.storageKey || '').trim() === operation.key
      && (Number(this.__storageIdentityEpoch || 0) || 0) === operation.epoch
      && dashboardRoute === operation.dashboardRoute;
  },

  _lastSyncedDashboardPayloadFor_(key = this.storageKey) {
    const normalized = String(key || '').trim();
    return this.__lastSyncedDashboardStorageKey === normalized
      ? this.__lastSyncedDashboardPayload
      : null;
  },

  _recordLastSyncedDashboardPayload_(key, payload = null) {
    const normalized = String(key || '').trim();
    this.__lastSyncedDashboardStorageKey = normalized;
    this.__lastSyncedDashboardPayload = payload
      ? (this._cloneJson_?.(payload) || cloneDashboardValue(payload))
      : null;
  },

  _backendStorageInventoryKnown_() {
    return this.__backendStorageKeys instanceof Set;
  },

  _backendStorageHasKey_(key = this.storageKey) {
    const normalized = String(key || '').trim();
    return !!normalized
      && this.__backendStorageKeys instanceof Set
      && this.__backendStorageKeys.has(normalized);
  },

  _recordBackendLoadResult_(key, status) {
    this.__lastBackendLoadResult = {
      key: String(key || '').trim(),
      status: String(status || 'unknown'),
    };
  },

  _lastBackendLoadStatusFor_(key = this.storageKey) {
    const normalized = String(key || '').trim();
    return this.__lastBackendLoadResult?.key === normalized
      ? this.__lastBackendLoadResult.status
      : 'unknown';
  },

  _canInitializeBackendFromLocal_(key = this.storageKey) {
    const normalized = String(key || '').trim();
    if (!normalized || !this._backendOK || !this._backendStorageInventoryKnown_()) return false;
    return !this._backendStorageHasKey_(normalized)
      && this._lastBackendLoadStatusFor_(normalized) === 'missing';
  },

  // ---------------- Storage-mode persistence (Visual Editor path) ----------------

  // Ensure this card has a persistent id in its config (stored in Lovelace)
  async _ensureCardIdSeededInStorage_() {
    if (this.config?.id) return this.config.id;

    const storageOperation = this._captureStorageOperation_();

    const id = (crypto?.randomUUID ? crypto.randomUUID() : ("ddc_" + Math.random().toString(36).slice(2)));
    const url_path = storageOperation.dashboardRoute;
    const ll = await this.hass.callWS(url_path ? { type: "lovelace/config", url_path } : { type: "lovelace/config" });
    if (!this._isStorageOperationCurrent_(storageOperation)) {
      throw new Error('Dashboard changed while seeding the card id');
    }
    let currentView = null;
    try { currentView = this._getLovelace?.()?.current_view; } catch {}
    const hit = resolveDdcCardStorageLocation(ll, {
      storageKey: this.storageKey || this._config?.storage_key,
      currentView,
      sourceConfig: this.__lastSetConfigSource,
    });
    if (!hit) {
      throw new Error('Could not uniquely identify this Drag & Drop card in Lovelace storage');
    }
    const curr = this._getValueAtStoragePath_(ll, hit.path);
    this._setValueAtStoragePath_(ll, hit.path, { ...curr, id });
    await this.hass.callWS(
      url_path
        ? { type: "lovelace/config/save", url_path, config: ll }
        : { type: "lovelace/config/save", config: ll }
    );
    if (!this._isStorageOperationCurrent_(storageOperation)) return id;
    this.config = { ...(this.config || {}), id };
    this._config = { ...(this._config || {}), id };
    return id;
  },

  // Persist this._config back into the stored card (Storage dashboards)
  async _persistThisCardConfigToStorage_({ captureLive = true, configPatch = {}, checkForExternalChanges = false, beforeSave } = {}) {
    if (!this._hasHassWebSocketApi_()) return false;
    const storageOperation = this._captureStorageOperation_();
    if (captureLive) {
      try {
        this._persistCurrentResponsiveProfileToMemory_?.({ syncMembership: true });
        this._syncLiveCardConfigsIntoResponsiveLayouts_?.();
      } catch {}
    }
    const desktopCards = this._responsiveLayouts?.[this._getPrimaryResponsiveLayoutKey_?.()] || this._captureCurrentLayoutEntries_?.() || [];
    const responsiveLayouts = this._serializeResponsiveLayouts_
      ? this._cloneJson_(this._serializeResponsiveLayouts_(this._responsiveLayouts, desktopCards))
      : undefined;

    // A card created through Home Assistant's picker does not necessarily have
    // an id yet. Seed it as part of the same Lovelace transaction as the full
    // card config. Saving the id first used to recreate the card with its old
    // (often empty) config immediately before the imported dashboard was saved.
    const currentId = String(this.config?.id || this._config?.id || '').trim();
    const id = currentId || (crypto?.randomUUID
      ? crypto.randomUUID()
      : ("ddc_" + Math.random().toString(36).slice(2)));

    // Build what we want to merge (like Visual Editor does at top-level)
    const partial = {
      type: "custom:drag-and-drop-card",
      ...this._config,
      ...configPatch,
      id,
      cards: this._cloneJson_(desktopCards),
    };
    if (responsiveLayouts) partial.responsive_layouts = responsiveLayouts;

    const url_path = storageOperation.dashboardRoute;

    // LOAD
    const ll = await this.hass.callWS(url_path ? { type: "lovelace/config", url_path } : { type: "lovelace/config" });
    if (!this._isStorageOperationCurrent_(storageOperation)) {
      throw new Error('Dashboard changed while persisting card configuration');
    }

    // FIND our card by type + id (supports nesting)
    let currentView = null;
    try { currentView = this._getLovelace?.()?.current_view; } catch {}
    const hit = resolveDdcCardStorageLocation(ll, {
      id: currentId,
      storageKey: this.storageKey || this._config?.storage_key,
      currentView,
      sourceConfig: this.__lastSetConfigSource,
    });
    if (!hit) throw new Error("Card not found in Lovelace config");

    // MERGE + WRITE
    const currentCard = this._getValueAtStoragePath_(ll, hit.path);
    if ((checkForExternalChanges || this._getStorageMode_?.() === 'lovelace')
        && this.__lastSetConfigSource
        && configFingerprint(currentCard) !== configFingerprint(this.__lastSetConfigSource)) {
      throw new Error('This dashboard was changed elsewhere. Reload before saving to avoid replacing those changes.');
    }
    const merged = { ...currentCard, ...partial };
    this._setValueAtStoragePath_(ll, hit.path, merged);
    if (beforeSave) {
      await beforeSave();
      if (!this._isStorageOperationCurrent_(storageOperation)) throw new Error('Dashboard changed while preparing the storage switch.');
    }

    // SAVE (respect url_path)
    this.__pendingLovelaceSaveFingerprint = configFingerprint(merged);
    this.__pendingLovelaceSaveRoute = storageOperation.dashboardRoute;
    try { await this.hass.callWS(
      url_path
        ? { type: "lovelace/config/save", url_path, config: ll }
        : { type: "lovelace/config/save", config: ll }
    ); } finally { this.__pendingLovelaceSaveFingerprint = null; }
    if (!this._isStorageOperationCurrent_(storageOperation)) return true;

    // Apply locally
    this.config = this._cloneJson_?.(merged) || merged;
    this._config = this._cloneJson_?.(merged) || merged;
    this.__lastSetConfigSource = this._cloneJson_?.(merged) || merged;
    if (merged.storage_mode === 'lovelace' || configPatch.storage_mode) {
      this.__lastLovelaceSavedFingerprint = configFingerprint(merged);
      this.__lastLovelaceSavedRoute = storageOperation.dashboardRoute;
    }
    this.requestUpdate?.();
    return true;
  },

  _getValueAtStoragePath_(root, path = []) {
    return (path || []).reduce((value, segment) => value?.[segment], root);
  },

  _setValueAtStoragePath_(root, path = [], value) {
    if (!root || !Array.isArray(path) || !path.length) return false;
    let parent = root;
    for (let index = 0; index < path.length - 1; index += 1) {
      parent = parent?.[path[index]];
      if (!parent) return false;
    }
    parent[path[path.length - 1]] = value;
    return true;
  },

  // ---- Tree helpers (unchanged) ----
  _findThisCardPathRecursive_(llConfig, predicate) {
    const views = llConfig?.views || [];
    for (let vi = 0; vi < views.length; vi++) {
      const hit = this._findInCardTree_(views[vi], predicate);
      if (hit) return { viewIndex: vi, ...hit };
    }
    return null;
  },

  _findInCardTree_(node, predicate, parentPath = []) {
    const cards = node?.cards || [];
    for (let ci = 0; ci < cards.length; ci++) {
      const c = cards[ci];
      if (predicate(c)) return { cardIndex: ci, parentPath };
      if (c?.cards?.length) {
        const sub = this._findInCardTree_(c, predicate, parentPath.concat(ci));
        if (sub) return sub;
      }
    }
    return null;
  },

  _getCardByPath_(view, parentPath, cardIndex) {
    let container = view;
    for (const idx of (parentPath || [])) container = container.cards[idx];
    return container.cards[cardIndex];
  },

  _setCardByPath_(view, parentPath, cardIndex, value) {
    let container = view;
    for (const idx of (parentPath || [])) container = container.cards[idx];
    container.cards[cardIndex] = value;
  },

  _getLovelace() {
    // Walk up from this element through shadow roots
    let hop = 0, host = this;
    while (host && hop++ < 20) {
      const root = host.getRootNode?.();
      const rHost = root?.host;
      if (rHost?.tagName === 'HUI-ROOT') return rHost.lovelace;
      host = rHost || host.parentElement;
    }
    // Breadth-first fallback
    const seen = new Set(), q = [document];
    while (q.length) {
      const n = q.shift();
      if (!n || seen.has(n)) continue;
      seen.add(n);
      if (n.host?.tagName === 'HUI-ROOT') return n.host.lovelace;
      if (n.tagName === 'HUI-ROOT') return n.lovelace;
      if (n.shadowRoot) q.push(n.shadowRoot);
      if (n.children) for (const c of n.children) q.push(c);
    }
    return undefined;
  },

  _scanDdcCards(cfg) {
    const hits = []; // { view:number, path:string[], card:object }
    const push = (view, path, obj) => {
      if (obj?.type === 'custom:drag-and-drop-card') hits.push({ view, path: [...path], card: obj });
    };
    const visit = (node, viewIdx, path) => {
      if (!node) return;
      if (Array.isArray(node)) { node.forEach((n, i) => visit(n, viewIdx, path.concat(i))); return; }
      if (typeof node !== 'object') return;

      if ('type' in node) push(viewIdx, path, node);

      for (const [k, v] of Object.entries(node)) {
        if (k === 'views' && Array.isArray(v)) v.forEach((vv, i) => visit(vv, i, ['views', i]));
        else if (Array.isArray(v)) visit(v, viewIdx, path.concat(k));
        else if (v && typeof v === 'object') visit(v, viewIdx, path.concat(k));
      }
    };
    visit(cfg, -1, []);
    return hits;
  },

  async _persistOptionsToYaml(opts, { prevKey = null, patchAllInCurrentViewIfNoKey = false } = {}) {
    opts = this._normalizeDashboardOptions_(opts || {}, { forceAutoResize: true });
    try {
      const ll = this._getLovelace();
      if (!ll) { console.debug('[ddc:import] persist: no lovelace root'); return false; }
      if (typeof ll.saveConfig !== 'function') { console.debug('[ddc:import] persist: dashboard not in Storage mode'); return false; }

      // Deep clone to avoid mutating live config
      const cfg = JSON.parse(JSON.stringify(ll.config));
      const hits = this._scanDdcCards(cfg);
      const curView = ll.current_view ?? 0;

      console.debug('[ddc:import] persist: found DDC cards', hits.map(h => ({ view: h.view, path: h.path.join('.'), storage_key: h.card.storage_key || null })));

      const newKey = opts?.storage_key ?? null;
      const keys = [];
      if (prevKey) keys.push(prevKey);
      if (newKey) keys.push(newKey);
      if (this.storageKey) keys.push(this.storageKey);
      if (this._config?.storage_key) keys.push(this._config.storage_key);

      // Prefer exact key matches (either previous or new)
      let targets = hits.filter(h => h.card.storage_key && keys.includes(h.card.storage_key));

      // If no exact match: if only one DDC in current view, target it
       if (!targets.length) {
        const inCur = hits.filter(h => h.view === curView);
         if (inCur.length === 1) targets = inCur;   // safe only if exactly one
         // else: no target -> abort instead of touching multiple cards
       }

      // As a last resort, if there is only one DDC overall, patch it
      if (!targets.length && hits.length === 1) targets = hits;

      if (!targets.length) {
        console.debug('[ddc:import] persist: no target. Provide a unique storage_key on this card and import again.', { prevKey, newKey, storageKey: this.storageKey });
        return false;
      }

       // Build a patch for options ONLY - never stamp a global storage_key into multiple cards
       const basePatch = { type: 'custom:drag-and-drop-card', ...opts };
       // Remove any incoming storage_key so it doesn't overwrite per-card keys accidentally
       if ('storage_key' in basePatch) delete basePatch.storage_key;
       if ('storageKey' in basePatch)  delete basePatch.storageKey;

       for (const t of targets) {
         // Resolve the YAML object to patch
         let ref = cfg;
         for (const seg of t.path) ref = ref[seg];

         // Remember the card's existing key (support legacy camelCase & nested)
         const existingKey =
           ref?.storage_key ?? ref?.storageKey ?? ref?.options?.storage_key ?? ref?.options?.storageKey ?? null;

         // Decide if this specific card is being renamed (only when prevKey->newKey and it matches)
         const shouldRename = !!(prevKey && newKey && existingKey === prevKey && newKey !== prevKey);

         // Apply options WITHOUT a key
         // Merge options onto the card itself
         Object.assign(ref, basePatch);

         // Additionally merge into nested `options` object if present. Some YAML dashboards
         // wrap card options under an `options` key; updating both ensures screen saver
         // and other settings persist regardless of structure. Note: do not copy type or
         // storage_key into nested options.
         if (ref && typeof ref.options === 'object' && ref.options !== null) {
           for (const [k, v] of Object.entries(opts || {})) {
             if (k === 'storage_key' || k === 'storageKey' || k === 'type') continue;
             ref.options[k] = v;
           }
         }

         // Restore / set the right key per-card
         if (shouldRename) {
           ref.storage_key = String(newKey);
         } else if (existingKey) {
           ref.storage_key = String(existingKey);
         }
         // Clean up legacy field
         if ('storageKey' in ref) delete ref.storageKey;
       }

      console.debug('[ddc:import] persist -> saving', { patched: targets.length, keysTried: keys, patch: basePatch });
      await ll.saveConfig(cfg);
      return true;
    } catch (e) {
      console.warn('[ddc:import] persist error', e);
      return false;
    }
  },

  _queueSave(reason='auto') {
    this._recordLayoutHistoryCheckpoint_?.(reason);
    // Always mark dirty so Apply becomes enabled
    this._markDirty(reason);
    // only queue save when autosave is enabled, not loading, and in edit mode
    if (!this.autoSave) return;
    // skip saving while the layout is still loading
    if (this._loading) return;
    // respect the user expectation that saving should only happen in edit mode
    if (!this.editMode) return;
    this._dbgPush('autosave', 'Queued', { reason, debounce: this.autoSaveDebounce });
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._saveLayout(true), this.autoSaveDebounce);
  },

  async _persistDashboardSettings_() {
    // Persist the authoritative snapshot before a Lovelace save can recreate
    // the card and reload its backend options. Never race two Lovelace writes.
    const options = this._cloneJson_(this._exportableOptions());
    if (await this._saveLayout(true) === false) {
      throw new Error('Settings could not be saved. Check the storage connection and try again.');
    }
    if (this._getStorageMode_?.() === 'lovelace') return;
    try {
      const saved = await this._persistThisCardConfigToStorage_?.({ configPatch: options });
      if (!saved) await this._persistOptionsToYaml?.(options, { noDownload: true });
    } catch (error) {
      // YAML dashboards can be read-only. The authoritative snapshot is already saved.
      this._dbgPush?.('save', 'Settings saved; Lovelace mirror unavailable', { error: String(error) });
    }
  },

  async _saveLayoutNow_() {
    return this._saveLayout(false);
  },

  async _saveLayout(silent = true) {
    const previous = this.__saveLayoutChain || Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(() => this._saveLayoutInner_(silent));

    const cleanup = current.catch(() => {}).finally(() => {
      if (this.__saveLayoutChain === cleanup) {
        this.__saveLayoutChain = null;
      }
    });
    this.__saveLayoutChain = cleanup;

    return current;
  },

  _shouldMergeRemoteDashboardSnapshot_() {
    // A full Lovelace conversion intentionally replaces the current dashboard.
    // Merging the previous backend snapshot here can resurrect old tabs/cards
    // and destroy the imported card-to-tab membership.
    return !this.__dashboardConverterImporting
      && !this.__ddcImportingDashboard
      && !this.__replaceDashboardSnapshot;
  },

  async _saveLayoutInner_(silent = true) {
    const storageOperation = this._captureStorageOperation_();
    const saveStorageKey = storageOperation.key;
    const isCurrentSave = () => this._isStorageOperationCurrent_(storageOperation);
    this._persistCurrentResponsiveProfileToMemory_();
    try { this._syncLiveCardConfigsIntoResponsiveLayouts_?.(); } catch {}
    this._recordLayoutHistoryCheckpoint_?.('save');
    let desktopCards = this._responsiveLayouts?.[this._getPrimaryResponsiveLayoutKey_()] || this._captureCurrentLayoutEntries_();
    const savedAt = new Date().toISOString();
    let payload = {
       version: 3,
       updated_at: savedAt,
       options: this._exportableOptions(),
       cards: desktopCards,
       responsive_layouts: this._cloneJson_(this._serializeResponsiveLayouts_(this._responsiveLayouts, desktopCards)),
       packages: this._exportDashboardPackages_(),
     };
    if (payload.options && saveStorageKey) payload.options.storage_key = saveStorageKey;

    if (this._getStorageMode_?.() === 'lovelace') {
      try {
        if (this._getLovelace?.()?.mode === 'yaml') throw new Error('Lovelace mode requires a UI-managed dashboard to save edits.');
        const saved = await this._persistThisCardConfigToStorage_({
          captureLive: false,
          configPatch: { ...payload.options, storage_mode: 'lovelace', packages: payload.packages },
          checkForExternalChanges: true,
        });
        if (!saved) throw new Error('Home Assistant is not ready to save this dashboard.');
        if (!isCurrentSave()) return false;
        this.__dirty = false;
        this._updateApplyBtn?.();
        if (!silent) this._toast?.('Saved to Lovelace.');
        return true;
      } catch (error) {
        this.__dirty = true;
        this._updateApplyBtn?.();
        this._toast?.(`Lovelace save failed: ${error.message || error}`);
        return false;
      }
    }

    let blockBackendWrite = false;
    if (saveStorageKey && this._backendOK && this._shouldMergeRemoteDashboardSnapshot_()) {
      try {
        const remote = await this._loadLayoutFromBackend(saveStorageKey);
        if (!isCurrentSave()) return false;
        if (remote && typeof remote === 'object' && this._lastBackendLoadStatusFor_(saveStorageKey) === 'found') {
          payload = this._mergeDashboardPayloadForSync_(
            this._lastSyncedDashboardPayloadFor_(saveStorageKey) || remote,
            payload,
            remote,
            savedAt
          );
          this._responsiveLayouts = this._normalizeResponsiveLayouts_(
            payload.cards || [],
            payload.responsive_layouts || null
          );
          desktopCards = this._responsiveLayouts?.[this._getPrimaryResponsiveLayoutKey_()] || payload.cards || desktopCards;
          payload.cards = this._cloneJson_(desktopCards);
          payload.responsive_layouts = this._cloneJson_(
            this._serializeResponsiveLayouts_(this._responsiveLayouts, desktopCards)
          );
        } else if (!this._canInitializeBackendFromLocal_(saveStorageKey)) {
          blockBackendWrite = true;
          this._dbgPush?.('save', 'Blocked write because the backend baseline could not be loaded');
        }
      } catch (mergeError) {
        blockBackendWrite = true;
        this._dbgPush?.('save', 'Remote merge skipped', { error: String(mergeError) });
      }
    }

    try {
      this._config = {
        ...(this._config || {}),
        cards: this._cloneJson_(desktopCards),
        responsive_layouts: this._cloneJson_(payload.responsive_layouts),
      };
      this._deleteParkedSidebarOptions_(this._config);
    } catch {}

    if (!isCurrentSave()) return false;
    try { this._writeRuntimeLayoutCache_?.(payload, saveStorageKey); } catch {}
    let savedLocally = false;
    try {
      localStorage.setItem(`ddc_local_${saveStorageKey || 'default'}`, JSON.stringify(payload));
      savedLocally = true;
    } catch {}

    if (blockBackendWrite) {
      this.__dirty = true;
      this._updateApplyBtn?.();
      this._scheduleBackendSnapshotRetry_?.('backend-baseline-retry');
      if (!silent) this._toast?.('The shared dashboard could not be verified. Changes were kept locally and were not uploaded.');
      return false;
    }

    if (!saveStorageKey || !this._backendOK) {
      this.__dirty = !savedLocally;
      this._updateApplyBtn?.();
      if (!silent) this._toast?.(savedLocally ? 'Saved in this browser.' : 'Browser storage could not save this dashboard.');
      return savedLocally;
    }

    try {
      await this._saveLayoutToBackend(saveStorageKey, payload);
      if (!isCurrentSave()) return false;
      this._clearPendingDashboardReplacement_?.(saveStorageKey);
      this._recordLastSyncedDashboardPayload_(saveStorageKey, payload);
      if (!silent) {
        try { await this._persistThisCardConfigToStorage_?.(); } catch (persistErr) {
          console.warn('[drag-and-drop-card] Could not persist layout to Lovelace storage', persistErr);
        }
      }
      if (!silent) this._toast('Layout saved.');
      this.__dirty = false; this._updateApplyBtn();
      return true;
    } catch (e) {
      console.error('Backend save failed', e);
      this._dbgPush('save', 'Backend save failed', { error: String(e) });
      if (!silent) this._toast('Backend save failed — kept local copy.');
      this.__dirty = true;
      this._updateApplyBtn?.();
      return false;
    }
  },

  _mergeDashboardPayloadForSync_(base, local, remote, updatedAt = new Date().toISOString()) {
    const merged = mergeDashboardSnapshots(base, local, remote, updatedAt);
    const normalized = this._normalizeDashboardPayload_(merged);
    const responsiveLayouts = this._normalizeResponsiveLayouts_(
      normalized?.cards || [],
      normalized?.responsive_layouts || null
    );
    const primaryCards = responsiveLayouts?.[this._getPrimaryResponsiveLayoutKey_()] || normalized?.cards || [];
    return this._normalizeDashboardPayload_({
      ...normalized,
      version: 3,
      updated_at: updatedAt,
      cards: this._cloneJson_(primaryCards),
      responsive_layouts: this._cloneJson_(
        this._serializeResponsiveLayouts_(responsiveLayouts, primaryCards)
      ),
    });
  },

  async _probeBackend() {
    this._backendOK = false;
    if (!this._hasHassApi_()) {
      this._dbgPush('probe', 'Skipped: Home Assistant API is not ready');
      this._updateStoreBadge();
      return false;
    }
    const t0 = performance.now();
    try {
      this._dbgPush('probe', 'GET /api/dragdrop_storage (list keys)');
      const r = await this.hass.callApi('get', 'dragdrop_storage');
      const ms = Math.round(performance.now() - t0);
      this._dbgPush('probe', `OK (${ms} ms)`, r);
      this._backendOK = !!r;
      this.__backendStorageKeys = normalizeBackendStorageKeys(r);
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      this._dbgPush('probe', `FAILED (${ms} ms)`, { error: String(e) });
      this._backendOK = false;
      this.__backendStorageKeys = null;
    }
    this._updateStoreBadge();
    return this._backendOK;
  },

  async _loadLayoutFromBackend(key) {
    if (!this._hasHassApi_()) {
      this._dbgPush('load', 'Skipped backend load: Home Assistant API is not ready');
      return null;
    }
    const url = `dragdrop_storage/${encodeURIComponent(key)}`;
    const t0 = performance.now();
    try {
      this._dbgPush('load', `GET /api/${url}`);
      const data = this._normalizeDashboardPayload_(await this.hass.callApi('get', url));
      const ms = Math.round(performance.now() - t0);
      const inventoryHasKey = this._backendStorageHasKey_(key);
      const hasStoredPayload = !!data
        && typeof data === 'object'
        && (inventoryHasKey || Object.keys(data).length > 0);
      this._recordBackendLoadResult_(key, hasStoredPayload ? 'found' : 'missing');
      if (hasStoredPayload) this.__backendSnapshotRetryAttempts = 0;
      if (hasStoredPayload && this.__backendStorageKeys instanceof Set) {
        this.__backendStorageKeys.add(String(key || '').trim());
      }
      this._dbgPush('load', `OK (${ms} ms)`, { bytes: JSON.stringify(data||'').length });
      return hasStoredPayload ? data : null;
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      this._recordBackendLoadResult_(key, 'error');
      this._dbgPush('load', `FAILED (${ms} ms)`, { error: String(e) });
      return null;
    }
  },

  async _saveLayoutToBackend(key, data, { allowModeSwitch = false } = {}) {
    if (!allowModeSwitch && this._getStorageMode_?.() === 'lovelace') {
      throw new Error('This dashboard uses Lovelace storage; backend writes are disabled.');
    }
    if (!this._hasHassApi_()) {
      throw new Error('Home Assistant API is not ready');
    }
    data = this._normalizeDashboardPayload_(data);
    const url = `dragdrop_storage/${encodeURIComponent(key)}`;
    const size = JSON.stringify(data).length;
    const hasPackagePayload = Array.isArray(data?.packages) && data.packages.some((pkg) => {
      if (!pkg || typeof pkg !== 'object') return false;
      if (pkg.enabled === false) return false;
      return String(pkg.yaml || '').trim().length > 0;
    });
    const t0 = performance.now();
    try {
      this._dbgPush('save', `POST /api/${url}`, { bytes: size });
      const res = await this.hass.callApi('post', url, data);
      const ms = Math.round(performance.now() - t0);
      if (this.__backendStorageKeys instanceof Set) {
        this.__backendStorageKeys.add(String(key || '').trim());
      }
      this._recordBackendLoadResult_(key, 'found');
      this.__backendSnapshotRetryAttempts = 0;
      this._dbgPush('save', `OK (${ms} ms)`, res);
      if (hasPackagePayload && !('package_sync' in (res || {}))) {
        this._dbgPush('packages', 'Package sync unsupported by backend', res);
        console.warn('[ddc] backend save succeeded, but no package_sync info was returned. Backend may be outdated.');
        this._toast?.('Packages were saved in dashboard JSON, but this backend does not report package sync. Update the Drag And Drop Card backend in Home Assistant.');
      } else if (res?.package_sync?.ok === false) {
        this._dbgPush('packages', 'Package sync failed', res.package_sync);
        console.warn('[ddc] package sync failed', res.package_sync);
        this._toast?.(`Package sync failed: ${res?.package_sync?.error || 'unknown error'}`);
      } else if (res?.package_sync?.count) {
        this._dbgPush('packages', 'Package sync OK', res.package_sync);
        this._toast?.(`Synced ${res.package_sync.count} package file${res.package_sync.count === 1 ? '' : 's'} to Home Assistant.`);
      }
      return res;
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      this._dbgPush('save', `FAILED (${ms} ms)`, { error: String(e), bytes: size });
      throw e;
    }
  },

  async _saveOptionsToBackend(key, newOptions) {
    if (this._getStorageMode_?.() === 'lovelace') {
      return this._persistThisCardConfigToStorage_({ configPatch: newOptions, checkForExternalChanges: true });
    }
    if (!this._hasHassApi_()) return false;
    const storageOperation = this._captureStorageOperation_(key);
    const saveStorageKey = storageOperation.key;
    const isCurrentSave = () => this._isStorageOperationCurrent_(storageOperation);
    try {
      const cur = await this._loadLayoutFromBackend(saveStorageKey);
      if (!isCurrentSave()) return false;
      if (!cur && !this._canInitializeBackendFromLocal_(saveStorageKey)) {
        this._dbgPush?.('save', 'Blocked settings write because the backend baseline could not be loaded');
        this._scheduleBackendSnapshotRetry_?.('backend-settings-baseline-retry');
        return false;
      }
      let local = null;
      try { local = this._normalizeDashboardPayload_(JSON.parse(localStorage.getItem(`ddc_local_${saveStorageKey || 'default'}`) || 'null')); } catch {}
      try {
        this._persistCurrentResponsiveProfileToMemory_?.({ syncMembership: true });
        this._syncLiveCardConfigsIntoResponsiveLayouts_?.();
      } catch {}
      const base = this._lastSyncedDashboardPayloadFor_(saveStorageKey)
        || ((cur && typeof cur === 'object') ? cur : ((local && typeof local === 'object') ? local : {}));
      const liveCards = this._responsiveLayouts?.[this._getPrimaryResponsiveLayoutKey_?.()] || this._captureCurrentLayoutEntries_?.() || [];
      const liveResponsiveLayouts = this._serializeResponsiveLayouts_
        ? this._cloneJson_(this._serializeResponsiveLayouts_(this._responsiveLayouts, liveCards))
        : null;
      const normalizedOptions = this._normalizeDashboardOptions_(newOptions || this._exportableOptions?.() || {}, { requireSizeMode: true, forceAutoResize: true });
      if (saveStorageKey) normalizedOptions.storage_key = saveStorageKey;
      const localCandidate = {
        version: 3,
        ...this._normalizeDashboardPayload_(base || {}),
        updated_at: new Date().toISOString(),
        options: normalizedOptions
      };
      if (Array.isArray(liveCards) && liveCards.length) localCandidate.cards = this._cloneJson_(liveCards);
      else if (base && Array.isArray(base.cards)) localCandidate.cards = base.cards;
      if (liveResponsiveLayouts) localCandidate.responsive_layouts = liveResponsiveLayouts;
      else if (base && base.responsive_layouts) localCandidate.responsive_layouts = base.responsive_layouts;
      const merged = this._mergeDashboardPayloadForSync_(
        base,
        localCandidate,
        (cur && typeof cur === 'object') ? cur : base,
        localCandidate.updated_at
      );
      if (!isCurrentSave()) return false;
      try { localStorage.setItem(`ddc_local_${saveStorageKey || 'default'}`, JSON.stringify(merged)); } catch {}
      await this._saveLayoutToBackend(saveStorageKey, merged);
      if (!isCurrentSave()) return false;
      this._clearPendingDashboardReplacement_?.(saveStorageKey);
      this._recordLastSyncedDashboardPayload_(saveStorageKey, merged);
      return true;
    } catch (e) {
      console.warn('[ddc] saveOptionsToBackend failed', e);
      return false;
    }
  },

  _updateStoreBadge() {
    const el = this.storeBadge; if (!el) return;
    if (this._getStorageMode_?.() === 'lovelace') {
      el.textContent = 'Lovelace';
      el.title = 'Layouts are read from and saved to the Home Assistant dashboard configuration.';
      el.classList.remove('warn');
      el.style.background = 'rgba(76,175,80,.15)';
      el.style.borderColor = 'rgba(76,175,80,.45)';
      return;
    }
    const usingHost = this._backendOK && !!this.storageKey;
    el.textContent = usingHost ? 'System OK' : 'Local storage';
    el.title = usingHost
      ? 'Storage backend connected'
      : 'Your changes are not being saved by the backend. Download the Drag and Drop Card backend integration.';
    el.classList.toggle('warn', !usingHost);
    el.style.background = usingHost ? 'rgba(76,175,80,.15)' : 'rgba(255,193,7,.15)';
    el.style.borderColor = usingHost ? 'rgba(76,175,80,.45)' : 'rgba(255,193,7,.45)';
  },

  _toast(message) {
    const ev = new Event('hass-notification');
    ev.detail = { message };
    window.dispatchEvent(ev);
  },

  _huiRoot() {
    try {
      const ha   = document.querySelector('home-assistant');
      const main = ha?.shadowRoot?.querySelector('home-assistant-main');
      const drawer = main?.shadowRoot?.querySelector('ha-drawer') || main;
      const ppr = drawer?.shadowRoot?.querySelector('partial-panel-resolver') || drawer;
      const panel = ppr?.shadowRoot?.querySelector('ha-panel-lovelace') || drawer?.shadowRoot?.querySelector('ha-panel-lovelace');
      return panel?.shadowRoot?.querySelector('hui-root') || null;
    } catch { return null; }
  },
};

export function installPersistenceMethods(proto) {
  for (const [name, value] of Object.entries(persistenceMethods)) {
    Object.defineProperty(proto, name, {
      configurable: true,
      writable: true,
      value,
    });
  }
}
