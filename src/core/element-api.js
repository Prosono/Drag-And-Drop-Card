import { queryHaChrome } from '../ha/chrome-query.js';
import { dispatchInternalRebuild, watchForLovelaceCardDefinition } from '../cards/lovelace-rebuild.js';
/*
 * Small API and utility methods mixed into the main DragAndDropCard element.
 *
 * These methods are shared across feature modules for card-mod detection, editor synchronization,
 * deep Home Assistant DOM queries, and the local dashboard API accessors.
 */

const coreMethods = {
  _queryHaChrome_(selector) {
    return queryHaChrome(this, selector);
  },
  _hasCardModDeep(cfg) {
    try {
      if (!cfg || typeof cfg !== 'object') return false;
      if (cfg.card_mod || cfg.type === 'custom:mod-card') return true;
      if (cfg.card) return this._hasCardModDeep(cfg.card);
      if (Array.isArray(cfg.cards)) {
        for (const c of cfg.cards) {
          if (this._hasCardModDeep(c)) return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  },

  _rebuildOnce(el) {
    try {
      if (!el) return;
      watchForLovelaceCardDefinition(this, el);
      if (!this.__rebuiltCards) this.__rebuiltCards = new WeakSet();
      if (this.__rebuiltCards.has(el)) return;
      this.__rebuiltCards.add(el);
      dispatchInternalRebuild(el);
    } catch {}
  },

  _deepQueryAll(selector, root = document) {
    const results = [];
    const visited = new WeakSet();
    const pushed = new WeakSet();
    const visit = (node) => {
      if (!node || visited.has(node)) return;
      visited.add(node);
      if (node.querySelectorAll) {
        try {
          node.querySelectorAll(selector).forEach((el) => {
            if (!el || pushed.has(el)) return;
            pushed.add(el);
            results.push(el);
          });
        } catch {}
      }
      let treeWalker = null;
      try {
        treeWalker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT, null);
      } catch {}
      let el = node;
      while (el) {
        const sr = el.shadowRoot;
        if (sr) visit(sr);
        try {
          el = treeWalker?.nextNode?.() || null;
        } catch {
          break;
        }
      }
    };
    visit(root);
    return results;
  },

  _syncEditorsStorageKey() {
    try {
      const val = this.storageKey || '';
      const nodes = this._deepQueryAll('#storage_key');
      nodes.forEach((inp) => {
        try {
          if (inp && 'value' in inp && inp.value !== val) {
            inp.value = val;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } catch {}
      });
    } catch {}
  },

  _getCardHelpers_() {
    if (!this._helpersPromise) {
      this._helpersPromise = (typeof window.loadCardHelpers === 'function')
        ? window.loadCardHelpers().catch(() => null)
        : Promise.resolve(null);
    }
    return this._helpersPromise;
  },

  _scheduleCardHelpersPreload_() {
    if (this.__helpersPreloadQueued || this._helpersPromise) return;
    this.__helpersPreloadQueued = true;
    const run = () => {
      this.__helpersPreloadQueued = false;
      if (!this._helpersPromise) this._getCardHelpers_();
    };
    try {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 3000 });
      } else {
        setTimeout(run, 1000);
      }
    } catch {
      setTimeout(run, 1000);
    }
  },

  get ddc() {
    return this._getDashboardLocalApi_?.();
  },

  get dashboardApi() {
    return this._getDashboardLocalApi_?.();
  },

  getCardSize() {
    return 3;
  },
};

export function installCoreMethods(proto) {
  Object.entries(Object.getOwnPropertyDescriptors(coreMethods)).forEach(([key, descriptor]) => {
    if (key === '__proto__' || Object.prototype.hasOwnProperty.call(proto, key)) return;
    const nextDescriptor = {
      ...descriptor,
      configurable: true,
      enumerable: false,
    };
    if ('value' in nextDescriptor) nextDescriptor.writable = true;
    Object.defineProperty(proto, key, nextDescriptor);
  });
}
