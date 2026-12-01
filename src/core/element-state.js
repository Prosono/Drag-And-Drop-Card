/*
 * Constructor-time instance state for DragAndDropCard.
 *
 * Centralizing these defaults keeps the entrypoint small and makes it clear which runtime fields
 * are expected to exist before setConfig and connectedCallback run.
 */

export function initializeDragAndDropCardInstance(instance) {
  if (!instance.shadowRoot) instance.attachShadow({ mode: 'open' });
  instance.__rebuiltCards = new WeakSet();
  instance.viewportPreviewMode = 'live';
  instance._activeResponsiveProfile = 'desktop';
  instance._activeResponsiveLayoutKey = 'desktop_landscape';
  instance._responsiveLayouts = null;
  instance._dashboardPackages = [];
  instance.layers = [];
  instance.activeLayerIds = [];
  instance.layersEnabled = false;
  instance.layersButtonDetails = false;
  instance.hideLayersButtonInViewMode = false;
  instance.tabsSize = 100;
  instance.hideTabBarInViewMode = false;
  instance.tabsAutoReturnEnabled = false;
  instance.tabsAutoReturnTab = '';
  instance.tabsAutoReturnDelay = 5 * 60 * 1000;
  instance.cardOverflow = 'auto';
  instance.sidebarEnabled = false;
  instance.sidebarType = 'minimal';
  instance.sidebarItems = ['navigation'];
  instance.sidebarStyle = 'glass';
  instance.sidebarDensity = 'comfortable';
  instance.sidebarAccent = 'blue';
  instance.sidebarHeader = 'date_time';
  instance.sidebarCanvasHeight = 520;
  instance.sidebarCards = [];
  instance.sidebarCanvas = null;
  instance.sidebarHeaderHost = null;
  instance.sidebarDetail = null;
  instance.__dashboardThemeAppliedVars = [];
  instance.editorThemeMode = 'light';
  instance.__editorThemePreferenceLoadedForKey = '';
  instance.__animatedCardIds = new Set();
  instance.__suppressCardAnimation = false;
  instance.playLoadingAnimation = false;
  instance.__ddcLoadingAnimationPlayed = false;
  instance.__ddcLoadingAnimationToken = 0;
  instance.__backendProbePending = false;
  instance.__backendRefreshPending = false;
  instance.__backendProbeRetryTimer = 0;
  instance.__backendProbeRetryAttempts = 0;
  instance.__backendRefreshTimer = 0;
  instance.__backendRefreshReason = '';
  instance.__backendStorageKeys = null;
  instance.__lastBackendLoadResult = null;
  instance.__backendSnapshotRetryTimer = 0;
  instance.__backendSnapshotRetryAttempts = 0;
  instance.__initialLoadSeq = 0;
  instance.__storageIdentityEpoch = 0;
  instance.__storageDashboardRoute = undefined;
  instance.__lastSyncedDashboardPayload = null;
  instance.__lastSyncedDashboardStorageKey = '';
  instance.__ddcAnonymousConfigSource = null;
  instance.__ddcAnonymousStorageKey = '';
  instance.__helpersPreloadQueued = false;
  instance.__cardBuildSeq = 0;
  instance._selection = new Set();
  instance._responsivePreviewOrientations = {
    desktop: 'landscape',
    tablet: 'landscape',
    mobile: 'portrait',
  };
  instance.responsiveViewportProfiles = instance._defaultResponsiveViewportProfiles_();
  instance.responsiveViewportAspectLocks = instance._defaultResponsiveViewportAspectLocks_();
  instance.autoViewportMaxWidth = 0;
  instance.autoScaleMax = 0;
  instance.__responsiveSwitchSeq = 0;
  instance.__toolbarExpanded = false;
}
