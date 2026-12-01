// DDC's card-mod initialization signals must not recreate their own sender.
const initializationEvents = new WeakSet();
const rebuiltCards = new WeakSet();
const watchedPlaceholders = new WeakSet();

export function dispatchInternalRebuild(element) {
  const event = new Event('ll-rebuild', { bubbles: true, composed: true });
  initializationEvents.add(event);
  element.dispatchEvent(event);
}

function readSavedConfig(savedConfig) {
  try { return JSON.parse(savedConfig); } catch { return null; }
}

function rebuildCard(host, wrap, oldCard, savedConfig, config) {
  if (!config?.type || rebuiltCards.has(oldCard)) return;
  const isCurrent = () => wrap.isConnected && wrap.parentNode === host.cardContainer
    && wrap.firstElementChild === oldCard && wrap.dataset.cfg === savedConfig;
  if (!isCurrent()) return;
  rebuiltCards.add(oldCard);
  // Coalesce the definition watcher and native event, and wait for dispatch to finish.
  return Promise.resolve().then(async () => {
    if (isCurrent()) await host._replaceEditedCardElement_(wrap, config, { isCurrent });
  }).catch(() => {
    rebuiltCards.delete(oldCard);
  });
}

export function watchForLovelaceCardDefinition(host, placeholder) {
  if (placeholder?.localName !== 'hui-error-card' || watchedPlaceholders.has(placeholder)) return;
  const wrap = placeholder.parentElement;
  if (!wrap?.isConnected || wrap.parentNode !== host.cardContainer || wrap.firstElementChild !== placeholder) return;
  const savedConfig = wrap.dataset.cfg;
  const config = readSavedConfig(savedConfig);
  const type = config?.type;
  if (typeof type !== 'string' || !type.startsWith('custom:')) return;
  const registry = globalThis.customElements;
  if (!registry) return;

  // Home Assistant can dispatch its only ll-rebuild while the wrapper is off-DOM.
  // Also check already-registered modules once the placeholder is mounted.
  watchedPlaceholders.add(placeholder);
  return registry.whenDefined(type.slice('custom:'.length)).then(() => (
    rebuildCard(host, wrap, placeholder, savedConfig, config)
  )).catch(() => {});
}

export function createCardRebuildHandler(host) {
  return (event) => {
    if (initializationEvents.has(event)) return;
    const path = event.composedPath?.() || [];
    // Only handle our own canvas wrappers, never a nested DDC or editor preview.
    const wrap = path.find(node => node?.dataset?.layoutCardId
      && node.parentNode === host.cardContainer);
    const oldCard = wrap?.firstElementChild;
    if (!oldCard || !path.includes(oldCard)) return;
    const savedConfig = wrap.dataset.cfg;
    return rebuildCard(host, wrap, oldCard, savedConfig, readSavedConfig(savedConfig));
  };
}
