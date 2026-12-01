import { normalizeEditPermissions } from './edit-permissions.js';
import { normalizeContainerRadius } from '../layout/container-style.js';
import { normalizeSidebarAppearance } from '../layout/sidebar-appearance.js';
import { normalizeTabStyle } from '../layout/tab-style.js';
/*
 * setConfig lifecycle implementation for the main custom element.
 *
 * This method normalizes user/YAML options, refreshes runtime state, builds the dashboard shell,
 * and decides whether an existing layout must be reloaded after a config change.
 */

import { normalizeStorageMode, configFingerprint } from '../storage/storage-mode.js';

export function resolveConfiguredActiveTab({
  tabs = [],
  defaultTab = 'default',
  previousActiveTab = '',
  persistedActiveTab = '',
  transitionTarget = '',
  sameDashboard = false,
} = {}) {
  const valid = new Set((Array.isArray(tabs) ? tabs : []).map((tab) => String(tab?.id || '')).filter(Boolean));
  const fallback = valid.has(String(defaultTab || ''))
    ? String(defaultTab)
    : (valid.values().next().value || String(defaultTab || 'default'));
  if (valid.has(String(transitionTarget || ''))) return String(transitionTarget);
  if (sameDashboard && valid.has(String(previousActiveTab || ''))) return String(previousActiveTab);
  if (valid.has(String(persistedActiveTab || ''))) return String(persistedActiveTab);
  return fallback;
}

const setConfigMethods = {
  /* --------------------------- Card lifecycle --------------------------- */
  setConfig(config = {}) {
      const incomingFingerprint = configFingerprint(config);
      let incomingRoute = null;
      try { incomingRoute = this._getCurrentDashboardUrlPath_?.() ?? null; } catch {}
      if (this.__booted && (
        (incomingFingerprint === this.__pendingLovelaceSaveFingerprint && incomingRoute === this.__pendingLovelaceSaveRoute)
        || (incomingFingerprint === this.__lastLovelaceSavedFingerprint && incomingRoute === this.__lastLovelaceSavedRoute)
      )) return;
      this.__lastLovelaceSavedFingerprint = null;
      const oldStorageMode = normalizeStorageMode(this._config?.storage_mode);
      const nextStorageMode = normalizeStorageMode(config.storage_mode);
      const sourceChanged = configFingerprint(this.__lastSetConfigSource) !== incomingFingerprint;
      const reloadStorageConfig = oldStorageMode !== nextStorageMode
        || (nextStorageMode === 'lovelace' && sourceChanged);
      try { this.__lastSetConfigSource = this._cloneJson_?.(config) || JSON.parse(JSON.stringify(config)); } catch {}
      const inHaConfigPreview = this._isInHaEditorPreview?.();
      if (this.__haConfigPreviewMode && !inHaConfigPreview) {
        this.__haConfigPreviewMode = false;
        this.__haConfigPreviewRendered = false;
        this._built = false;
      }
      if (inHaConfigPreview) {
        this.__haConfigPreviewMode = true;
        this.config = { ...config };
        this._config = this.config;
        this._renderHaConfigPreview_?.();
        return;
      }
      // Track old key so we only rebuild when storage_key actually changes
      // Keep previous to detect real key changes
      const prevKey = this.storageKey;
      const previousActiveTab = this.activeTab;
      const previousHideTabBar = this.hideTabBarInViewMode;
      const previousHideLayersButton = this.hideLayersButtonInViewMode;
      const storageIdentity = this._resolveIncomingDashboardStorageIdentity_?.(config) || {
        key: this._deriveStorageKeyFromConfig_(config),
        anonymous: false,
        fresh: false,
      };
      const stableKey = String(storageIdentity.key || '').trim();
      const freshEmptyConfig = !!(storageIdentity.anonymous && storageIdentity.fresh);
      config = this._normalizeDashboardOptions_({ ...config, storage_key: stableKey }, { requireSizeMode: true, forceAutoResize: true });
      this.config = { ...config };

      // Store & reflect
      this._config = config;
      this.storageKey = stableKey || undefined;
      const keyChanged = prevKey !== this.storageKey;
      let dashboardRoute;
      try { dashboardRoute = this._getCurrentDashboardUrlPath_?.() ?? null; } catch { dashboardRoute = null; }
      const previousDashboardRoute = this.__storageDashboardRoute;
      const dashboardRouteChanged = previousDashboardRoute !== undefined
        && previousDashboardRoute !== dashboardRoute;
      const storageScopeChanged = keyChanged || dashboardRouteChanged || reloadStorageConfig;
      this.__storageDashboardRoute = dashboardRoute;
      if (storageScopeChanged) {
        if (keyChanged || dashboardRouteChanged) this.__dashboardNavigationPending = true;
        // Home Assistant may reuse the same custom-card element while moving
        // between dashboards. Cancel every delayed/in-flight operation that
        // belongs to the previous storage scope before applying the new one.
        this.__storageIdentityEpoch = (Number(this.__storageIdentityEpoch || 0) || 0) + 1;
        clearTimeout(this._saveTimer);
        this._saveTimer = null;
        this.__lastSyncedDashboardPayload = null;
        this.__lastSyncedDashboardStorageKey = '';
        this.__lastBackendLoadResult = null;
        this.__backendSnapshotRetryAttempts = 0;
        this.__cardBuildSeq = (Number(this.__cardBuildSeq || 0) || 0) + 1;
      }
      this._syncEditorsStorageKey();
      this.gridSize                 = Number(config.grid ?? 10);
      this.connectorGridSize        = Number(config.connector_grid_size ?? config.connector_grid ?? config.line_grid_size ?? config.line_grid ?? 0) || 0;
      this.dragLiveSnap             = !!config.drag_live_snap;
      this.autoSave                 = config.auto_save !== false;
      this.autoSaveDebounce         = Number(config.auto_save_debounce ?? 800);
      try { this._syncToolbarAutoSaveState_?.(); } catch {}
      this.editPermissions = normalizeEditPermissions(config.edit_permissions);
      this.editModePin =            (this.editModePin != null) ? this.editModePin: (config.edit_mode_pin ?? config.editModePin ?? '');
      this.containerBackground      = config.container_background ?? 'transparent';
      this.containerRadius = normalizeContainerRadius(config.container_radius);
      this.containerBorder = config.container_border !== false;
      this.cardBackground           = config.card_background ?? 'var(--ha-card-background, var(--card-background-color))';
      this.cardOverflow             = this._normalizeCardOverflow_(config.card_overflow);
      this._syncCardOverflow_?.();
      this.applyBackgroundToPage    = !!(config.apply_background_to_page ?? config.applyBackgroundToPage ?? false);
      this.dashboardTheme           = String(config.dashboard_theme ?? config.theme_name ?? '').trim();
      this.dashboardThemeEnabled    = !!this.dashboardTheme || !!(config.dashboard_theme_enabled ?? config.theme_enabled ?? false);
      this.dashboardThemeOverrideAllDesign = !!(config.dashboard_theme_override_all_design ?? config.theme_override_all_design ?? false);
      this.outerGridBuffer          = !!(config.outer_grid_buffer ?? false);
      this.outerGridBufferCells     = this._normalizeOuterGridBufferCells_(
        config.outer_grid_buffer_cells ?? config.outerGridBufferCells ?? this.outerGridBufferCells ?? 1
      );

      // Whether to apply a drop shadow to card wrappers (defaults to false)
      this.cardShadowEnabled        = !!config.card_shadow;
      this.cardShadowIntensity      = this._normalizeCardShadowIntensity_(
        config.card_shadow_intensity ?? config.cardShadowIntensity ?? config.shadow_intensity ?? config.shadowIntensity ?? this.cardShadowIntensity ?? 5
      );

      this.hideHaHeader            = !!(config.hide_HA_Header ?? config.hide_ha_header ?? false);
      this.hideHaSidebar           = !!(config.hide_HA_Sidebar ?? config.hide_ha_sidebar ?? false);
          this.debug                    = !!config.debug;
      this.editMode                 = false;
      this.disableOverlap           = !!config.disable_overlap;
      this.containerSizeMode        = this._normalizeContainerSizeMode_(config.container_size_mode);
      this.doNotResizeText          = !!(config.do_not_resize_text ?? config.doNotResizeText ?? false);
      this.optimizeForMobile        = !!(config.optimize_for_mobile ?? config.optimizeForMobile ?? false);
      this.mobileDynamicBehavior    = String(config.mobile_dynamic_behavior ?? config.mobileDynamicBehavior ?? 'native').toLowerCase() === 'scale'
        ? 'scale'
        : 'native';
      this.autoViewportMaxWidth     = this._normalizeAutoViewportMaxWidth_(
        config.auto_viewport_max_width ?? config.autoViewportMaxWidth ?? this.autoViewportMaxWidth
      );
      this.autoScaleMax             = this._normalizeAutoScaleMax_(
        config.auto_scale_max ?? config.autoScaleMax ?? this.autoScaleMax
      );
      this.responsiveViewportAspectLocks = this._normalizeResponsiveViewportAspectLocks_(
        config.responsive_viewport_aspect_locks
        || config.responsiveViewportAspectLocks
        || this.responsiveViewportAspectLocks
      );
      const providedResponsiveViewports = config.responsive_viewports || this.responsiveViewportProfiles;
      this.responsiveViewportProfiles = this._isLegacyResponsiveViewportProfiles_(providedResponsiveViewports)
        ? this._defaultResponsiveViewportProfiles_()
        : this._normalizeResponsiveViewportProfiles_(providedResponsiveViewports);
      this._responsiveConnectors = this._normalizeResponsiveConnectorLayouts_(
        config.connectors || [],
        config.responsive_connectors || null
      );
      this._connectorDrawMode = false;
      this._connectorDraft = null;
      this._selectedConnectorId = null;
      this.__connectorPointDrag = null;


      const sizeModeLower           = this._normalizeContainerSizeMode_(this.containerSizeMode);

      if (sizeModeLower === 'auto') {
        this.autoResizeCards = true;
      } else {
        this.autoResizeCards = config.auto_resize_cards !== false;
      }

      // Whether to play a fly‑in animation when switching tabs or refreshing
      // Defaults to false when not specified.  When true, the card wrappers
      // animate into view the moment a tab becomes active or on initial load.
      this.animateCards             = !!config.animate_cards;
      this.playLoadingAnimation     = !!config['play-loading_animation'];

      // Screen saver options
      this.screenSaverEnabled = !!(config.screen_saver_enabled ?? false);
      // Delay stored in ms; default to 5 minutes if not provided
      const ssDelay = Number(config.screen_saver_delay);
      this.screenSaverDelay = Number.isFinite(ssDelay) && ssDelay > 0 ? ssDelay : (5 * 60000);
      this.screenSaverStyle = this._normalizeScreenSaverStyle_?.(config.screen_saver_style ?? config.screensaver_style ?? config.screen_saver_variant) || 'visionos_glass';
      this.screenSaverImage = String(config.screen_saver_image ?? config.screensaver_image ?? config.screen_saver_background_image ?? config.screenSaverImage ?? '').trim();
      this.screenSaverEntities = this._normalizeScreenSaverEntities_?.(config.screen_saver_entities ?? config.screensaver_entities ?? []) || [];

      if ((this.autoResizeCards || this._normalizeContainerSizeMode_(this.containerSizeMode || this.container_size_mode)==='auto')) this._startScaleWatch?.(); else this._stopScaleWatch?.();
      this._applyAutoScale?.();
      this.containerFixedWidth      = Number(config.container_fixed_width ?? 0) || null;
      this.containerFixedHeight     = Number(config.container_fixed_height ?? 0) || null;
      this.containerPreset          = config.container_preset || 'fhd';
      this.containerPresetOrient    = config.container_preset_orientation || 'auto';
      this.heroImage = config?.hero_image || "https://i.postimg.cc/j2bvd9Tc/Chat-GPT-Image-May-18-2026-02-33-38-PM.png";
      // Tabs options
      this.tabs               = Array.isArray(config.tabs) ? config.tabs : [];
      {
        const tabsPosition = String(config.tabs_position || 'top').toLowerCase();
        const hasSidebarEnabled = Object.prototype.hasOwnProperty.call(config, 'sidebar_enabled');
        const legacyLeftRail = tabsPosition === 'left' && !hasSidebarEnabled;
        this.tabsPosition = this._normalizeTabsPosition_(tabsPosition);
        this.tabsStyle = normalizeTabStyle(config.tabs_style);
        this.tabsSize = this._normalizeTabsSize_(config.tabs_size);
        this.tabsCenterOnCanvas = !!config.tabs_center_on_canvas;
        this._syncTabsSize_?.();
        this.sidebarEnabled = hasSidebarEnabled ? !!config.sidebar_enabled : legacyLeftRail;
        this.sidebarType = this._normalizeSidebarType_(
          config.sidebar_type ?? config.sidebarType ?? (legacyLeftRail ? 'minimal' : this.sidebarType)
        );
        this.sidebarItems = this._normalizeSidebarItems_(config.sidebar_items ?? config.sidebar_content, {
          enabled: this.sidebarEnabled,
          legacyLeft: legacyLeftRail,
        });
        this.sidebarAppearance = normalizeSidebarAppearance(config.sidebar_appearance);
        this.sidebarStyle = this._normalizeSidebarStyle_(config.sidebar_style ?? config.sidebarStyle);
        this.sidebarDensity = this._normalizeSidebarDensity_(config.sidebar_density ?? config.sidebarDensity);
        this.sidebarAccent = this._normalizeSidebarAccent_(config.sidebar_accent ?? config.sidebarAccent);
        this.sidebarHeader = this._normalizeSidebarHeader_(config.sidebar_header ?? config.sidebarHeader ?? config.sidebar_header_type ?? this.sidebarHeader ?? 'date_time');
        this.sidebarCanvasHeight = this._normalizeSidebarCanvasHeight_(config.sidebar_canvas_height ?? config.sidebarCanvasHeight ?? this.sidebarCanvasHeight ?? 520);
        this.sidebarCards = this._normalizeSidebarCards_(config.sidebar_cards ?? config.sidebarCards ?? this.sidebarCards ?? []);
        this.sidebarHomeImage = String(config.sidebar_home_image ?? config.sidebar_house_image ?? config.sidebarHomeImage ?? '').trim();
        this.sidebarCalendarEntities = this._normalizeSidebarCalendarEntities_(config.sidebar_calendar_entities ?? config.sidebar_calendars ?? config.sidebarCalendarEntities ?? []);
      }
      this.layersEnabled = !!(config.layers_enabled ?? config.enable_layers ?? false);
      this.layersButtonDetails = !!(config.layers_button_details ?? config.show_layer_button_details ?? config.layersButtonDetails ?? false);
      this.hideLayersButtonInViewMode = !!config.hide_layers_button_in_view_mode;
      this._setDashboardLayers_(config.layers || [], { refresh: false });
      this.defaultTab         = config.default_tab || (this.tabs[0]?.id ?? 'default');
      this.hideTabsWhenSingle = (config.hide_tabs_when_single !== false);
      this.hideTabBarInViewMode = !!config.hide_tab_bar_in_view_mode;
      this.tabsAutoReturnEnabled = !!config.tabs_auto_return_enabled;
      this.tabsAutoReturnDelay = this._normalizeTabsAutoReturnDelay_(config.tabs_auto_return_delay);
      this.tabsAutoReturnTab = this._resolveTabsAutoReturnTarget_(config.tabs_auto_return_tab);
      let persistedActiveTab = '';
      try { persistedActiveTab = localStorage.getItem(`ddc_lasttab_${this.storageKey}`) || ''; } catch {}
      this.activeTab = resolveConfiguredActiveTab({
        tabs: this.tabs,
        defaultTab: this.defaultTab,
        previousActiveTab,
        persistedActiveTab,
        transitionTarget: this.__tabTransitionTarget,
        sameDashboard: !storageScopeChanged,
      });
      this._syncTabsPlacement_?.();
      this._updateTabsAutoReturnSettings_?.();



      if (this.cardContainer) this._applyContainerSizingFromConfig(false);

        // IMPORTANT: do NOT autosave a layout snapshot while the key is changing/booting
      if (this.editMode && !this.__booting && !storageScopeChanged) {
        try { if (!this._isInHaEditorPreview()) this._queueSave('config-change'); } catch {}
      }
      // Grid-related
      this._applyGridVars();


      try { this._applyBackgroundImageFromConfig?.(); } catch {}

      try { this._applyHaChromeVisibility_?.(); } catch {}
  // Overlay fix for UI based cards
      this._ensureOverlayZFix();

      // Apply screensaver settings after config assignment
      try {
        this._updateScreensaverSettings?.();
      } catch {}

      // selection state
      try { this._destroySelectionArrangeToolbar_?.(); } catch {}
      this._selection = new Set();
      this.__groupDrag = null;

      // caches for speed
      this.__editorCache = new Map(); // type -> element
      this.__stubCache = new Map();

      this._dbgInit();
      this._dbgPush('init', 'Card configured', {
        storageKey_raw: config.storage_key,
        storageKey_slug: this.storageKey,
        autoSave: this.autoSave,
        grid: this.gridSize
      });

      this._applyDashboardThemeStyling_?.();

      // preload libs
      if (!window.jsyaml) {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/js-yaml/4.1.0/js-yaml.min.js';
        document.head.appendChild(s);
      }
      if (!window.interact) {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/interactjs/dist/interact.min.js';
        s.onload = () => this._initInteract();
        document.head.appendChild(s);
      }
      this._helpersPromise = null;
      this.__helpersPreloadQueued = false;

      this._buildDashboardShellOnce_();

      // Persist new option knobs into storage so next load matches the config.
      // Skip while in HA’s editor preview to avoid churn. Only queue save in edit mode (handled in _queueSave)
      try { if (nextStorageMode !== 'lovelace' && !this._isInHaEditorPreview()) this._queueSave('config-change'); } catch {}

      this._updateStoreBadge();
      if (this.cardContainer) this._toggleEditMode(false);
      if (previousHideTabBar !== this.hideTabBarInViewMode || previousHideLayersButton !== this.hideLayersButtonInViewMode) {
        this._renderTabs?.();
      }

      // Only rebuild from storage on first boot or when storage_key changes.
      // For normal config tweaks, just reflow with the new options.
     // Boot/rebuild logic
      this.__cfgReady = true;
      if (reloadStorageConfig && this.__booted) {
        if (this.__booting) this.__pendingStorageConfigReload = true;
        else this._initialLoad(true, { replaceExisting: true, reason: 'storage-config-change' });
        return;
      }
      const haNativeEditActive = !!this._isHaEditorBlockingEmptyState_?.();
      const hasRenderedCards = !!this.cardContainer?.querySelector?.('.card-wrapper:not(.ddc-placeholder)');
      const editorLoadOptions = haNativeEditActive
        ? (freshEmptyConfig
            ? { replaceExisting: true, reason: 'fresh-empty-card' }
            : { preserveExistingOnEmpty: true, reason: 'ha-native-edit' })
        : undefined;
      if (storageScopeChanged && this.__booted) {
        if (haNativeEditActive && hasRenderedCards && !freshEmptyConfig) {
          this._syncEmptyStateUI?.();
          this._applyAutoScale?.({ force: true });
        } else {
          this._initialLoad(true, editorLoadOptions);
        }
      } else if (!this.__booted && this.__probed) {
        const shouldWaitForBackendSnapshot = !!(
          this.__backendProbePending
          && nextStorageMode !== 'lovelace'
          && this.storageKey
          && !this._hasPendingDashboardReplacement_?.()
        );
        if (shouldWaitForBackendSnapshot) return;
        this.__booted = true;
        this._initialLoad(false, editorLoadOptions);
      } else {
        this._applyContainerSizingFromConfig(true);
        this._applyAutoScale?.();
        this._resizeContainer();
        if (!this.__booted && haNativeEditActive) {
          this.__booted = true;
          this._initialLoad(false, editorLoadOptions);
        }
      }
    }
};

export function installSetConfigMethod(proto) {
  Object.entries(setConfigMethods).forEach(([key, value]) => {
    if (!Object.prototype.hasOwnProperty.call(proto, key)) {
      Object.defineProperty(proto, key, {
        value,
        writable: true,
        configurable: true,
      });
    }
  });
}
