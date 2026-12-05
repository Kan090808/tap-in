const BASE_CONFIG = window.TAPIN_CONFIG || {};

// Two worlds share this page. "prd" talks to the real backend; "demo" runs entirely in this browser with sample data.
// A build that has no backend at all can only be a demo, so it cannot switch.
const MODE_STORAGE_KEY = "tapin_mode";
const DEMO_ONLY = !BASE_CONFIG.GAS_WEB_APP_URL && BASE_CONFIG.DEMO_MODE === true;

function resolveMode() {
  if (DEMO_ONLY) return "demo";
  let stored = "";
  try { stored = localStorage.getItem(MODE_STORAGE_KEY) || ""; } catch (_error) { /* Storage can be unavailable; fall back to the default. */ }
  if (stored === "demo" || stored === "prd") return stored;
  return BASE_CONFIG.DEFAULT_MODE === "demo" ? "demo" : "prd";
}

const MODE = resolveMode();
// Each mode keeps its own sign-in, so switching never signs anyone out of the other side.
const SESSION_SUFFIX = MODE === "demo" ? "_demo" : "";

const CONFIG = {
  DEMO_MODE: MODE === "demo",
  GAS_WEB_APP_URL: BASE_CONFIG.GAS_WEB_APP_URL || "",
  DEFAULT_OFFICE_STATIC_IP: BASE_CONFIG.DEFAULT_OFFICE_STATIC_IP || "203.0.113.10",
  MAX_GPS_ACCURACY_METERS: Number(BASE_CONFIG.MAX_GPS_ACCURACY_METERS || 120),
  REQUEST_TIMEOUT_MS: 15000,
  DEMO_MAX_PROOF_BYTES: 512 * 1024,
  STORAGE_KEYS: {
    deviceUUID: "tapin_device_uuid",
    adminToken: "tapin_admin_token" + SESSION_SUFFIX,
    employeeSession: "tapin_employee_session" + SESSION_SUFFIX,
    portalRole: "tapin_portal_role" + SESSION_SUFFIX
  }
};

const OPEN_SHIFT_MAX_MS = 24 * 60 * 60 * 1000;
const EMPLOYEE_MODES = ["punch", "leave", "calendar", "correction", "payslip"];
const SUBPAGE_TITLES = { leave: "Leave", calendar: "Calendar", correction: "Correction", payslip: "Payslip" };
const EMPLOYEE_SESSION_ACTIONS = ["punch", "submitLeave", "employeeGetCalendar", "employeeGetLeaveRequests", "employeeCancelLeave", "employeeSubmitCorrection", "employeeGetCorrections", "employeeGetPayslip", "employeeLogout"];
const ADMIN_VIEWS = ["today", "employees", "config", "logs", "leaves", "calendar", "schedules", "corrections", "payroll", "more", "person", "schedule-edit"];
// Pages that need a record in memory cannot be deep-linked; reloading one lands on its list.
const ADMIN_RECORD_VIEWS = { person: "employees", "schedule-edit": "employees" };
// Which bottom-nav destination each view belongs to, and which panels a view shows.
const ADMIN_VIEW_SECTION = { today: "today", leaves: "leaves", corrections: "leaves", employees: "employees", schedules: "employees", payroll: "payroll", more: "more", logs: "more", calendar: "more", config: "more", person: "employees", "schedule-edit": "employees" };
const ADMIN_VIEW_PANELS = { today: ["today"], leaves: ["requests"], corrections: ["requests"], employees: ["employees", "schedules"], schedules: ["employees", "schedules"], payroll: ["payroll"], more: ["more"], logs: ["logs"], calendar: ["calendar"], config: ["config"], person: ["person"], "schedule-edit": ["schedule-edit"] };
const ADMIN_PAGE_TITLES = { today: "Today", leaves: "Requests", corrections: "Requests", employees: "People", schedules: "People", payroll: "Payroll", more: "More", logs: "Attendance", calendar: "Calendar", config: "Settings", person: "Person", "schedule-edit": "Schedule" };
// Where the back arrow goes from each sub-page.
const ADMIN_BACK_TARGETS = { logs: "more", calendar: "more", config: "more", person: "employees", "schedule-edit": "employees" };

const state = {
  officeStaticIp: CONFIG.DEFAULT_OFFICE_STATIC_IP,
  maxGpsAccuracyMeters: CONFIG.MAX_GPS_ACCURACY_METERS,
  deferredInstallPrompt: null,
  activeRoleTab: getRequestedRole(),
  sessionRole: "",
  employeeBinding: null,
  employeeAuthMode: "",
  employeeAuthBusy: false,
  visibleFunctionTabs: [],
  employeeMode: getEmployeeMode(),
  adminView: getAdminView(),
  punchBusy: false,
  shift: null,
  peopleFilter: "active",
  peopleStates: {},
  personTitle: "",
  requestsFilter: "pending",
  requestRows: [],
  requestsCursor: "",
  requestsQuery: 0,
  missingRows: [],
  todayDate: "",
  todayData: null,
  todayRequestId: 0,
  serverOffsetMs: 0,
  entryToken: 0,
  stageTimer: 0,
  leaveRows: [],
  leaveCursor: "",
  leaveQuery: 0,
  backendApiVersion: 0
};

const ui = {
  portalApp: document.getElementById("portal-app"),
  roleBadge: document.getElementById("role-badge"),
  logoutBtn: document.getElementById("portal-logout-btn"),
  installBtn: document.getElementById("install-btn"),
  installHint: document.getElementById("install-hint"),
  adminTopbar: document.getElementById("admin-topbar"),
  stage: document.getElementById("stage"),
  menuBtn: document.getElementById("menu-btn"),
  menuPanel: document.getElementById("menu-panel"),
  menuInstallBtn: document.getElementById("menu-install-btn"),
  menuInstallHint: document.getElementById("menu-install-hint"),
  menuLogoutBtn: document.getElementById("menu-logout-btn"),
  stateName: document.getElementById("state-name"),
  stateHeadline: document.getElementById("state-headline"),
  stateDetail: document.getElementById("state-detail"),
  punchNote: document.getElementById("punch-note"),
  punchError: document.getElementById("punch-error"),
  authName: document.getElementById("auth-name"),
  authMessage: document.getElementById("auth-message"),
  errorDetail: document.getElementById("error-detail"),
  retryBtn: document.getElementById("retry-btn"),
  subpageTitle: document.getElementById("subpage-title"),
  portalLogin: document.getElementById("portal-login"),
  portalStatus: document.getElementById("portal-status"),
  portalResult: document.getElementById("portal-result"),
  adminLoginPanel: document.getElementById("admin-login-panel"),
  employeeAuthForm: document.getElementById("employee-auth-form"),
  employeeAuthTitle: document.getElementById("employee-auth-title"),
  employeeAuthHint: document.getElementById("employee-auth-hint"),
  employeePassword: document.getElementById("employee-password"),
  employeeConfirmLabel: document.getElementById("employee-confirm-label"),
  employeeConfirmPassword: document.getElementById("employee-confirm-password"),
  employeeAuthSubmit: document.getElementById("employee-auth-submit"),
  loginForm: document.getElementById("login-form"),
  loginBtn: document.getElementById("login-btn"),
  usernameInput: document.getElementById("username-input"),
  passwordInput: document.getElementById("password-input"),
  employeeShell: document.getElementById("employee-shell"),
  punchBtn: document.getElementById("punch-btn"),
  leaveArea: document.getElementById("leave-area"),
  leaveTypeSelect: document.getElementById("leave-type"),
  leaveStartInput: document.getElementById("leave-start"),
  leaveEndInput: document.getElementById("leave-end"),
  leaveReasonTextarea: document.getElementById("leave-reason"),
  leaveBtn: document.getElementById("leave-btn"),
  leaveDuration: document.getElementById("leave-duration"),
  leaveProof: document.getElementById("leave-proof"),
  employeeLeaveHistory: document.getElementById("employee-leave-history"),
  correctionArea: document.getElementById("correction-area"),
  correctionForm: document.getElementById("correction-form"),
  employeeCorrectionHistory: document.getElementById("employee-correction-history"),
  calendarArea: document.getElementById("calendar-area"),
  empCalPrev: document.getElementById("emp-cal-prev"),
  empCalNext: document.getElementById("emp-cal-next"),
  empCalYearSel: document.getElementById("emp-cal-year"),
  empCalMonthSel: document.getElementById("emp-cal-month"),
  empCalWrap: document.getElementById("emp-cal-wrap"),
  employeeStatus: document.getElementById("status-text"),
  employeeResult: document.getElementById("result-text"),
  adminShell: document.getElementById("admin-shell"),
  adminConfigPanel: document.getElementById("admin-config-panel"),
  adminEmployeesPanel: document.getElementById("admin-employees-panel"),
  employeeForm: document.getElementById("employee-form"),
  employeeIdInput: document.getElementById("employee-id-input"),
  employeeNameInput: document.getElementById("employee-name-input"),
  employeePhoneInput: document.getElementById("employee-phone-input"),
  employeeEmailInput: document.getElementById("employee-email-input"),
  employeeDeviceInput: document.getElementById("employee-device-input"),
  employeeScheduleInput: document.getElementById("employee-schedule-input"),
  employeeSalaryInput: document.getElementById("employee-salary-input"),
  saveEmployeeBtn: document.getElementById("save-employee-btn"),
  cancelEmployeeBtn: document.getElementById("cancel-employee-btn"),
  adminLogsPanel: document.getElementById("admin-logs-panel"),
  adminCalendarPanel: document.getElementById("admin-calendar-panel"),
  configForm: document.getElementById("config-form"),
  spreadsheetIdInput: document.getElementById("spreadsheet-id-input"),
  officeIpInput: document.getElementById("office-ip-input"),
  logSheetNameInput: document.getElementById("log-sheet-name-input"),
  bindingSheetNameInput: document.getElementById("binding-sheet-name-input"),
  maxGpsInput: document.getElementById("max-gps-input"),
  leaveSheetNameInput: document.getElementById("leave-sheet-name-input"),
  reloadLogsBtn: document.getElementById("reload-logs-btn"),
  adminCalPrev: document.getElementById("admin-cal-prev"),
  adminCalNext: document.getElementById("admin-cal-next"),
  adminCalYearSel: document.getElementById("admin-cal-year"),
  adminCalMonthSel: document.getElementById("admin-cal-month"),
  adminCalWrap: document.getElementById("admin-cal-wrap"),
  adminStatus: document.getElementById("admin-status"),
  adminResult: document.getElementById("admin-result")
};
Object.assign(ui, {
  adminTodayPanel: document.getElementById("admin-today-panel"),
  toast: document.getElementById("toast"),
  logsList: document.getElementById("logs-list"),
  logsEmpty: document.getElementById("logs-empty"),
  adminRequestsPanel: document.getElementById("admin-requests-panel"),
  adminPersonPanel: document.getElementById("admin-person-panel"),
  adminScheduleEditPanel: document.getElementById("admin-schedule-edit-panel"),
  peopleList: document.getElementById("people-list"),
  peopleEmpty: document.getElementById("people-empty"),
  addPersonBtn: document.getElementById("add-person-btn"),
  personFields: document.getElementById("person-fields"),
  personError: document.getElementById("person-error"),
  personHistory: document.getElementById("person-history"),
  personPassword: document.getElementById("person-password"),
  personPasswordResult: document.getElementById("person-password-result"),
  resetEmployeePasswordBtn: document.getElementById("reset-employee-password-btn"),
  personArchive: document.getElementById("person-archive"),
  archivePersonBtn: document.getElementById("archive-person-btn"),
  addScheduleBtn: document.getElementById("add-schedule-btn"),
  scheduleDelete: document.getElementById("schedule-delete"),
  scheduleDeleteBtn: document.getElementById("schedule-delete-btn"),
  scheduleError: document.getElementById("schedule-error"),
  requestsList: document.getElementById("requests-list"),
  requestsEmpty: document.getElementById("requests-empty"),
  requestsLoadMore: document.getElementById("requests-load-more"),
  requestsPendingCount: document.getElementById("requests-pending-count"),
  addPunchBtn: document.getElementById("add-punch-btn"),
  addPunchDialog: document.getElementById("add-punch-dialog"),
  addPunchError: document.getElementById("add-punch-error"),
  addPunchCancel: document.getElementById("add-punch-cancel"),
  adminMorePanel: document.getElementById("admin-more-panel"),
  adminPageHeader: document.getElementById("admin-page-header"),
  adminPageTitle: document.getElementById("admin-page-title"),
  adminBackLink: document.getElementById("admin-back-link"),
  requestsBadge: document.getElementById("requests-badge"),
  todayPrev: document.getElementById("today-prev"),
  todayNext: document.getElementById("today-next"),
  todayReset: document.getElementById("today-reset"),
  todayDateLabel: document.getElementById("today-date-label"),
  todayHeadline: document.getElementById("today-headline"),
  todaySubline: document.getElementById("today-subline"),
  todayAttention: document.getElementById("today-attention"),
  todayGroups: document.getElementById("today-groups"),
  adminSchedulesPanel: document.getElementById("admin-schedules-panel"),
  adminPayrollPanel: document.getElementById("admin-payroll-panel")
});

let empCalYear = new Date().getFullYear();
let empCalMonth = new Date().getMonth() + 1;
let adminCalYear = new Date().getFullYear();
let adminCalMonth = new Date().getMonth() + 1;
let employees = [];
let scheduleGroups = [];

function getRequestedRole() {
  const url = new URL(window.location.href);
  const role = (url.searchParams.get("role") || document.body.dataset.entryRole || "employee").trim().toLowerCase();
  return role === "admin" ? "admin" : "employee";
}

function getEmployeeMode() {
  const mode = (new URL(window.location.href).searchParams.get("mode") || "punch").trim().toLowerCase();
  return EMPLOYEE_MODES.indexOf(mode) >= 0 ? mode : "punch";
}

function getAdminView() {
  const view = (new URL(window.location.href).searchParams.get("view") || "today").trim().toLowerCase();
  if (ADMIN_RECORD_VIEWS[view]) return ADMIN_RECORD_VIEWS[view];
  return ADMIN_VIEWS.indexOf(view) >= 0 ? view : "today";
}

function getOrCreateDeviceUUID() {
  const key = CONFIG.STORAGE_KEYS.deviceUUID;
  const existing = localStorage.getItem(key);
  if (existing) {
    return existing;
  }
  const uuid = generateUUID();
  localStorage.setItem(key, uuid);
  return uuid;
}

function generateUUID() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (char) {
    const rand = (Math.random() * 16) | 0;
    const value = char === "x" ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

function getAdminToken() {
  return sessionStorage.getItem(CONFIG.STORAGE_KEYS.adminToken) || "";
}

function setAdminToken(token) {
  if (!token) {
    sessionStorage.removeItem(CONFIG.STORAGE_KEYS.adminToken);
    return;
  }
  sessionStorage.setItem(CONFIG.STORAGE_KEYS.adminToken, token);
}

function getStoredPortalRole() {
  const role = (sessionStorage.getItem(CONFIG.STORAGE_KEYS.portalRole) || "").trim().toLowerCase();
  return role === "admin" || role === "employee" ? role : "";
}

function setStoredPortalRole(role) {
  if (!role) {
    sessionStorage.removeItem(CONFIG.STORAGE_KEYS.portalRole);
    return;
  }
  sessionStorage.setItem(CONFIG.STORAGE_KEYS.portalRole, role);
}

function getEmployeeSession() {
  try {
    const raw = sessionStorage.getItem(CONFIG.STORAGE_KEYS.employeeSession);
    if (!raw) {
      return null;
    }
    const data = JSON.parse(raw);
    if (!data || !data.deviceUUID || !data.token) {
      return null;
    }
    return data;
  } catch (_error) {
    return null;
  }
}

function setEmployeeSession(binding) {
  if (!binding || !binding.deviceUUID || !binding.token) {
    sessionStorage.removeItem(CONFIG.STORAGE_KEYS.employeeSession);
    return;
  }
  sessionStorage.setItem(
    CONFIG.STORAGE_KEYS.employeeSession,
    JSON.stringify({
      employeeName: binding.employeeName || "",
      deviceUUID: binding.deviceUUID,
      token: binding.token,
      expiresAt: binding.expiresAt || ""
    })
  );
}

function clearEmployeeSession() {
  sessionStorage.removeItem(CONFIG.STORAGE_KEYS.employeeSession);
}

function setPortalStatus(text) {
  if (ui.portalStatus) {
    ui.portalStatus.textContent = text;
  }
}

function setPortalResult(text, isError) {
  setFeedback(ui.portalResult, text, isError);
}

function setEmployeeStatus(text) {
  if (ui.employeeStatus) {
    ui.employeeStatus.textContent = text;
  }
}

function setEmployeeResult(text, isError) {
  setFeedback(ui.employeeResult, text, isError);
}

function setAdminStatus(text) {
  if (ui.adminStatus) {
    ui.adminStatus.textContent = text;
  }
}

function setAdminResult(text, isError) {
  setFeedback(ui.adminResult, text, isError);
  if (text) showToast(text, isError);
}

// A short message that stays on screen long enough to read, and is not wiped by the next screen load.
let toastTimer = 0;
function showToast(message, isError) {
  const toast = ui.toast;
  if (!toast || !message) return;
  toast.textContent = String(message);
  toast.classList.toggle("is-error", Boolean(isError));
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(function () { toast.hidden = true; }, isError ? 7000 : 3500);
}

function setFeedback(element, text, isError) {
  if (!element) {
    return;
  }
  element.textContent = String(text || "");
  element.classList.remove("error", "success");
  if (text) {
    element.classList.add(isError ? "error" : "success");
  }
}

function setAuthMessage(text, isError) {
  const element = ui.authMessage;
  if (!element) return;
  element.textContent = String(text || "");
  element.hidden = !text;
  element.classList.toggle("stage-error", Boolean(isError));
  element.classList.toggle("stage-note", !isError);
}

function setBusy(isBusy) {
  [ui.employeeAuthSubmit, ui.employeePassword, ui.employeeConfirmPassword].forEach(function (element) {
    if (element) element.disabled = isBusy;
  });
  if (ui.employeeAuthSubmit) {
    if (isBusy) ui.employeeAuthSubmit.setAttribute("aria-busy", "true");
    else ui.employeeAuthSubmit.removeAttribute("aria-busy");
  }
  if (ui.leaveBtn) {
    ui.leaveBtn.disabled = isBusy;
    ui.leaveBtn.textContent = isBusy ? "Working..." : "Submit leave request";
  }
}

function setAdminLoginBusy(isBusy) {
  if (!ui.loginBtn) {
    return;
  }
  ui.loginBtn.disabled = isBusy;
  if (isBusy) ui.loginBtn.setAttribute("aria-busy", "true");
  else ui.loginBtn.removeAttribute("aria-busy");
}

function ensureBackendConfigured() {
  if (CONFIG.DEMO_MODE) {
    if (!window.TAPIN_DEMO || typeof window.TAPIN_DEMO.request !== "function") {
      throw new Error("Demo runtime could not load. Reload this page to try again.");
    }
    return;
  }
  if (!CONFIG.GAS_WEB_APP_URL) {
    throw new Error("Set GAS_WEB_APP_URL in web/config.js first");
  }
}

async function postToBackend(payload) {
  ensureBackendConfigured();
  if (EMPLOYEE_SESSION_ACTIONS.includes(payload.action)) {
    const session = getEmployeeSession();
    payload = Object.assign({}, payload, { employeeToken: session ? session.token : "" });
  }
  if (state.backendApiVersion < 2) {
    const error = new Error("Backend update required. Ask your administrator to deploy and verify API version 2 before using this app.");
    error.preSubmission = true;
    throw error;
  }
  if (CONFIG.DEMO_MODE) return requestDemo(payload);
  const response = await fetch(CONFIG.GAS_WEB_APP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=utf-8"
    },
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_error) {
    throw new Error("Invalid server response");
  }
  if (!response.ok || !data.ok) {
    const error = new Error(data.message || "Request failed");
    error.backendRejected = data.ok === false;
    throw error;
  }
  return data;
}

async function getFromBackend(action) {
  ensureBackendConfigured();
  if (CONFIG.DEMO_MODE) return requestDemo({ action: action });
  const url = new URL(CONFIG.GAS_WEB_APP_URL);
  url.searchParams.set("action", action);
  const response = await fetch(url.toString(), { cache: "no-store" });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_error) {
    throw new Error("Invalid server response");
  }
  if (!response.ok || !data.ok) {
    throw new Error(data.message || "Server request failed");
  }
  return data;
}

async function requestDemo(payload) {
  const data = await window.TAPIN_DEMO.request(payload);
  if (!data || !data.ok) {
    const error = new Error((data && data.message) || "Demo request failed");
    error.backendRejected = !!data && data.ok === false;
    throw error;
  }
  return data;
}

async function fetchPublicConfig() {
  if (!CONFIG.DEMO_MODE && !CONFIG.GAS_WEB_APP_URL) {
    return;
  }
  const data = await getFromBackend("publicConfig");
  state.backendApiVersion = Number(data.apiVersion || (data.config && data.config.apiVersion) || 0);
  if (data.config && data.config.officeStaticIp) {
    state.officeStaticIp = data.config.officeStaticIp;
  }
  if (data.config && Number.isFinite(Number(data.config.maxGpsAccuracyMeters))) {
    state.maxGpsAccuracyMeters = Number(data.config.maxGpsAccuracyMeters);
  }
}

async function fetchNetworkTimestamp() {
  const data = await getFromBackend("serverTime");
  const timestamp = Number(data.serverTimestampMs);
  if (!Number.isFinite(timestamp)) {
    throw new Error("Could not get server time");
  }
  return Math.round(timestamp);
}

async function resolveEmployeeSession() {
  const deviceUUID = getOrCreateDeviceUUID();
  const session = getEmployeeSession();
  const data = await postToBackend({
    action: "employeeResolveSession",
    deviceUUID: deviceUUID,
    employeeToken: session ? session.token : ""
  });
  if (!data.isRegistered) {
    return {
      isRegistered: false,
      employeeName: "",
      deviceUUID: deviceUUID
    };
  }
  return {
    isRegistered: true,
    employeeName: data.employeeName || "",
    deviceUUID: data.deviceUUID || deviceUUID,
    requiresPasswordSetup: data.requiresPasswordSetup === true,
    isAuthenticated: data.isAuthenticated === true,
    token: data.isAuthenticated && session ? session.token : "",
    expiresAt: session ? session.expiresAt : "",
    shift: data.shift || null,
    serverTime: data.serverTime || ""
  };
}

function setRoleTabActive(role) {
  state.activeRoleTab = role === "admin" ? "admin" : "employee";
  const isEmployee = state.activeRoleTab === "employee";

  if (ui.employeeRoleTab) {
    ui.employeeRoleTab.classList.toggle("active", isEmployee);
    ui.employeeRoleTab.setAttribute("aria-pressed", isEmployee ? "true" : "false");
  }
  if (ui.adminRoleTab) {
    ui.adminRoleTab.classList.toggle("active", !isEmployee);
    ui.adminRoleTab.setAttribute("aria-pressed", !isEmployee ? "true" : "false");
  }
  if (ui.employeeLoginPanel) {
    ui.employeeLoginPanel.hidden = !isEmployee;
  }
  if (ui.adminLoginPanel) {
    ui.adminLoginPanel.hidden = isEmployee;
  }
}

function setEmployeeModeActive(mode) {
  if (ui.modePunchLink) {
    ui.modePunchLink.classList.toggle("active", mode === "punch");
    ui.modePunchLink.setAttribute("aria-current", mode === "punch" ? "page" : "false");
  }
  if (ui.modeLeaveLink) {
    ui.modeLeaveLink.classList.toggle("active", mode === "leave");
    ui.modeLeaveLink.setAttribute("aria-current", mode === "leave" ? "page" : "false");
  }
  if (ui.modeCalendarLink) {
    ui.modeCalendarLink.classList.toggle("active", mode === "calendar");
    ui.modeCalendarLink.setAttribute("aria-current", mode === "calendar" ? "page" : "false");
  }
  if (ui.modeCorrectionLink) {
    ui.modeCorrectionLink.classList.toggle("active", mode === "correction");
    ui.modeCorrectionLink.setAttribute("aria-current", mode === "correction" ? "page" : "false");
  }
}

function setAdminViewActive(view) {
  const section = ADMIN_VIEW_SECTION[view];
  document.querySelectorAll(".admin-nav-link").forEach(function (link) {
    const active = link.dataset.adminSection === section;
    link.classList.toggle("active", active);
    link.setAttribute("aria-current", active ? "page" : "false");
  });
}

function updateTopbar() {
  const isAuthenticated = Boolean(state.sessionRole);
  if (ui.roleBadge) {
    ui.roleBadge.hidden = !isAuthenticated;
    ui.roleBadge.textContent = state.sessionRole === "admin" ? "Admin" : "Employee";
  }
  if (ui.logoutBtn) {
    ui.logoutBtn.hidden = !isAuthenticated;
  }
  if (ui.portalApp) {
    ui.portalApp.classList.toggle("is-admin", state.sessionRole === "admin");
  }
  const adminView = state.sessionRole === "admin" || (state.sessionRole === "" && state.activeRoleTab === "admin");
  document.body.dataset.view = adminView ? "admin" : "employee";
  if (ui.adminTopbar) ui.adminTopbar.hidden = state.sessionRole !== "admin";
  if (ui.menuLogoutBtn) ui.menuLogoutBtn.hidden = state.sessionRole !== "employee";
}

function setStage(name) {
  if (!ui.stage) return;
  ui.stage.hidden = !name;
  if (name) ui.stage.dataset.state = name;
  document.body.dataset.stage = name || "none";
  // The first real screen appears instantly; color transitions only apply to later state changes.
  if (name && name !== "loading" && !ui.stage.classList.contains("is-animated")) {
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () { ui.stage.classList.add("is-animated"); });
    });
  }
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute("content", name === "working" ? "#173e35" : "#f4f8f7");
  if (name !== "working" && name !== "out") closeMenu();
  syncStageTimer();
}

function closeMenu() {
  if (!ui.menuPanel || ui.menuPanel.hidden) return;
  ui.menuPanel.hidden = true;
  if (ui.menuBtn) ui.menuBtn.setAttribute("aria-expanded", "false");
}

function toggleMenu() {
  if (!ui.menuPanel) return;
  const open = ui.menuPanel.hidden;
  ui.menuPanel.hidden = !open;
  if (ui.menuBtn) ui.menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

function serverNow() {
  return Date.now() + state.serverOffsetMs;
}

function applyShift(shift, serverTime) {
  state.shift = shift && typeof shift === "object"
    ? { isOpen: shift.isOpen === true, startedAt: String(shift.startedAt || ""), missingClockOut: shift.missingClockOut === true }
    : null;
  const serverMs = Date.parse(serverTime);
  if (Number.isFinite(serverMs)) state.serverOffsetMs = serverMs - Date.now();
}

function formatClock(ms) {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatElapsed(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? hours + "h " + String(minutes).padStart(2, "0") + "m" : minutes + "m";
}

function renderStateDetail() {
  const detail = ui.stateDetail;
  if (!detail) return;
  const shift = state.shift;
  const startedMs = shift ? Date.parse(shift.startedAt) : NaN;
  if (shift && shift.isOpen && Number.isFinite(startedMs)) {
    const elapsed = serverNow() - startedMs;
    if (elapsed > OPEN_SHIFT_MAX_MS) {
      state.shift = { isOpen: false, startedAt: shift.startedAt, missingClockOut: true };
      renderPunchStage();
      return;
    }
    detail.textContent = "Since " + formatClock(startedMs) + " · " + formatElapsed(elapsed);
    return;
  }
  detail.textContent = "";
  if (shift && shift.missingClockOut && Number.isFinite(startedMs)) {
    const day = new Date(startedMs).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    detail.append("No clock-out was recorded for your shift on " + day + ". ");
    const link = document.createElement("a");
    link.href = "./index.html?mode=correction";
    link.dataset.employeeMode = "correction";
    link.textContent = "Request a correction";
    detail.append(link);
    return;
  }
  detail.textContent = "Tap below when you start work.";
}

function renderPunchStage() {
  const working = Boolean(state.shift && state.shift.isOpen);
  setStage(working ? "working" : "out");
  if (ui.stateName) ui.stateName.textContent = (state.employeeBinding && state.employeeBinding.employeeName) || "";
  if (ui.stateHeadline) ui.stateHeadline.textContent = working ? "Working" : "Off the clock";
  if (ui.punchBtn) {
    ui.punchBtn.textContent = working ? "Clock out" : "Clock in";
    ui.punchBtn.disabled = state.punchBusy;
  }
  renderStateDetail();
}

function syncStageTimer() {
  const running = Boolean(ui.stage && !ui.stage.hidden && ui.stage.dataset.state === "working");
  if (running && !state.stageTimer) {
    state.stageTimer = window.setInterval(renderStateDetail, 30000);
  } else if (!running && state.stageTimer) {
    window.clearInterval(state.stageTimer);
    state.stageTimer = 0;
  }
}

function setPunchNote(text) {
  if (!ui.punchNote) return;
  ui.punchNote.textContent = String(text || "");
  ui.punchNote.hidden = !text;
}

function setPunchError(text) {
  if (!ui.punchError) return;
  ui.punchError.textContent = String(text || "");
  ui.punchError.hidden = !text;
}

function showStageError(message) {
  if (ui.errorDetail) ui.errorDetail.textContent = message || "Something went wrong. Try again.";
  setStage("error");
}

function navigateEmployee(mode) {
  if (state.sessionRole !== "employee") return;
  state.employeeMode = EMPLOYEE_MODES.indexOf(mode) >= 0 ? mode : "punch";
  closeMenu();
  renderEmployeeShell();
  updateUrlForEmployeeMode(state.employeeMode);
  window.scrollTo(0, 0);
}

function updateVisibleTabs(role) {
  if (role === "admin") {
    state.visibleFunctionTabs = ADMIN_VIEWS.slice();
    return;
  }
  if (role === "employee") {
    state.visibleFunctionTabs = EMPLOYEE_MODES.slice();
    return;
  }
  state.visibleFunctionTabs = [];
}

function showPortalLogin(role, options) {
  const nextRole = role === "admin" ? "admin" : "employee";
  const settings = options || {};

  state.sessionRole = "";
  state.employeeBinding = null;
  state.shift = null;
  resetEmployeeAuth();
  updateVisibleTabs("");

  if (ui.employeeShell) {
    ui.employeeShell.hidden = true;
  }
  if (ui.adminShell) {
    ui.adminShell.hidden = true;
  }

  setRoleTabActive(nextRole);
  updateTopbar();

  if (nextRole === "admin") {
    if (ui.portalLogin) ui.portalLogin.hidden = false;
    setStage(null);
    setPortalStatus(settings.status || "Sign in as an admin");
    setPortalResult(settings.result || "", Boolean(settings.isError));
    if (ui.usernameInput && typeof ui.usernameInput.focus === "function") ui.usernameInput.focus();
    return;
  }
  if (ui.portalLogin) ui.portalLogin.hidden = true;
  void showEmployeeEntry(settings);
}

// Decides which signed-out screen an employee sees: new device, set password, or sign in.
async function showEmployeeEntry(settings) {
  const token = ++state.entryToken;
  setStage("loading");
  try {
    const binding = await resolveEmployeeSession();
    if (token !== state.entryToken || state.sessionRole) return;
    if (!binding.isRegistered) {
      clearEmployeeSession();
      setStoredPortalRole("");
      setStage("unregistered");
      return;
    }
    if (binding.isAuthenticated) {
      enterEmployeePortal(binding);
      return;
    }
    clearEmployeeSession();
    setStoredPortalRole("");
    showEmployeeAuth(binding.requiresPasswordSetup ? "setup" : "login", binding.employeeName);
    if (settings && settings.result) setAuthMessage(settings.result, Boolean(settings.isError));
  } catch (error) {
    if (token !== state.entryToken || state.sessionRole) return;
    showStageError(error.message || "Could not reach the server.");
  }
}

function renderEmployeeShell() {
  const mode = EMPLOYEE_MODES.indexOf(state.employeeMode) >= 0 ? state.employeeMode : "punch";
  const home = mode === "punch";

  if (ui.employeeShell) ui.employeeShell.hidden = home;
  if (ui.leaveArea) {
    ui.leaveArea.hidden = mode !== "leave";
  }
  if (ui.calendarArea) {
    ui.calendarArea.hidden = mode !== "calendar";
  }
  if (ui.correctionArea) ui.correctionArea.hidden = mode !== "correction";
  const payslipArea = document.getElementById("payslip-area");
  if (payslipArea) payslipArea.hidden = mode !== "payslip";
  if (ui.subpageTitle && !home) ui.subpageTitle.textContent = SUBPAGE_TITLES[mode];

  if (home) {
    renderPunchStage();
    return;
  }
  setStage(null);
  setEmployeeResult("", false);
  if (mode === "leave") {
    setEmployeeStatus("Complete the leave form to submit a request");
    void loadEmployeeLeaves();
  } else if (mode === "calendar") {
    setEmployeeStatus("Loading your calendar...");
    loadEmployeeCalendar();
  } else if (mode === "correction") {
    setEmployeeStatus("Request a correction for a missing or wrong punch");
    void loadEmployeeCorrections();
  } else if (mode === "payslip") {
    void loadEmployeePayslip();
  }
}

function renderAdminShell() {
  const view = ADMIN_VIEWS.indexOf(state.adminView) >= 0 ? state.adminView : "today";
  setAdminViewActive(view);
  const shown = ADMIN_VIEW_PANELS[view];
  const panels = {
    today: ui.adminTodayPanel, more: ui.adminMorePanel, employees: ui.adminEmployeesPanel, config: ui.adminConfigPanel, logs: ui.adminLogsPanel,
    requests: ui.adminRequestsPanel, calendar: ui.adminCalendarPanel, schedules: ui.adminSchedulesPanel, payroll: ui.adminPayrollPanel,
    person: ui.adminPersonPanel, "schedule-edit": ui.adminScheduleEditPanel
  };
  Object.keys(panels).forEach(function (key) {
    if (panels[key]) panels[key].hidden = shown.indexOf(key) < 0;
  });
  if (ui.adminPageTitle) ui.adminPageTitle.textContent = (view === "person" || view === "schedule-edit") && state.personTitle ? state.personTitle : ADMIN_PAGE_TITLES[view];
  if (ui.adminPageHeader) ui.adminPageHeader.hidden = view === "today";
  if (ui.adminBackLink) {
    const target = ADMIN_BACK_TARGETS[view];
    ui.adminBackLink.hidden = !target;
    if (target) {
      ui.adminBackLink.dataset.adminView = target;
      ui.adminBackLink.href = "./index.html?role=admin&view=" + target;
      ui.adminBackLink.setAttribute("aria-label", "Back to " + ADMIN_PAGE_TITLES[target]);
    }
  }
  syncTodayTimer();
}

function updateUrlForEmployeeMode(mode) {
  const url = new URL(window.location.href);
  url.searchParams.delete("role");
  url.searchParams.delete("view");
  url.searchParams.set("mode", mode);
  window.history.replaceState({}, "", url.toString());
}

function updateUrlForAdminView(view) {
  const url = new URL(window.location.href);
  url.searchParams.delete("mode");
  url.searchParams.set("role", "admin");
  url.searchParams.set("view", ADMIN_RECORD_VIEWS[view] || view);
  window.history.replaceState({}, "", url.toString());
}

function updateUrlForLogin(role) {
  const url = new URL(window.location.href);
  url.searchParams.delete("view");
  if (role === "admin") {
    url.searchParams.delete("mode");
    url.searchParams.set("role", "admin");
  } else {
    url.searchParams.delete("role");
  }
  window.history.replaceState({}, "", url.toString());
}

function enterEmployeePortal(binding) {
  state.sessionRole = "employee";
  state.employeeBinding = binding;
  updateVisibleTabs("employee");
  setEmployeeSession(binding);
  setStoredPortalRole("employee");

  if (ui.portalLogin) {
    ui.portalLogin.hidden = true;
  }
  if (ui.adminShell) {
    ui.adminShell.hidden = true;
  }

  applyShift(binding.shift, binding.serverTime);
  setAuthMessage("", false);
  setPunchError("");
  setPunchNote("");

  if (state.employeeMode === "calendar") {
    initEmpCalSelects(empCalYear, empCalMonth);
  }
  if (EMPLOYEE_MODES.indexOf(state.employeeMode) === -1) {
    state.employeeMode = "punch";
  }
  renderEmployeeShell();
  updateTopbar();
}

async function enterAdminPortal() {
  state.sessionRole = "admin";
  updateVisibleTabs("admin");
  setStoredPortalRole("admin");

  if (ui.portalLogin) {
    ui.portalLogin.hidden = true;
  }
  if (ui.employeeShell) {
    ui.employeeShell.hidden = true;
  }
  if (ui.adminShell) {
    ui.adminShell.hidden = false;
  }

  updateTopbar();
  renderAdminShell();
  initCalSelects(ui.adminCalYearSel, ui.adminCalMonthSel, adminCalYear, adminCalMonth);

  const loading = document.getElementById("portal-loading");
  if (loading) loading.hidden = true;
  updateUrlForAdminView(state.adminView);
  if (state.adminView !== "today") void refreshRequestsBadge();
  return loadAdminView(state.adminView);
}

// One schedule request, shared with the people list that waits for it.
function loadPeopleAndSchedules() {
  const schedules = loadSchedules();
  return Promise.all([schedules, loadEmployees(schedules)]);
}

async function loadAdminView(view) {
  const loaders = {
    today: loadAdminToday,
    more: function () { return Promise.resolve(); },
    person: function () { return Promise.resolve(); },
    "schedule-edit": function () { return Promise.resolve(); },
    employees: loadPeopleAndSchedules,
    config: loadConfig,
    logs: loadLogs,
    leaves: loadAdminRequests,
    calendar: function () { return loadAdminCalendar(true); },
    schedules: loadPeopleAndSchedules,
    corrections: loadAdminRequests,
    payroll: loadPayroll
  };
  const token = getAdminToken();
  setAdminStatus("Loading " + view + "...");
  setAdminResult("", false);
  try {
    await loaders[view]();
    if (state.sessionRole === "admin" && state.adminView === view && getAdminToken() === token) {
    setAdminStatus("Up to date");
      setAdminResult("", false);
    }
    return true;
  } catch (error) {
    // Ignore responses from a session that has since been replaced or signed out.
    if (state.sessionRole !== "admin" || getAdminToken() !== token) return false;
    const message = error.message || "Unknown error";
    if (message === "Admin session expired" || message === "Admin token is required") {
      setAdminToken("");
      setStoredPortalRole("");
      showPortalLogin("admin", {
        status: "Admin session expired", result: message, isError: true
      });
      return false;
    }
    if (state.adminView === view) {
      setAdminStatus("Could not load " + view);
      setAdminResult(message, true);
    }
    return true;
  }
}

function isStandaloneMode() {
  if (window.matchMedia("(display-mode: standalone)").matches) {
    return true;
  }
  return window.navigator.standalone === true;
}

function isIosSafari() {
  const ua = navigator.userAgent.toLowerCase();
  const isIos = /iphone|ipad|ipod/.test(ua);
  const isSafari = /safari/.test(ua) && !/crios|fxios|edgios|opios/.test(ua);
  return isIos && isSafari;
}

function installButtons() {
  return [ui.installBtn, ui.menuInstallBtn].filter(Boolean);
}

function setInstallHint(text) {
  const value = String(text || "").trim();
  [ui.installHint, ui.menuInstallHint].forEach(function (hint) {
    if (!hint) return;
    hint.textContent = value;
    hint.hidden = value.length === 0;
  });
}

function setInstallButtons(visible, enabled) {
  installButtons().forEach(function (button) {
    button.hidden = !visible;
    button.disabled = !enabled;
  });
}

function hideInstallEntry() {
  setInstallButtons(false, true);
  setInstallHint("");
}

function initInstallEntry() {
  if (!installButtons().length) {
    return;
  }
  if (isStandaloneMode()) {
    hideInstallEntry();
    return;
  }

  setInstallButtons(false, false);
  setInstallHint("");

  if (isIosSafari()) {
    setInstallButtons(true, true);
    setInstallHint("On iOS, tap Share, then Add to Home Screen");
    installButtons().forEach(function (button) {
      button.addEventListener("click", function () {
        setInstallHint("In Safari, tap Share, then Add to Home Screen");
      });
    });
    return;
  }

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    setInstallButtons(true, true);
    setInstallHint("Add TapIn to your Home Screen for quick access");
  });

  window.addEventListener("appinstalled", function () {
    state.deferredInstallPrompt = null;
    hideInstallEntry();
    if (state.sessionRole === "admin") {
      setAdminStatus("Added to Home Screen");
      return;
    }
    if (state.sessionRole === "employee") {
      setEmployeeStatus("Added to Home Screen");
    }
  });

  installButtons().forEach(function (button) {
    button.addEventListener("click", async function () {
      if (!state.deferredInstallPrompt) {
        setInstallHint("This browser did not offer an install prompt. Try Chrome or Edge.");
        return;
      }
      const promptEvent = state.deferredInstallPrompt;
      state.deferredInstallPrompt = null;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") {
        hideInstallEntry();
        return;
      }
      setInstallButtons(true, true);
      setInstallHint("Installation canceled. You can try again.");
    });
  });
}

async function getPublicIP() {
  if (CONFIG.DEMO_MODE) return state.officeStaticIp;
  const endpoints = ["https://api.ipify.org?format=json", "https://api64.ipify.org?format=json"];
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, CONFIG.REQUEST_TIMEOUT_MS / endpoints.length);
    try {
      const response = await fetch(endpoint, { signal: controller.signal });
      if (!response.ok) throw new Error("IP service returned an error");
      const data = await response.json();
      if (!data || typeof data.ip !== "string" || !data.ip.trim()) throw new Error("Could not read your IP address");
      return data.ip.trim();
    } catch (_error) {
      // Retry only the read-only IP lookup, never the punch submission.
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Could not get your public IP address. No punch was submitted. Check your connection or switch networks, then try again.");
}

function getCurrentPosition() {
  if (CONFIG.DEMO_MODE) {
    return Promise.resolve({
      coords: { latitude: 3.139, longitude: 101.6869, accuracy: Math.min(5, state.maxGpsAccuracyMeters) }
    });
  }
  return new Promise(function (resolve, reject) {
    if (!navigator.geolocation) {
      reject(new Error("This browser does not support location"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      function () {
        reject(new Error("Could not get your location. Check location permissions."));
      },
      {
        enableHighAccuracy: true,
        timeout: CONFIG.REQUEST_TIMEOUT_MS,
        maximumAge: 0
      }
    );
  });
}

function toFixedNumber(value) {
  return Number(Number(value).toFixed(7));
}

async function maybeNotifyArrival(locationStatus) {
  if (CONFIG.DEMO_MODE || !("Notification" in window) || locationStatus !== "Office") {
    return;
  }
  if (Notification.permission === "default") {
    await Notification.requestPermission();
  }
  if (Notification.permission === "granted") {
    new Notification("TapIn", {
      body: "Clock-in completed",
      tag: "tapin-arrival"
    });
  }
}

function resetEmployeeAuth() {
  state.employeeAuthMode = "";
  if (ui.employeePassword) ui.employeePassword.value = "";
  if (ui.employeeConfirmPassword) ui.employeeConfirmPassword.value = "";
  setAuthMessage("", false);
}

function showEmployeeAuth(mode, employeeName) {
  state.employeeAuthMode = mode;
  const setup = mode === "setup";
  setStage(setup ? "setup" : "signin");
  if (ui.authName) ui.authName.textContent = employeeName || "";
  ui.employeeAuthTitle.textContent = setup ? "Set your password" : "Sign in";
  ui.employeeAuthHint.textContent = setup ? "Use 8–128 characters. You will use it to sign in." : "";
  ui.employeePassword.autocomplete = setup ? "new-password" : "current-password";
  ui.employeeConfirmLabel.hidden = !setup;
  ui.employeeConfirmPassword.required = setup;
  ui.employeeConfirmPassword.disabled = !setup;
  ui.employeeAuthSubmit.textContent = setup ? "Set password" : "Sign in";
  ui.employeePassword.value = "";
  ui.employeeConfirmPassword.value = "";
  setAuthMessage("", false);
  ui.employeePassword.focus();
}

async function handleEmployeeAuthSubmit(event) {
  event.preventDefault();
  if (state.employeeAuthBusy || !state.employeeAuthMode) return;
  const setup = state.employeeAuthMode === "setup";
  const password = ui.employeePassword.value;
  if (password.length < 8 || password.length > 128) {
    setAuthMessage("Use a password with 8–128 characters", true);
    return;
  }
  if (setup && password !== ui.employeeConfirmPassword.value) {
    setAuthMessage("Passwords do not match", true);
    return;
  }
  state.employeeAuthBusy = true;
  setBusy(true);
  setAuthMessage("", false);
  try {
    const payload = { action: setup ? "employeeSetupPassword" : "employeeLogin", deviceUUID: getOrCreateDeviceUUID(), password: password };
    if (setup) payload.confirmPassword = ui.employeeConfirmPassword.value;
    const data = await postToBackend(payload);
    if (setup) {
      clearEmployeeSession();
      setStoredPortalRole("");
      showEmployeeAuth("login", ui.authName ? ui.authName.textContent : "");
      setAuthMessage("Password set. Sign in to continue.", false);
    } else {
      if (!data.token || !data.isAuthenticated) throw new Error("Could not verify your sign-in. Try again.");
      resetEmployeeAuth();
      enterEmployeePortal(data);
      setEmployeeResult("", false);
      updateUrlForEmployeeMode(state.employeeMode);
    }
  } catch (error) {
    setAuthMessage(error.message || "Unknown error", true);
  } finally {
    ui.employeePassword.value = "";
    ui.employeeConfirmPassword.value = "";
    state.employeeAuthBusy = false;
    setBusy(false);
    ui.employeeConfirmPassword.disabled = state.employeeAuthMode !== "setup";
    if (state.employeeAuthMode) ui.employeePassword.focus();
  }
}

async function submitPunch(payload) {
  try { return await postToBackend(payload); }
  catch (error) { error.punchUnconfirmed = !error.backendRejected && !error.preSubmission; throw error; }
}

function setPunchBusy(busy) {
  state.punchBusy = busy;
  if (!ui.punchBtn) return;
  ui.punchBtn.disabled = busy;
  if (busy) ui.punchBtn.setAttribute("aria-busy", "true");
  else ui.punchBtn.removeAttribute("aria-busy");
}

// The server's answer decides what the screen shows, so after a lost response we ask it instead of guessing.
async function recoverUnconfirmedPunch(punchType) {
  setPunchNote("Checking whether your punch went through...");
  try {
    const binding = await resolveEmployeeSession();
    if (!binding.isAuthenticated) {
      showPortalLogin("employee", { result: "Your session expired. Sign in again.", isError: true });
      return;
    }
    applyShift(binding.shift, binding.serverTime);
    renderPunchStage();
    const recorded = Boolean(state.shift && state.shift.isOpen) === (punchType === "in");
    if (recorded) setPunchNote(punchType === "in" ? "Your clock-in was recorded." : "Your clock-out was recorded.");
    else { setPunchNote(""); setPunchError("Your punch was not recorded. Try again."); }
  } catch (_error) {
    setPunchNote("");
    setPunchError("We could not confirm your last punch. Check your connection, then reopen the app to see your current status.");
  }
}

async function handlePunch() {
  if (state.sessionRole !== "employee" || !getEmployeeSession()) {
    showPortalLogin("employee", { result: "Sign in before clocking in or out", isError: true });
    return;
  }
  if (state.punchBusy) return;
  const punchType = state.shift && state.shift.isOpen ? "out" : "in";
  setPunchBusy(true);
  setPunchError("");
  setPunchNote("");

  try {
    const deviceUUID = getOrCreateDeviceUUID();
    if (!CONFIG.DEMO_MODE && window.location.protocol !== "https:" && window.location.hostname !== "localhost") {
      throw new Error("Use HTTPS to clock in securely");
    }

    if (CONFIG.DEMO_MODE) await fetchPublicConfig();
    setPunchNote(CONFIG.DEMO_MODE ? "Using simulated office IP and GPS..." : "Checking your location...");
    const position = await getCurrentPosition().then(function (result) {
      const coords = result && result.coords;
      return coords && Number.isFinite(coords.latitude) && Math.abs(coords.latitude) <= 90 &&
        Number.isFinite(coords.longitude) && Math.abs(coords.longitude) <= 180 ? result : null;
    }, function () { return null; });
    const ip = position ? "" : await getPublicIP();
    let latitude = "";
    let longitude = "";
    let accuracy = "";
    if (position) {
      latitude = position.coords.latitude;
      longitude = position.coords.longitude;
      accuracy = position.coords.accuracy;
    }
    const requestTimestamp = await fetchNetworkTimestamp();

    setPunchNote(punchType === "in" ? "Clocking in..." : "Clocking out...");
    const result = await submitPunch({
      action: "punch",
      punchType: punchType,
      requestId: generateUUID(),
      requestTimestamp: requestTimestamp,
      deviceUUID: deviceUUID,
      ipAddress: ip,
      latitude: latitude === "" ? "" : toFixedNumber(latitude),
      longitude: longitude === "" ? "" : toFixedNumber(longitude),
      accuracyMeters: accuracy === "" ? "" : Math.round(accuracy),
      originProtocol: window.location.protocol.replace(":", ""),
      originHost: window.location.hostname,
      userAgent: navigator.userAgent,
      appVersion: "1.4.0"
    });
    applyShift(result.shift || { isOpen: punchType === "in", startedAt: result.serverTime || "", missingClockOut: false }, result.serverTime);
    renderPunchStage();
    const stamp = Number.isFinite(Date.parse(result.serverTime)) ? " at " + formatClock(Date.parse(result.serverTime)) : "";
    setPunchNote((punchType === "in" ? "Clocked in" : "Clocked out") + stamp);
    if (punchType === "in") {
      try { await maybeNotifyArrival(result.locationStatus); } catch (_error) { /* Optional notification cannot change a confirmed punch. */ }
    }
  } catch (error) {
    if (error.punchUnconfirmed) {
      await recoverUnconfirmedPunch(punchType);
    } else if (/session|sign in/i.test(error.message || "")) {
      showPortalLogin("employee", { result: error.message, isError: true });
    } else {
      setPunchNote("");
      setPunchError(error.message || "An unknown error occurred");
      if (/already clocked in|before clocking out/i.test(error.message || "")) await syncShiftFromServer();
    }
  } finally {
    setPunchBusy(false);
  }
}

// The screen was out of step with the server (for example a correction was approved); show the server's state.
async function syncShiftFromServer() {
  try {
    const binding = await resolveEmployeeSession();
    if (!binding.isAuthenticated) return;
    applyShift(binding.shift, binding.serverTime);
    renderPunchStage();
  } catch (_error) {
    // Keep the current screen; the error message above already tells the employee what happened.
  }
}

async function handleLeaveSubmit() {
  const deviceUUID = getOrCreateDeviceUUID();
  const leaveType = ui.leaveTypeSelect ? ui.leaveTypeSelect.value : "";
  const startDate = ui.leaveStartInput ? ui.leaveStartInput.value : "";
  const endDate = ui.leaveEndInput ? ui.leaveEndInput.value : "";
  const reason = ui.leaveReasonTextarea ? ui.leaveReasonTextarea.value.trim() : "";

  if (!leaveType) {
    setEmployeeResult("Select a leave type", true);
    return;
  }
  if (!startDate) {
    setEmployeeResult("Select a start date", true);
    return;
  }
  if (!endDate) {
    setEmployeeResult("Select an end date", true);
    return;
  }
  if (endDate < startDate) {
    setEmployeeResult("End date cannot be before start date", true);
    return;
  }
  if (leaveType === "sick" && !(ui.leaveProof && ui.leaveProof.files.length)) {
    setEmployeeResult("Attach an image or PDF as sick leave proof", true);
    return;
  }

  setBusy(true);
  setEmployeeResult("", false);

  try {
    if (!CONFIG.DEMO_MODE && window.location.protocol !== "https:" && window.location.hostname !== "localhost") {
      throw new Error("Use HTTPS to submit a leave request securely");
    }
    const requestTimestamp = await fetchNetworkTimestamp();
    const proof = ui.leaveProof && ui.leaveProof.files[0];
    if (proof && !(["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(proof.type))) throw new Error("Proof must be a PNG, JPEG, WebP, or PDF");
    const maxProofBytes = CONFIG.DEMO_MODE ? CONFIG.DEMO_MAX_PROOF_BYTES : 5 * 1024 * 1024;
    if (proof && proof.size > maxProofBytes) throw new Error(CONFIG.DEMO_MODE ? "Demo proof must be 512 KiB or smaller" : "Proof must be 5 MB or smaller");
    const evidenceDataUrl = proof ? await readFileDataUrl(proof) : "";
    const result = await postToBackend({
      action: "submitLeave",
      requestId: generateUUID(),
      requestTimestamp: requestTimestamp,
      deviceUUID: deviceUUID,
      leaveType: leaveType,
      dayPart: ui.leaveDuration ? ui.leaveDuration.value : "full",
      evidenceDataUrl: evidenceDataUrl,
      startDate: startDate,
      endDate: endDate,
      reason: reason
    });

    setEmployeeStatus("Submitted");
    setEmployeeResult((result.employeeName ? result.employeeName + " " : "") + "Leave request submitted for review", false);
    if (ui.leaveTypeSelect) ui.leaveTypeSelect.value = "";
    if (ui.leaveStartInput) ui.leaveStartInput.value = "";
    if (ui.leaveEndInput) ui.leaveEndInput.value = "";
    if (ui.leaveReasonTextarea) ui.leaveReasonTextarea.value = "";
    if (ui.leaveProof) ui.leaveProof.value = "";
    await loadEmployeeLeaves();
  } catch (error) {
    setEmployeeStatus("Submission failed");
    setEmployeeResult(error.message || "An unknown error occurred", true);
  } finally {
    setBusy(false);
  }
}
function readFileDataUrl(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || "")); };
    reader.onerror = function () { reject(new Error("Could not read proof file")); };
    reader.readAsDataURL(file);
  });
}

function initEmpCalSelects(year, month) {
  initCalSelects(ui.empCalYearSel, ui.empCalMonthSel, year, month);
}

function initCalSelects(yearEl, monthEl, year, month) {
  if (!yearEl || !monthEl) {
    return;
  }
  const curYear = new Date().getFullYear();
  yearEl.innerHTML = "";
  for (let y = curYear - 5; y <= curYear + 5; y += 1) {
    const opt = document.createElement("option");
    opt.value = y;
    opt.textContent = String(y);
    if (y === year) {
      opt.selected = true;
    }
    yearEl.appendChild(opt);
  }
  monthEl.innerHTML = "";
  for (let m = 1; m <= 12; m += 1) {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = new Intl.DateTimeFormat("en", { month: "long" }).format(new Date(2000, m - 1, 1));
    if (m === month) {
      opt.selected = true;
    }
    monthEl.appendChild(opt);
  }
}

function buildCalendarHtml(year, month, dayContentFn) {
  const today = new Date();
  const todayStr =
    today.getFullYear() +
    "-" +
    String(today.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(today.getDate()).padStart(2, "0");
  const firstDow = new Date(year, month - 1, 1).getDay();
  const startOffset = (firstDow + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const headers = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  let html = '<div class="cal-grid">';
  headers.forEach(function (header) {
    html += '<div class="cal-header-cell">' + header + "</div>";
  });
  for (let i = 0; i < startOffset; i += 1) {
    html += '<div class="cal-day empty"></div>';
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr =
      year +
      "-" +
      String(month).padStart(2, "0") +
      "-" +
      String(day).padStart(2, "0");
    html += '<div class="cal-day' + (dateStr === todayStr ? " today" : "") + '" data-date="' + dateStr + '">';
    html += '<div class="cal-day-num">' + day + "</div>";
    html += dayContentFn(dateStr);
    html += "</div>";
  }
  html += "</div>";
  return html;
}

async function loadEmployeeCalendar() {
  if (!ui.empCalWrap || state.sessionRole !== "employee") {
    return;
  }
  try {
    setEmployeeStatus("Loading calendar...");
    const data = await postToBackend({
      action: "employeeGetCalendar",
      deviceUUID: getOrCreateDeviceUUID(),
      year: empCalYear,
      month: empCalMonth
    });
    const punchesByDate = data.punchesByDate || {};
    const leavesByDate = data.leavesByDate || {};
    const locationLabel = { Office: "Office", office: "Office" };

    ui.empCalWrap.innerHTML = buildCalendarHtml(empCalYear, empCalMonth, function (dateStr) {
      let content = "";
      const punches = punchesByDate[dateStr] || [];
      punches.forEach(function (punch) {
        const label = locationLabel[punch.locationStatus] || "Remote";
        content += '<span class="cal-punch-item">' + escapeHtml(punch.time) + " " + escapeHtml(punch.punchType === "out" ? "Out" : "In") + " · " + (punch.corrected ? "Corrected" : label) + "</span>";
      });
      const leave = leavesByDate[dateStr];
      if (leave) {
        content += '<span class="cal-leave-badge">' + escapeHtml(getLeaveTypeLabel(leave.leaveType)) + "</span>";
      }
      return content;
    });
    setEmployeeStatus("Calendar updated");
    setEmployeeResult("", false);
  } catch (error) {
    setEmployeeStatus("Could not load calendar");
    setEmployeeResult(error.message || "Unknown error", true);
  }
}

function fillConfig(config) {
  if (ui.spreadsheetIdInput) ui.spreadsheetIdInput.value = config.spreadsheetId || "";
  if (ui.officeIpInput) ui.officeIpInput.value = config.officeStaticIp || "";
  if (ui.logSheetNameInput) ui.logSheetNameInput.value = config.logSheetName || "";
  if (ui.bindingSheetNameInput) ui.bindingSheetNameInput.value = config.bindingSheetName || "";
  if (ui.maxGpsInput) ui.maxGpsInput.value = config.maxGpsAccuracyMeters || "";
  if (ui.leaveSheetNameInput) ui.leaveSheetNameInput.value = config.leaveSheetName || "";
}

function parseSpreadsheetId(value) {
  const input = String(value || "").trim();
  if (/^[A-Za-z0-9_-]+$/.test(input)) return input;

  let url;
  try {
    url = new URL(/^docs\.google\.com\//i.test(input) ? "https://" + input : input);
  } catch (_error) {
    throw new Error("Enter a valid Google Sheets link or ID");
  }
  const match = url.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com" || !match) {
    throw new Error("Enter a valid Google Sheets link or ID");
  }
  return match[1];
}

async function loadConfig() {
  const data = await postToBackend({
    action: "adminGetConfig",
    token: getAdminToken()
  });
  fillConfig(data.config || {});
}

function resetEmployeeForm() {
  if (!ui.employeeForm) return;
  ui.employeeForm.reset();
  ui.employeeIdInput.value = "";
  ui.saveEmployeeBtn.textContent = "Add person";
  if (ui.employeeScheduleInput) ui.employeeScheduleInput.value = "";
  initializeTermsDates();
  const history = document.getElementById("employment-terms-history");
  if (history) history.replaceChildren();
  const correction = document.getElementById("historical-terms-form");
  if (correction) correction.hidden = true;
  const historical = document.getElementById("historical-correction");
  if (historical) historical.hidden = true;
  if (ui.personError) ui.personError.textContent = "";
}

function openAdminEditor(id) {
  const editor = document.getElementById(id);
  if (!editor) return;
  editor.open = true;
  if (typeof editor.scrollIntoView === "function") editor.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function adminCell(row, label, value, className) {
  const cell = row.insertCell();
  cell.dataset.label = label;
  if (className) cell.className = className;
  if (value !== undefined) cell.textContent = value == null || value === "" ? "—" : String(value);
  return cell;
}

function statusBadge(status) {
  const labels = { pending: "Pending", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", revoked: "Revoked", active: "Active", archived: "Archived" };
  const key = String(status || "").toLowerCase();
  return '<span class="status-badge status-' + (labels[key] ? key : "unknown") + '">' + escapeHtml(labels[key] || status || "Unknown") + '</span>';
}

function detailList(entries) {
  return '<dl class="record-meta">' + entries.map(function (entry) {
    return '<div><dt>' + escapeHtml(entry[0]) + '</dt><dd>' + escapeHtml(auditValue(entry[1])) + '</dd></div>';
  }).join("") + '</dl>';
}

function recordDetails(entries, actions) {
  return '<details class="record-details"><summary>Details</summary>' + detailList(entries) + (actions ? '<div class="record-actions">'+actions+'</div>' : '') + '</details>';
}

function adminDate(value, includeTime) {
  if (!value) return "—";
  const instant = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00Z" : value);
  if (isNaN(instant.getTime())) return String(value);
  const options = { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Taipei" };
  if (includeTime) Object.assign(options, { hour: "2-digit", minute: "2-digit" });
  return new Intl.DateTimeFormat("en-GB", options).format(instant);
}

function localToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const value = function (type) { return parts.find(function (part) { return part.type === type; }).value; };
  return value("year") + "-" + value("month") + "-" + value("day");
}

function initializeTermsDates() {
  const today = localToday();
  const nextMonth = new Date(today.slice(0,7) + "-01T12:00:00Z"); nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const salaryMonth = ui.employeeIdInput && ui.employeeIdInput.value ? nextMonth.toISOString().slice(0,7) : today.slice(0,7);
  [["employee-salary-effective", salaryMonth], ["employee-schedule-effective", today], ["schedule-effective", today]].forEach(function (entry) {
    const input = document.getElementById(entry[0]);
    if (input && !input.value) input.value = entry[1];
  });
}

function termsChangeFields(salaryChanged, scheduleChanged, group) {
  initializeTermsDates();
  const today = localToday();
  const reason = document.getElementById(group ? "schedule-terms-reason" : "employee-terms-reason").value.trim();
  const salaryEffectiveDate = document.getElementById("employee-salary-effective").value + "-01";
  const scheduleEffectiveDate = document.getElementById(group ? "schedule-effective" : "employee-schedule-effective").value;
  const initialCurrentMonth = !ui.employeeIdInput.value && salaryEffectiveDate.slice(0, 7) === today.slice(0, 7);
  const backdated = (salaryChanged && !initialCurrentMonth && salaryEffectiveDate < today) || (scheduleChanged && scheduleEffectiveDate < today);
  if (backdated && !window.confirm("This backdated correction will recalculate historical reports. Continue?")) throw new Error("Backdated change cancelled");
  return {salaryEffectiveDate:salaryEffectiveDate,scheduleEffectiveDate:scheduleEffectiveDate,effectiveDate:scheduleEffectiveDate,reason:reason,termsReason:reason,allowBackdate:backdated};
}

const PEOPLE_STATE_LABELS = { done: "Done for today", leave: "On leave", notIn: "Not in yet", off: "Day off" };

function personStateText(employee) {
  if (employee.status === "archived") return "Archived";
  const person = state.peopleStates[employee.employeeId];
  if (!person) return [employee.phone, employee.email].filter(Boolean).join(" · ");
  if (person.state === "working") {
    const since = Date.parse(person.since);
    return "Working" + (Number.isFinite(since) ? " · since " + formatMoment(since) : "");
  }
  return PEOPLE_STATE_LABELS[person.state] || "";
}

function renderPeople() {
  const list = ui.peopleList;
  if (!list) return;
  list.replaceChildren();
  employees.forEach(function (employee) {
    const person = state.peopleStates[employee.employeeId];
    const stateKey = employee.status === "archived" ? "archived" : person ? person.state : "unknown";
    const row = todayEl("button", "people-row");
    row.type = "button";
    row.dataset.employeeId = employee.employeeId;
    const avatar = todayEl("span", "today-avatar", String(employee.name || "?").trim().slice(0, 2).toUpperCase());
    const name = todayEl("span", "people-name", employee.name);
    const detail = todayEl("span", "people-detail dot-" + stateKey, personStateText(employee));
    const chevron = todayEl("span", "people-chevron", "›");
    chevron.setAttribute("aria-hidden", "true");
    row.append(avatar, name, detail, chevron);
    row.addEventListener("click", function () { openPerson(employee.employeeId); });
    const item = todayEl("li", "people-item");
    item.append(row);
    list.append(item);
  });
  if (ui.peopleEmpty) {
    ui.peopleEmpty.hidden = employees.length > 0;
    ui.peopleEmpty.textContent = employees.length ? "" : (state.peopleFilter === "archived" ? "No archived people." : "No people yet. Add the first one.");
  }
}

function setPeopleFilter(filter) {
  if (["active", "archived", "all"].indexOf(filter) < 0 || filter === state.peopleFilter) return;
  state.peopleFilter = filter;
  document.querySelectorAll("[data-people-filter]").forEach(function (chip) {
    const active = chip.dataset.peopleFilter === filter;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
  });
  void loadEmployees().catch(function (error) { setAdminResult(error.message || "Could not load people", true); });
}

// A person's page is the same screen for adding and for editing; an archived person's profile is read-only.
function openPerson(employeeId) {
  const employee = employeeId ? employees.find(function (item) { return item.employeeId === employeeId; }) : null;
  resetEmployeeForm();
  const archived = Boolean(employee && employee.status === "archived");
  state.personTitle = employee ? employee.name : "New person";
  if (employee) {
    ui.employeeIdInput.value = employee.employeeId;
    ui.employeeNameInput.value = employee.name || "";
    ui.employeePhoneInput.value = employee.phone || "";
    ui.employeeEmailInput.value = employee.email || "";
    ui.employeeDeviceInput.value = employee.deviceUUID || "";
    if (ui.employeeScheduleInput) ui.employeeScheduleInput.value = employee.scheduleGroupId || "";
    if (ui.employeeSalaryInput) ui.employeeSalaryInput.value = employee.monthlySalary || "";
    document.getElementById("employee-salary-effective").value = "";
    document.getElementById("employee-schedule-effective").value = "";
    document.getElementById("employee-terms-reason").value = "";
    initializeTermsDates();
  }
  ui.saveEmployeeBtn.textContent = employee ? "Save changes" : "Add person";
  ui.saveEmployeeBtn.hidden = archived;
  if (ui.personFields) ui.personFields.disabled = archived;
  if (ui.personHistory) ui.personHistory.hidden = !employee;
  if (ui.personArchive) ui.personArchive.hidden = !employee || archived;
  if (ui.personPassword) ui.personPassword.hidden = !employee || archived;
  if (ui.personPasswordResult) ui.personPasswordResult.textContent = "";
  navigateAdmin("person");
  if (employee) void loadEmploymentTerms(employee.employeeId);
  else if (ui.employeeNameInput) ui.employeeNameInput.focus();
}

async function resetEmployeePassword() {
  const button = ui.resetEmployeePasswordBtn;
  const result = ui.personPasswordResult;
  const employee = employees.find(function (item) { return item.employeeId === ui.employeeIdInput.value; });
  if (!employee || employee.status === "archived" || button.disabled) return;
  if (!window.confirm("Reset the password for " + employee.name + "? They will be signed out and must set a new password.")) return;

  const token = getAdminToken();
  button.disabled = true;
  result.textContent = "";
  try {
    const response = await postToBackend({ action: "adminResetEmployeePassword", token: token, employeeId: employee.employeeId });
    if (getAdminToken() === token && ui.employeeIdInput.value === employee.employeeId) result.textContent = response.message;
  } catch (error) {
    if (getAdminToken() === token && ui.employeeIdInput.value === employee.employeeId) {
      result.textContent = error.message || "Could not reset the employee password.";
    }
  } finally {
    button.disabled = false;
  }
}

async function archivePerson() {
  const employee = employees.find(function (item) { return item.employeeId === ui.employeeIdInput.value; });
  if (!employee) return;
  if (!window.confirm('Archive "' + employee.name + '"? Employee access will stop. Historical reports remain available.')) return;
  try {
    await postToBackend({ action: "adminDeleteEmployee", token: getAdminToken(), employeeId: employee.employeeId });
    navigateAdmin("employees");
    setAdminResult(employee.name + " was archived. Historical reports remain available.", false);
  } catch (error) {
    if (ui.personError) ui.personError.textContent = error.message || "Could not archive this person";
  }
}

async function loadEmployees(schedules) {
  const token = getAdminToken();
  const people = postToBackend({ action: "adminGetEmployees", token: token, status: state.peopleFilter });
  // Live status is asked for at the same time but never holds the list back. Without it, rows show contact details.
  const status = state.peopleFilter === "archived" ? null
    : postToBackend({ action: "adminGetToday", token: token }).catch(function () { return null; });
  // A person's page needs the schedule groups, so the list waits for those.
  const data = (await Promise.all([people, schedules || (scheduleGroups.length ? null : loadSchedules())]))[0];
  employees = data.employees || [];
  state.peopleStates = {};
  renderPeople();
  const today = await status;
  if (!today) return;
  const serverMs = Date.parse(today.serverTime);
  if (Number.isFinite(serverMs)) state.serverOffsetMs = serverMs - Date.now();
  (today.people || []).forEach(function (person) { state.peopleStates[person.employeeId] = person; });
  renderPeople();
}

async function saveEmployee() {
  const submittedId = ui.employeeIdInput.value;
  const current = submittedId ? employees.find(function (employee) { return employee.employeeId === submittedId; }) : undefined;
  const salaryChanged = !current || Number(current.monthlySalary) !== Number(ui.employeeSalaryInput.value);
  const scheduleChanged = !current || current.scheduleGroupId !== ui.employeeScheduleInput.value;
  const terms = termsChangeFields(salaryChanged, scheduleChanged, false);
  const data = await postToBackend(Object.assign({
    action: "adminSaveEmployee",
    token: getAdminToken(),
    employeeId: ui.employeeIdInput.value,
    name: ui.employeeNameInput.value.trim(),
    phone: ui.employeePhoneInput.value.trim(),
    email: ui.employeeEmailInput.value.trim(),
    deviceUUID: ui.employeeDeviceInput.value.trim()
    ,scheduleGroupId: ui.employeeScheduleInput ? ui.employeeScheduleInput.value : ""
    ,monthlySalary: ui.employeeSalaryInput ? Number(ui.employeeSalaryInput.value) : 0
  }, terms));
  resetEmployeeForm();
  return data;
}

function closePerson() {
  navigateAdmin("employees");
}

async function saveConfig() {
  const spreadsheetId = parseSpreadsheetId(ui.spreadsheetIdInput ? ui.spreadsheetIdInput.value : "");
  if (ui.spreadsheetIdInput) ui.spreadsheetIdInput.value = spreadsheetId;
  const data = await postToBackend({
    action: "adminUpdateConfig",
    token: getAdminToken(),
    spreadsheetId: spreadsheetId,
    officeStaticIp: ui.officeIpInput ? ui.officeIpInput.value.trim() : "",
    logSheetName: ui.logSheetNameInput ? ui.logSheetNameInput.value.trim() : "",
    bindingSheetName: ui.bindingSheetNameInput ? ui.bindingSheetNameInput.value.trim() : "",
    maxGpsAccuracyMeters: ui.maxGpsInput ? Number(ui.maxGpsInput.value) : "",
    leaveSheetName: ui.leaveSheetNameInput ? ui.leaveSheetNameInput.value.trim() : ""
  });
  fillConfig(data.config || {});
}

function renderLogs(logs) {
  const list = ui.logsList;
  if (!list) return;
  list.replaceChildren();
  logs.forEach(function (item) {
    const row = todayEl("li", "log-item");
    const top = todayEl("div", "log-top");
    top.append(todayEl("span", "log-name", item.employeeName), todayEl("span", "log-where", item.locationStatus || "—"));
    const what = todayEl("p", "log-what", (item.punchType === "in" ? "Clock in" : item.punchType === "out" ? "Clock out" : "Punch") + " · " + adminDate(item.timestamp, true));
    row.append(top, what);
    const place = mapLinkNode(item.latitude, item.longitude);
    if (place) row.append(place);
    const details = todayEl("details", "log-details");
    details.append(todayEl("summary", "", "Details"), todayEl("p", "", "Device ID: " + auditValue(item.deviceUUID)), todayEl("p", "", "IP address: " + auditValue(item.ipAddress)), todayEl("p", "", "Recorded at: " + auditValue(item.timestamp)));
    row.append(details);
    list.append(row);
  });
  if (ui.logsEmpty) ui.logsEmpty.hidden = logs.length > 0;
}

// A link that opens the punch location on a map, or nothing when the punch has no usable coordinates.
function mapLinkNode(latitude, longitude) {
  const lat = Number(latitude), lon = Number(longitude);
  if (latitude === "" || longitude === "" || latitude == null || longitude == null || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const link = todayEl("a", "log-map", "Open on map · " + lat + ", " + lon);
  link.href = "https://www.google.com/maps?q=" + encodeURIComponent(lat + "," + lon);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

let attendanceLoad = 0;
async function loadLogs() {
  const sequence = ++attendanceLoad;
  const monthField = document.getElementById("attendance-month");
  const employeeField = document.getElementById("attendance-employee");
  if (!monthField.value) monthField.value = localToday().slice(0, 7);
  const period = monthField.value;
  const employeeId = employeeField.value;
  const [year, month] = period.split("-").map(Number);
  const token = getAdminToken();
  const [data, people] = await Promise.all([
    postToBackend({ action: "adminGetLogs", token: token, year: year, month: month, employeeId: employeeId }),
    postToBackend({ action: "adminGetEmployees", token: token, status: "all" })
  ]);
  if (sequence !== attendanceLoad || getAdminToken() !== token) return;
  employeeField.innerHTML = employeeOptions(people.employees || [], "All employees");
  employeeField.value = employeeId;
  renderLogs(data.logs || []);
}

let payslipLoad = 0;
async function loadEmployeePayslip() {
  const sequence = ++payslipLoad;
  const input = document.getElementById("payslip-month");
  const box = document.getElementById("payslip-summary");
  if (!input.value) input.value = localToday().slice(0, 7);
  const [year, month] = input.value.split("-").map(Number);
  box.replaceChildren(todayEl("p", "requests-empty", "Loading payslip..."));
  setEmployeeStatus("");
  try {
    const data = await postToBackend({ action: "employeeGetPayslip", deviceUUID: getOrCreateDeviceUUID(), year: year, month: month });
    if (sequence !== payslipLoad || state.sessionRole !== "employee" || state.employeeMode !== "payslip") return;
    const slip = data.payslip;
    if (!slip) {
      box.replaceChildren(todayEl("p", "requests-empty", "No payslip has been published for this month."));
      return;
    }
    box.replaceChildren(todayEl("h3", "payroll-who", slip.employeeName), todayEl("p", "payroll-net-label", "Net pay"),
      todayEl("p", "payroll-net", payrollMoney(slip.summary.netPay)), payrollBreakdown(slip.summary),
      todayEl("p", "payroll-stats", "Published " + adminDate(slip.publishedAt, true)));
  } catch (error) {
    if (sequence === payslipLoad && state.sessionRole === "employee" && state.employeeMode === "payslip") {
      box.replaceChildren(todayEl("p", "result error", error.message || "Could not load payslip."));
    }
  }
}

function getLeaveTypeLabel(value) {
  const labels = {
    sick: "Sick leave",
    personal: "Personal leave",
    annual: "Annual leave",
    other: "Other"
  };
  return labels[value] || value || "Unknown";
}

async function handleLeaveEvidence(requestId) {
  try {
    const data = await postToBackend({action:"adminGetLeaveEvidence",token:getAdminToken(),requestId:requestId});
    if (!data.dataUrl) throw new Error("Proof is unavailable");
    const link = document.createElement("a");
    link.href = data.dataUrl;
    link.download = data.fileName || "leave-proof";
    document.body.appendChild(link);
    link.click(); link.remove();
  } catch (error) { setAdminResult(error.message || "Could not open proof", true); }
}

async function loadAdminCalendar(propagateError) {
  if (!ui.adminCalWrap || state.sessionRole !== "admin") {
    return;
  }
  try {
    const data = await postToBackend({
      action: "adminGetCalendar",
      token: getAdminToken(),
      year: adminCalYear,
      month: adminCalMonth
    });
    const leavesByDate = data.leavesByDate || {};
    ui.adminCalWrap.innerHTML = buildCalendarHtml(adminCalYear, adminCalMonth, function (dateStr) {
      const names = leavesByDate[dateStr] || [];
      return names.length ? '<span class="cal-leave-count" title="' + escapeHtml(names.join(", ")) + '">' + names.length + " off</span>" : "";
    });
    ui.adminCalWrap.querySelectorAll(".cal-day[data-date]").forEach(function (cell) {
      const names = leavesByDate[cell.dataset.date] || [];
      cell.tabIndex = 0;
      cell.setAttribute("role", "button");
      cell.setAttribute("aria-label", formatDayLabel(cell.dataset.date, "") + (names.length ? ": " + names.join(", ") + " on leave" : ""));
    });
    setAdminStatus("Calendar updated");
    setAdminResult("", false);
  } catch (error) {
    if (propagateError) throw error;
    setAdminStatus("Could not load calendar");
    setAdminResult(error.message || "Unknown error", true);
  }
}

async function loginAdmin(username, password) {
  const data = await postToBackend({
    action: "adminLogin",
    username: username,
    password: password
  });
  setAdminToken(data.token || "");
  return data;
}

async function logoutCurrentSession() {
  if (getEmployeeSession()) {
    try {
      await postToBackend({ action: "employeeLogout", deviceUUID: getOrCreateDeviceUUID() });
    } catch (_error) {
      // Local sign-out still works when the server is unavailable.
    }
  }
  if (state.sessionRole === "admin") {
    try {
      const token = getAdminToken();
      if (token) {
        await postToBackend({
          action: "adminLogout",
          token: token
        });
      }
    } catch (_error) {
      // Best-effort logout; local state is cleared regardless.
    }
    setAdminToken("");
  }
  clearEmployeeSession();
  setStoredPortalRole("");
  state.sessionRole = "";
  state.employeeBinding = null;
  updateVisibleTabs("");
  updateTopbar();
  if (ui.loginForm) {
    ui.loginForm.reset();
  }
  if (state.activeRoleTab === "admin") {
    updateUrlForLogin("admin");
    showPortalLogin("admin", { status: "Signed out" });
    return;
  }
  updateUrlForLogin("employee");
  showPortalLogin("employee", { status: "Signed out" });
}

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function initServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  try {
    await navigator.serviceWorker.register("./sw.js");
  } catch (_error) {
    if (state.sessionRole === "admin") {
      setAdminStatus("Service Worker registration failed");
      return;
    }
    setPortalStatus("Service Worker registration failed");
  }
}

function bindAdminViewNavigation() {
  document.addEventListener("click", function (event) {
    const link = event.target.closest ? event.target.closest("a[data-admin-view]") : null;
    if (!link || state.sessionRole !== "admin" || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateAdmin(link.dataset.adminView);
    if (link.dataset.addPunchEmployee) void openAddPunch({ employeeId: link.dataset.addPunchEmployee, direction: "out" });
  });
}

// Opens the Today screen on a given day, the way the calendar hands a tapped date over.
function openTodayFor(date) {
  state.todayDate = date === localToday() ? "" : date;
  navigateAdmin("today");
}

function navigateAdmin(view) {
  if (ADMIN_VIEWS.indexOf(view) < 0) return;
  state.adminView = view;
  renderAdminShell();
  updateUrlForAdminView(view);
  window.scrollTo(0, 0);
  void loadAdminView(view);
  if (view !== "today") void refreshRequestsBadge();
}

function bindEvents() {
  const adjustmentForm = document.getElementById("payroll-adjustment-form");
  if (adjustmentForm) adjustmentForm.addEventListener("submit", function (event) { event.preventDefault(); void savePayrollAdjustment(); });
  const adjustmentCancel = document.getElementById("payroll-adjustment-cancel");
  if (adjustmentCancel) adjustmentCancel.addEventListener("click", closePayrollAdjustment);
  initializeTermsDates();
  const historicalTerms = document.getElementById("historical-terms-form");
  if (historicalTerms) historicalTerms.addEventListener("submit", function(event) { event.preventDefault(); void saveHistoricalTerms(); });
  bindAdminViewNavigation();
  if (ui.correctionForm) ui.correctionForm.addEventListener("submit", async function(event) {
    event.preventDefault();const value=document.getElementById("correction-time").value;
    try { await postToBackend({action:"employeeSubmitCorrection",deviceUUID:getOrCreateDeviceUUID(),date:value.slice(0,10),time:value.slice(11,16),punchType:document.getElementById("correction-direction").value,reason:document.getElementById("correction-reason").value.trim()});ui.correctionForm.reset();setEmployeeResult("Correction request submitted",false);await loadEmployeeCorrections(); }
    catch(error){setEmployeeResult(error.message||"Could not submit request",true);}
  });
  const scheduleForm=document.getElementById("schedule-form");
  if (scheduleForm) scheduleForm.addEventListener("submit", function (event) { event.preventDefault(); void submitScheduleForm(); });
  if (ui.addScheduleBtn) ui.addScheduleBtn.addEventListener("click", function () { openScheduleEdit(null); });
  const scheduleCancel = document.getElementById("schedule-cancel");
  if (scheduleCancel) scheduleCancel.addEventListener("click", function () { navigateAdmin("employees"); });
  if (ui.scheduleDeleteBtn) ui.scheduleDeleteBtn.addEventListener("click", function () { void deleteScheduleGroup(); });
  if (ui.addPersonBtn) ui.addPersonBtn.addEventListener("click", function () { openPerson(""); });
  if (ui.adminCalWrap) {
    const openDay = function (event) {
      const cell = event.target.closest ? event.target.closest(".cal-day[data-date]") : null;
      if (cell) openTodayFor(cell.dataset.date);
    };
    ui.adminCalWrap.addEventListener("click", openDay);
    ui.adminCalWrap.addEventListener("keydown", function (event) { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDay(event); } });
  }
  if (ui.resetEmployeePasswordBtn) ui.resetEmployeePasswordBtn.addEventListener("click", function () { void resetEmployeePassword(); });
  if (ui.archivePersonBtn) ui.archivePersonBtn.addEventListener("click", function () { void archivePerson(); });
  const adminCorrectionForm=document.getElementById("admin-correction-form");
  if(adminCorrectionForm) adminCorrectionForm.addEventListener("submit", function(event) { event.preventDefault(); void submitAddPunch(adminCorrectionForm); });
  if (ui.addPunchBtn) ui.addPunchBtn.addEventListener("click", function () { void openAddPunch(); });
  if (ui.addPunchCancel) ui.addPunchCancel.addEventListener("click", closeAddPunch);
  if (ui.requestsLoadMore) ui.requestsLoadMore.addEventListener("click", function () { void loadAdminRequests(true).catch(function (error) { setAdminResult(error.message || "Could not load more", true); }); });
  document.addEventListener("click", function (event) {
    const chip = event.target.closest ? event.target.closest("[data-requests-filter]") : null;
    if (chip) setRequestsFilter(chip.dataset.requestsFilter);
    const peopleChip = event.target.closest ? event.target.closest("[data-people-filter]") : null;
    if (peopleChip) setPeopleFilter(peopleChip.dataset.peopleFilter);
  });
  ["payroll-employee","payroll-month"].forEach(function(id){const field=document.getElementById(id);if(field)field.addEventListener("change",function(){void loadPayroll().catch(function(e){setAdminResult(e.message,true);});});});
  const payrollExport=document.getElementById("payroll-export");if(payrollExport)payrollExport.onclick=async function(){const employeeId=document.getElementById("payroll-employee").value;const parts=document.getElementById("payroll-month").value.split("-").map(Number);if(!employeeId||parts.length!==2)return;try{const data=await postToBackend({action:"adminExportMonthlyCsv",token:getAdminToken(),employeeId:employeeId,year:parts[0],month:parts[1]});const blob=new Blob([data.csv||""],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=data.fileName||"attendance.csv";a.click();setTimeout(function(){URL.revokeObjectURL(url);},1000);}catch(e){setAdminResult(e.message,true);}};
  document.querySelectorAll("[data-copy-device-id]").forEach(function (button) {
    button.addEventListener("click", async function () {
      const status = button.parentElement ? button.parentElement.querySelector("[data-copy-status]") : null;
      try {
        await navigator.clipboard.writeText(getOrCreateDeviceUUID());
        if (status) status.textContent = "Device ID copied. Send it to your admin.";
      } catch (_error) {
        if (status) status.textContent = "Could not copy automatically. Press and hold the Device ID to copy it.";
      }
    });
  });

  if (ui.todayPrev) ui.todayPrev.addEventListener("click", function () { shiftTodayDate(-1); });
  if (ui.todayNext) ui.todayNext.addEventListener("click", function () { shiftTodayDate(1); });
  if (ui.todayReset) ui.todayReset.addEventListener("click", function () {
    state.todayDate = "";
    void loadAdminToday().catch(function (error) { setAdminResult(error.message || "Could not load today", true); });
  });
  if (ui.employeeAuthForm) ui.employeeAuthForm.addEventListener("submit", handleEmployeeAuthSubmit);
  if (ui.retryBtn) ui.retryBtn.addEventListener("click", function () { void retryEntry(); });
  if (ui.menuBtn) ui.menuBtn.addEventListener("click", function (event) { event.stopPropagation(); toggleMenu(); });
  if (ui.menuLogoutBtn) ui.menuLogoutBtn.addEventListener("click", function () { closeMenu(); void logoutCurrentSession(); });
  document.addEventListener("click", function (event) {
    if (ui.menuPanel && !ui.menuPanel.hidden && !ui.menuPanel.contains(event.target)) closeMenu();
    const link = event.target.closest ? event.target.closest("a[data-employee-mode]") : null;
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateEmployee(link.dataset.employeeMode);
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && ui.menuPanel && !ui.menuPanel.hidden) {
      closeMenu();
      if (ui.menuBtn) ui.menuBtn.focus();
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && ui.stage && ui.stage.dataset.state === "working") renderStateDetail();
  });

  if (ui.employeeForm) {
    ui.employeeForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (ui.personError) ui.personError.textContent = "";
      try {
        setAdminStatus("Saving...");
        await saveEmployee();
        setAdminStatus("People updated");
        closePerson();
        setAdminResult("Saved", false);
      } catch (error) {
        setAdminStatus("Could not save");
        if (ui.personError) ui.personError.textContent = error.message || "Could not save";
      }
    });
  }
  if (ui.cancelEmployeeBtn) ui.cancelEmployeeBtn.addEventListener("click", closePerson);

  if (ui.loginForm) {
    ui.loginForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      setAdminLoginBusy(true);
      setPortalStatus("Signing in as admin...");
      setPortalResult("", false);
      try {
        const data = await loginAdmin(
          ui.usernameInput ? ui.usernameInput.value.trim() : "",
          ui.passwordInput ? ui.passwordInput.value : ""
        );
        if (ui.passwordInput) {
          ui.passwordInput.value = "";
        }
        state.adminView = getAdminView();
        await enterAdminPortal();
        setAdminResult("", false);
      } catch (error) {
        showPortalLogin("admin", {
          status: "Sign-in failed",
          result: error.message || "Unknown error",
          isError: true
        });
      } finally {
        setAdminLoginBusy(false);
      }
    });
  }

  if (ui.logoutBtn) {
    ui.logoutBtn.addEventListener("click", function () {
      logoutCurrentSession();
    });
  }

  if (ui.punchBtn) ui.punchBtn.addEventListener("click", function () { void handlePunch(); });

  if (ui.leaveBtn) {
    ui.leaveBtn.addEventListener("click", handleLeaveSubmit);
  }

  if (ui.empCalPrev) {
    ui.empCalPrev.addEventListener("click", function () {
      empCalMonth -= 1;
      if (empCalMonth < 1) {
        empCalMonth = 12;
        empCalYear -= 1;
      }
      if (ui.empCalYearSel) ui.empCalYearSel.value = empCalYear;
      if (ui.empCalMonthSel) ui.empCalMonthSel.value = empCalMonth;
      loadEmployeeCalendar();
    });
  }

  if (ui.empCalNext) {
    ui.empCalNext.addEventListener("click", function () {
      empCalMonth += 1;
      if (empCalMonth > 12) {
        empCalMonth = 1;
        empCalYear += 1;
      }
      if (ui.empCalYearSel) ui.empCalYearSel.value = empCalYear;
      if (ui.empCalMonthSel) ui.empCalMonthSel.value = empCalMonth;
      loadEmployeeCalendar();
    });
  }

  if (ui.empCalYearSel) {
    ui.empCalYearSel.addEventListener("change", function () {
      empCalYear = Number(ui.empCalYearSel.value);
      loadEmployeeCalendar();
    });
  }

  if (ui.empCalMonthSel) {
    ui.empCalMonthSel.addEventListener("change", function () {
      empCalMonth = Number(ui.empCalMonthSel.value);
      loadEmployeeCalendar();
    });
  }

  if (ui.configForm) {
    if (ui.spreadsheetIdInput) {
      ui.spreadsheetIdInput.addEventListener("paste", function (event) {
        const pastedText = event.clipboardData ? event.clipboardData.getData("text") : "";
        if (!pastedText) return;
        try {
          const spreadsheetId = parseSpreadsheetId(pastedText);
          event.preventDefault();
          ui.spreadsheetIdInput.value = spreadsheetId;
        } catch (_error) {
          // Keep the pasted text so the user can correct it; validate on save.
        }
      });
    }
    ui.configForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      try {
        setAdminStatus("Saving settings...");
        await saveConfig();
        setAdminStatus("Settings updated");
        setAdminResult("Settings saved", false);
      } catch (error) {
        setAdminStatus("Could not save");
        setAdminResult(error.message || "Unknown error", true);
      }
    });
  }

  if (ui.reloadLogsBtn) {
    ui.reloadLogsBtn.addEventListener("click", async function () {
      try {
        setAdminStatus("Loading attendance logs...");
        await loadLogs();
        setAdminStatus("Attendance logs updated");
        setAdminResult("", false);
      } catch (error) {
        setAdminStatus("Could not load");
        setAdminResult(error.message || "Unknown error", true);
      }
    });
  }

  ["attendance-month", "attendance-employee"].forEach(function (id) {
    const field = document.getElementById(id);
    if (field) field.addEventListener("change", function () {
      loadLogs().catch(function (error) { setAdminResult(error.message || "Could not load attendance.", true); });
    });
  });
  const payslipMonth = document.getElementById("payslip-month");
  if (payslipMonth) payslipMonth.addEventListener("change", function () { void loadEmployeePayslip(); });
  if (ui.adminCalPrev) {
    ui.adminCalPrev.addEventListener("click", async function () {
      adminCalMonth -= 1;
      if (adminCalMonth < 1) {
        adminCalMonth = 12;
        adminCalYear -= 1;
      }
      if (ui.adminCalYearSel) ui.adminCalYearSel.value = adminCalYear;
      if (ui.adminCalMonthSel) ui.adminCalMonthSel.value = adminCalMonth;
      await loadAdminCalendar();
    });
  }

  if (ui.adminCalNext) {
    ui.adminCalNext.addEventListener("click", async function () {
      adminCalMonth += 1;
      if (adminCalMonth > 12) {
        adminCalMonth = 1;
        adminCalYear += 1;
      }
      if (ui.adminCalYearSel) ui.adminCalYearSel.value = adminCalYear;
      if (ui.adminCalMonthSel) ui.adminCalMonthSel.value = adminCalMonth;
      await loadAdminCalendar();
    });
  }

  if (ui.adminCalYearSel) {
    ui.adminCalYearSel.addEventListener("change", async function () {
      adminCalYear = Number(ui.adminCalYearSel.value);
      await loadAdminCalendar();
    });
  }

  if (ui.adminCalMonthSel) {
    ui.adminCalMonthSel.addEventListener("change", async function () {
      adminCalMonth = Number(ui.adminCalMonthSel.value);
      await loadAdminCalendar();
    });
  }
}

function switchMode(mode) {
  if (DEMO_ONLY || (mode !== "demo" && mode !== "prd") || mode === MODE) return;
  try { localStorage.setItem(MODE_STORAGE_KEY, mode); } catch (_error) { return; }
  window.location.reload();
}

function initModeSwitch() {
  const bar = document.getElementById("mode-bar");
  if (!bar) return;
  bar.hidden = DEMO_ONLY;
  bar.querySelectorAll("[data-mode]").forEach(function (button) {
    const active = button.dataset.mode === MODE;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.addEventListener("click", function () { switchMode(button.dataset.mode); });
  });
  document.body.dataset.mode = MODE;
}

function initDemo() {
  const banner = document.getElementById("demo-banner");
  if (banner) banner.hidden = !CONFIG.DEMO_MODE;
  const proofHint = document.getElementById("leave-proof-hint");
  if (proofHint) proofHint.textContent = CONFIG.DEMO_MODE
    ? "PNG, JPEG, WebP, or PDF. Demo limit: 512 KiB per file, 1.5 MiB total proof storage. Browser storage limits also apply."
    : "PNG, JPEG, WebP, or PDF, up to 5 MB.";
  if (!CONFIG.DEMO_MODE) return;
  const resetButton = document.getElementById("demo-reset-btn");
  if (resetButton) resetButton.addEventListener("click", async function () {
    if (!window.confirm("Reset all demo data in this browser to the sample data? Your device ID will be preserved. This cannot be undone.")) return;
    resetButton.disabled = true;
    const result = document.getElementById("demo-reset-result");
    try {
      ensureBackendConfigured();
      await window.TAPIN_DEMO.reset();
      [CONFIG.STORAGE_KEYS.adminToken, CONFIG.STORAGE_KEYS.employeeSession, CONFIG.STORAGE_KEYS.portalRole].forEach(function (key) {
        sessionStorage.removeItem(key);
      });
      window.location.reload();
    } catch (error) {
      if (result) result.textContent = error.message || "Could not reset the demo. Please try again.";
      resetButton.disabled = false;
    }
  });
}

async function restoreSessionFromStorage() {
  const requestedRole = getRequestedRole();
  const storedRole = getStoredPortalRole();

  if (requestedRole === "admin" || (storedRole === "admin" && getAdminToken())) {
    state.adminView = getAdminView();
    if (getAdminToken()) {
      const entered = await enterAdminPortal();
      // enterAdminPortal already displays the reason if the session is invalid.
      return entered;
    }
    showPortalLogin("admin", {
      status: "Sign in as an admin"
    });
    return false;
  }

  const employeeSession = getEmployeeSession();
  if (storedRole === "employee" && employeeSession) {
    try {
      const binding = await resolveEmployeeSession();
      if (binding.isRegistered && binding.isAuthenticated) {
        enterEmployeePortal(binding);
        return true;
      }
    } catch (_error) {
      // Fall through to login portal and clear stale session.
    }
    clearEmployeeSession();
    setStoredPortalRole("");
  }

  showPortalLogin("employee", {
    status: "Sign in with a registered device",
  });
  return false;
}

async function bootstrap() {
  initModeSwitch();
  initDemo();
  document.querySelectorAll("[data-device-id]").forEach(function (element) { element.textContent = getOrCreateDeviceUUID(); });
  if (!CONFIG.DEMO_MODE && !CONFIG.GAS_WEB_APP_URL) {
    setPortalResult("Set GAS_WEB_APP_URL in web/config.js first", true);
  }

  bindEvents();
  initInstallEntry();
  initEmpCalSelects(empCalYear, empCalMonth);
  void initServiceWorker();

  try {
    if (CONFIG.DEMO_MODE || CONFIG.GAS_WEB_APP_URL) {
      await fetchPublicConfig();
      if (state.backendApiVersion < 2) throw new Error("Backend update required. Ask your administrator to deploy API version 2.");
    }
    await restoreSessionFromStorage();
  } catch (error) {
    showPortalLogin(getRequestedRole(), {
      status: "Could not restore your session",
      result: error.message || "Please try again",
      isError: true
    });
  } finally {
    const loading = document.getElementById("portal-loading");
    if (loading) loading.hidden = true;
  }
}

const LEAVE_PART_LABELS = { full: "Full day", am: "Morning", pm: "Afternoon" };

function todayEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function shiftDate(date, offset) {
  return new Date(Date.parse(date + "T12:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
}

function formatShortDate(date) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function formatDayLabel(date, today) {
  const text = new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return date === today ? "Today · " + text : text;
}

function formatMoment(ms) {
  const sameDay = new Date(ms).toDateString() === new Date(serverNow()).toDateString();
  const day = sameDay ? "" : new Date(ms).toLocaleDateString("en-GB", { weekday: "short" }) + " ";
  return day + formatClock(ms);
}

function leavePartLabel(part) {
  return LEAVE_PART_LABELS[part] || "Duration needs verification";
}

function reviewSummary(counts) {
  const plural = function (count, noun) { return count + " " + noun + (count === 1 ? "" : "s"); };
  const parts = [];
  if (counts.leaves) parts.push(plural(counts.leaves, "leave request"));
  if (counts.corrections) parts.push(plural(counts.corrections, "correction"));
  if (counts.missingClockOuts) parts.push(plural(counts.missingClockOuts, "missing clock-out"));
  return parts.length ? parts.join(" · ") : "Nothing is waiting for you.";
}

function setRequestsBadge(count) {
  if (!ui.requestsBadge) return;
  ui.requestsBadge.textContent = count > 99 ? "99+" : String(count || "");
  ui.requestsBadge.hidden = !count;
}

async function loadAdminToday() {
  const requestId = ++state.todayRequestId;
  const payload = { action: "adminGetToday", token: getAdminToken() };
  if (state.todayDate) payload.date = state.todayDate;
  const data = await postToBackend(payload);
  if (requestId !== state.todayRequestId || state.sessionRole !== "admin") return;
  const serverMs = Date.parse(data.serverTime);
  if (Number.isFinite(serverMs)) state.serverOffsetMs = serverMs - Date.now();
  state.todayData = data;
  state.todayDate = data.date === data.today ? "" : data.date;
  renderToday();
}

// Only the badge matters here, so a failure is not worth interrupting the admin for.
async function refreshRequestsBadge() {
  try {
    const data = await postToBackend({ action: "adminGetToday", token: getAdminToken() });
    if (state.sessionRole === "admin") setRequestsBadge(data.counts.review);
  } catch (_error) {
    // The Today screen reports load errors itself.
  }
}

function shiftTodayDate(offset) {
  const base = state.todayData ? state.todayData.date : state.todayDate;
  if (!base) return;
  state.todayDate = shiftDate(base, offset);
  void loadAdminToday().catch(function (error) { setAdminResult(error.message || "Could not load that day", true); });
}

function renderToday() {
  const data = state.todayData;
  if (!data || !ui.adminTodayPanel) return;
  const review = data.counts.review;
  if (ui.todayDateLabel) ui.todayDateLabel.textContent = formatDayLabel(data.date, data.today);
  if (ui.todayReset) ui.todayReset.hidden = data.date === data.today;
  if (ui.todayHeadline) ui.todayHeadline.textContent = review > 0 ? review + " to review" : "All clear";
  if (ui.todaySubline) ui.todaySubline.textContent = reviewSummary(data.counts);
  renderTodayAttention(data);
  renderTodayGroups(data);
  setRequestsBadge(review);
  syncTodayTimer();
}

function todayCard(view, kind, name, detail, extra) {
  const card = todayEl("a", "today-card");
  card.href = "./index.html?role=admin&view=" + view;
  card.dataset.adminView = view;
  if (extra && extra.addPunchEmployee) card.dataset.addPunchEmployee = extra.addPunchEmployee;
  card.append(todayEl("span", "today-card-kind", kind), todayEl("span", "today-card-name", name), todayEl("span", "today-card-detail", detail));
  return card;
}

function renderTodayAttention(data) {
  const box = ui.todayAttention;
  if (!box) return;
  box.replaceChildren();
  data.attention.missingClockOuts.forEach(function (item) {
    box.append(todayCard("leaves", "Missing clock-out", item.employeeName, "Shift started " + formatMoment(Date.parse(item.startedAt)), { addPunchEmployee: item.employeeId }));
  });
  data.attention.leaves.forEach(function (item) {
    const range = item.startDate === item.endDate ? formatShortDate(item.startDate) : formatShortDate(item.startDate) + " – " + formatShortDate(item.endDate);
    box.append(todayCard("leaves", "Leave", item.employeeName, [range, getLeaveTypeLabel(item.leaveType), leavePartLabel(item.dayPart)].join(" · ")));
  });
  data.attention.corrections.forEach(function (item) {
    box.append(todayCard("leaves", "Correction", item.employeeName, (item.punchType === "out" ? "Clock out" : "Clock in") + " · " + formatShortDate(item.date) + " " + item.time));
  });
  const shown = data.attention.missingClockOuts.length + data.attention.leaves.length + data.attention.corrections.length;
  if (data.counts.review > shown) {
    const more = todayEl("a", "today-more", (data.counts.review - shown) + " more in Requests");
    more.href = "./index.html?role=admin&view=leaves";
    more.dataset.adminView = "leaves";
    box.append(more);
  }
}

function todayGroupDefinitions(data) {
  if (data.date === data.today) return [["working", "Working"], ["done", "Done"], ["leave", "On leave"], ["notIn", "Not in yet"], ["off", "Day off"]];
  if (data.date < data.today) return [["done", "Worked"], ["leave", "On leave"], ["notIn", "No punch"], ["off", "Day off"]];
  return [["leave", "On leave"], ["notIn", "Scheduled"], ["off", "Day off"]];
}

function todayPersonDetail(person) {
  const since = Date.parse(person.since);
  if (person.state === "working" && Number.isFinite(since)) return "Since " + formatMoment(since) + " · " + formatElapsed(serverNow() - since);
  if (person.state === "done" && Number.isFinite(since)) {
    const until = Date.parse(person.until);
    return formatClock(since) + " – " + (Number.isFinite(until) ? formatClock(until) : "no clock-out");
  }
  if (person.state === "leave") return [getLeaveTypeLabel(person.leaveType), LEAVE_PART_LABELS[person.leaveDayPart]].filter(Boolean).join(" · ");
  return "";
}

function renderTodayGroups(data) {
  const box = ui.todayGroups;
  if (!box) return;
  box.replaceChildren();
  let any = false;
  todayGroupDefinitions(data).forEach(function (definition) {
    const members = data.people.filter(function (person) { return person.state === definition[0]; });
    if (!members.length) return;
    any = true;
    const group = todayEl("section", "today-group" + (definition[0] === "off" ? " is-quiet" : ""));
    const heading = todayEl("h3", "today-group-title", definition[1]);
    heading.append(todayEl("span", "today-group-count", String(members.length)));
    const list = todayEl("ul", "today-people");
    members.forEach(function (person) {
      const row = todayEl("li", "today-person");
      row.append(todayEl("span", "today-avatar", person.name.trim().slice(0, 2).toUpperCase()), todayEl("span", "today-person-name", person.name), todayEl("span", "today-person-detail", todayPersonDetail(person)));
      if (person.missingClockOut) row.append(todayEl("span", "today-flag", "No clock-out"));
      list.append(row);
    });
    group.append(heading, list);
    box.append(group);
  });
  if (!any) box.append(todayEl("p", "today-empty", "No one to show for this day."));
}

let todayTimer = 0;
function syncTodayTimer() {
  const data = state.todayData;
  const running = Boolean(state.sessionRole === "admin" && state.adminView === "today" && data && data.date === data.today);
  if (running && !todayTimer) {
    todayTimer = window.setInterval(function () { if (state.todayData) renderTodayGroups(state.todayData); }, 60000);
  } else if (!running && todayTimer) {
    window.clearInterval(todayTimer);
    todayTimer = 0;
  }
}

const REQUEST_FILTERS = ["pending", "approved", "rejected", "all"];
const REQUEST_STATUS_LABELS = { pending: "Pending", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", revoked: "Revoked" };

function requestKey(item) {
  return item.kind + ":" + item.requestId;
}

function requestSummary(item) {
  if (item.kind === "leave") {
    const range = item.startDate === item.endDate ? adminDate(item.startDate) : adminDate(item.startDate) + " – " + adminDate(item.endDate);
    return [range, getLeaveTypeLabel(item.leaveType), leavePartLabel(item.dayPart)].join(" · ");
  }
  return (item.punchType === "out" ? "Clock out" : "Clock in") + " · " + adminDate(item.date) + " " + (item.time || "—");
}

function setRequestsFilter(filter) {
  if (REQUEST_FILTERS.indexOf(filter) < 0 || filter === state.requestsFilter) return;
  state.requestsFilter = filter;
  document.querySelectorAll("[data-requests-filter]").forEach(function (chip) {
    const active = chip.dataset.requestsFilter === filter;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
  });
  void loadAdminRequests().catch(function (error) { setAdminResult(error.message || "Could not load requests", true); });
}

async function loadAdminRequests(append) {
  const query = ++state.requestsQuery;
  if (append !== true) { state.requestRows = []; state.requestsCursor = ""; }
  const more = ui.requestsLoadMore;
  if (more) more.disabled = true;
  try {
    const data = await postToBackend({ action: "adminGetRequests", token: getAdminToken(), status: state.requestsFilter, limit: 50, cursor: state.requestsCursor });
    if (query !== state.requestsQuery) return;
    const merged = new Map(state.requestRows.map(function (row) { return [requestKey(row), row]; }));
    (data.requests || []).forEach(function (row) { merged.set(requestKey(row), row); });
    state.requestRows = Array.from(merged.values());
    state.requestsCursor = data.nextCursor || "";
    if (append !== true) state.missingRows = state.requestsFilter === "pending" ? (data.missingClockOuts || []) : [];
    if (state.requestsFilter === "pending" && append !== true) setRequestsBadge(data.pendingCount + state.missingRows.length);
    if (ui.requestsPendingCount) {
      ui.requestsPendingCount.textContent = String(data.pendingCount || "");
      ui.requestsPendingCount.hidden = !data.pendingCount;
    }
    renderRequests();
  } finally {
    if (more && query === state.requestsQuery) more.disabled = false;
  }
}

function renderRequests() {
  const list = ui.requestsList;
  if (!list) return;
  list.replaceChildren();
  if (state.requestsFilter === "pending") state.missingRows.forEach(function (item) { list.append(missingClockOutCard(item)); });
  state.requestRows.forEach(function (item) { list.append(requestCard(item)); });
  if (ui.requestsLoadMore) ui.requestsLoadMore.hidden = !state.requestsCursor;
  renderRequestsEmpty();
}

function renderRequestsEmpty() {
  if (!ui.requestsEmpty) return;
  const empty = !state.requestRows.length && !(state.requestsFilter === "pending" && state.missingRows.length);
  ui.requestsEmpty.hidden = !empty;
  ui.requestsEmpty.textContent = empty ? (state.requestsFilter === "pending" ? "Nothing is waiting for you." : "No requests to show.") : "";
}

function requestStatusBadge(status) {
  const key = REQUEST_STATUS_LABELS[status] ? status : "unknown";
  return todayEl("span", "status-badge status-" + key, REQUEST_STATUS_LABELS[status] || status || "Unknown");
}

function requestButton(label, className, handler) {
  const button = todayEl("button", className, label);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function showRequestError(card, message) {
  let box = card.querySelector ? card.querySelector(".request-error") : null;
  if (!box) {
    box = todayEl("p", "request-error");
    box.setAttribute("role", "alert");
    card.append(box);
  }
  box.textContent = message || "";
  box.hidden = !message;
}

function requestDetailLines(item) {
  const lines = [];
  if (item.reason) lines.push(["Reason", item.reason]);
  if (item.kind === "correction" && item.origin === "admin") lines.push(["Added by", item.reviewedBy || "an administrator"]);
  if (item.status === "rejected" && item.reviewNote) lines.push(["Rejected: " + (item.reviewedBy || "admin"), item.reviewNote]);
  if (item.status === "approved" && item.reviewNote && item.reviewNote !== "Admin entry") lines.push(["Note", item.reviewNote]);
  if (item.status === "cancelled") lines.push(["Cancelled by", [item.cancelledBy, item.cancelledAt ? adminDate(item.cancelledAt, true) : ""].filter(Boolean).join(" · ") || "—"]);
  if (item.status === "revoked") lines.push(["Revoked", [item.revokedBy, item.revocationReason].filter(Boolean).join(" · ") || "—"]);
  if (item.replacesRequestId) lines.push(["Replaces", item.replacesRequestId]);
  return lines;
}

function requestCard(item) {
  const card = todayEl("article", "request-card status-" + item.status);
  card.dataset.kind = item.kind;
  card.dataset.requestId = item.requestId;
  const head = todayEl("div", "request-head");
  head.append(todayEl("span", "request-kind", item.kind === "leave" ? "Leave" : "Correction"), requestStatusBadge(item.status));
  card.append(head, todayEl("h3", "request-name", item.employeeName || "Unknown employee"), todayEl("p", "request-what", requestSummary(item)));
  if (item.kind === "leave" && item.durationNeedsVerification && item.status === "pending") {
    card.append(todayEl("p", "request-warning", "The duration of this leave needs verification before it can be approved."));
  }
  requestDetailLines(item).forEach(function (line) {
    const row = todayEl("p", "request-line");
    row.append(todayEl("span", "request-line-label", line[0]), todayEl("span", "request-line-text", line[1]));
    card.append(row);
  });
  card.append(todayEl("p", "request-meta", "Submitted " + adminDate(item.submittedAt, true)));
  const actions = requestActions(card, item);
  if (actions.children.length) card.append(actions);
  return card;
}

function missingClockOutCard(item) {
  const card = todayEl("article", "request-card status-missing");
  card.dataset.kind = "missing";
  const head = todayEl("div", "request-head");
  head.append(todayEl("span", "request-kind", "Missing clock-out"));
  card.append(head, todayEl("h3", "request-name", item.employeeName), todayEl("p", "request-what", "Shift started " + formatMoment(Date.parse(item.startedAt))));
  card.append(todayEl("p", "request-meta", "No clock-out was recorded. Add one so this shift counts toward pay."));
  const actions = todayEl("div", "request-actions");
  actions.append(requestButton("Add clock-out", "primary-btn", function () { void openAddPunch({ employeeId: item.employeeId, direction: "out" }); }));
  card.append(actions);
  return card;
}

// Rebuilds a card after a decision, and lets a decided card leave a filtered list once the admin has seen the result.
function finishRequest(card, item, changes) {
  Object.assign(item, changes);
  const fresh = requestCard(item);
  fresh.classList.add("just-decided");
  card.replaceWith(fresh);
  if (state.requestsFilter !== "all" && item.status !== state.requestsFilter) {
    window.setTimeout(function () {
      fresh.classList.add("is-leaving");
      window.setTimeout(function () {
        fresh.remove();
        state.requestRows = state.requestRows.filter(function (row) { return row !== item; });
        renderRequestsEmpty();
      }, 350);
    }, 1400);
  }
  void refreshRequestsBadge();
}

function requestNoteForm(card, actions, config) {
  const form = todayEl("form", "request-note-form");
  const field = todayEl("textarea", "request-note");
  field.placeholder = config.placeholder;
  field.maxLength = 500;
  field.rows = 3;
  field.setAttribute("aria-label", config.placeholder);
  const row = todayEl("div", "request-actions");
  const send = todayEl("button", "primary-btn", config.submitLabel);
  send.type = "submit";
  const cancel = requestButton("Cancel", "ghost-btn", function () { form.remove(); actions.hidden = false; showRequestError(card, ""); });
  row.append(send, cancel);
  form.append(field, row);
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    const note = field.value.trim();
    send.disabled = true;
    showRequestError(card, "");
    Promise.resolve(config.onSubmit(note)).catch(function (error) {
      showRequestError(card, error.message || "That did not work. Try again.");
      send.disabled = false;
    });
  });
  return form;
}

function requestActions(card, item) {
  const actions = todayEl("div", "request-actions");
  const run = function (button, work) {
    return function () {
      button.disabled = true;
      showRequestError(card, "");
      Promise.resolve(work()).catch(function (error) {
        showRequestError(card, error.message || "That did not work. Try again.");
        button.disabled = false;
      });
    };
  };
  const review = function (status, note) {
    return postToBackend({ action: item.kind === "leave" ? "adminUpdateLeaveStatus" : "adminUpdateCorrection", token: getAdminToken(), requestId: item.requestId, status: status, reviewNote: note || "" })
      .then(function () { finishRequest(card, item, { status: status, reviewNote: note || "", reviewedBy: "you" }); });
  };
  const askForNote = function (placeholder, submitLabel, onSubmit) {
    actions.hidden = true;
    card.append(requestNoteForm(card, actions, { placeholder: placeholder, submitLabel: submitLabel, onSubmit: onSubmit }));
  };

  if (item.status === "pending") {
    const approve = requestButton(item.kind === "leave" ? "Approve leave" : "Approve correction", "primary-btn", function () {});
    approve.addEventListener("click", run(approve, function () { return review("approved", ""); }));
    approve.disabled = item.kind === "leave" && item.durationNeedsVerification === true;
    actions.append(approve, requestButton("Reject", "ghost-btn", function () {
      askForNote("Reason for rejection (optional)", "Send rejection", function (note) { return review("rejected", note); });
    }));
  }
  if (item.kind === "leave" && item.status === "approved") {
    let armed = false, timer = 0;
    const cancel = requestButton("Cancel leave", "ghost-btn", function () {});
    cancel.addEventListener("click", function () {
      if (!armed) {
        armed = true;
        cancel.textContent = "Tap again to cancel this leave";
        timer = window.setTimeout(function () { armed = false; cancel.textContent = "Cancel leave"; }, 4000);
        return;
      }
      window.clearTimeout(timer);
      run(cancel, function () { return review("cancelled", ""); })();
    });
    actions.append(cancel);
  }
  if (item.kind === "correction" && item.status === "approved") {
    actions.append(requestButton("Revoke", "ghost-btn", function () {
      askForNote("Reason for revocation (optional)", "Revoke correction", function (reason) {
        const payload = { action: "adminRevokeCorrection", token: getAdminToken(), requestId: item.requestId, reason: reason };
        return postToBackend(Object.assign(payload, { submissionId: stableSubmissionId(card.dataset, payload) }))
          .then(function () { finishRequest(card, item, { status: "revoked", revocationReason: reason, revokedBy: "you" }); });
      });
    }));
  }
  if (item.kind === "correction" && item.status === "revoked") {
    actions.append(requestButton("Replace", "ghost-btn", function () {
      void openAddPunch({ employeeId: item.employeeId, direction: item.punchType, dateTime: item.date + "T" + item.time, replacesRequestId: item.requestId });
    }));
  }
  if (item.kind === "leave" && item.hasProof) {
    actions.append(requestButton("View proof", "ghost-btn", function () { void handleLeaveEvidence(item.requestId); }));
  }
  return actions;
}

async function openAddPunch(prefill) {
  const dialog = ui.addPunchDialog;
  if (!dialog) return;
  const select = document.getElementById("admin-correction-employee");
  try {
    const data = await postToBackend({ action: "adminGetEmployees", token: getAdminToken(), status: "all" });
    select.innerHTML = employeeOptions(data.employees || []);
  } catch (error) {
    setAdminResult(error.message || "Could not load employees", true);
    return;
  }
  const fill = prefill || {};
  select.value = fill.employeeId || "";
  document.getElementById("admin-correction-time").value = fill.dateTime || "";
  document.getElementById("admin-correction-direction").value = fill.direction === "out" ? "out" : "in";
  document.getElementById("admin-correction-replaces").value = fill.replacesRequestId || "";
  document.getElementById("admin-correction-reason").value = "";
  if (ui.addPunchError) ui.addPunchError.textContent = "";
  if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.open = true;
  document.getElementById(fill.employeeId ? "admin-correction-time" : "admin-correction-employee").focus();
}

function closeAddPunch() {
  const dialog = ui.addPunchDialog;
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close(); else dialog.open = false;
}

async function submitAddPunch(form) {
  if (form.dataset.busy) return;
  form.dataset.busy = "true";
  const value = document.getElementById("admin-correction-time").value;
  const payload = { action: "adminAddCorrection", token: getAdminToken(), employeeId: document.getElementById("admin-correction-employee").value, date: value.slice(0, 10), time: value.slice(11, 16), punchType: document.getElementById("admin-correction-direction").value, reason: document.getElementById("admin-correction-reason").value.trim(), replacesRequestId: document.getElementById("admin-correction-replaces").value.trim() };
  try {
    await postToBackend(Object.assign(payload, { submissionId: stableSubmissionId(form.dataset, payload) }));
    form.reset();
    delete form.dataset.submissionId;
    delete form.dataset.operation;
    closeAddPunch();
    setAdminResult("Punch added", false);
    if (state.adminView === "today") await loadAdminToday(); else await loadAdminRequests();
  } catch (error) {
    if (ui.addPunchError) ui.addPunchError.textContent = error.message || "Could not add punch";
  } finally {
    delete form.dataset.busy;
  }
}

async function retryEntry() {
  setStage("loading");
  try {
    if (CONFIG.DEMO_MODE || CONFIG.GAS_WEB_APP_URL) await fetchPublicConfig();
    await restoreSessionFromStorage();
  } catch (error) {
    showStageError(error.message || "Could not reach the server.");
  }
}

bootstrap();

async function loadEmployeeLeaves() {
  if (state.sessionRole !== "employee" || !ui.employeeLeaveHistory) return;
  try {
    const data = await postToBackend({action:"employeeGetLeaveRequests",deviceUUID:getOrCreateDeviceUUID()});
    const table = document.createElement("table");
    table.innerHTML = "<thead><tr><th>Type</th><th>Dates</th><th>Duration</th><th>Status</th><th>Cancellation</th><th>Action</th></tr></thead>";
    const body = table.createTBody();
    (data.leaves || []).forEach(function (leave) {
      const row = body.insertRow();
      [getLeaveTypeLabel(leave.leaveType), (leave.startDate || "") + " – " + (leave.endDate || ""), leave.dayPart || "full", leave.status || "", leave.status === "cancelled" ? [leave.cancelledBy, leave.cancelledAt].filter(Boolean).join(" · ") : "—"].forEach(function (v) { row.insertCell().textContent = v; });
      const cell = row.insertCell();
      if (leave.status !== "cancelled" && leave.status !== "rejected") {
        const button = document.createElement("button"); button.className = "ghost-btn"; button.textContent = "Cancel";
        button.onclick = async function () {
          if (!window.confirm("Cancel this leave request?")) return;
          try { await postToBackend({action:"employeeCancelLeave",deviceUUID:getOrCreateDeviceUUID(),requestId:leave.requestId}); await loadEmployeeLeaves(); await loadEmployeeCalendar(); }
          catch (error) { setEmployeeResult(error.message || "Could not cancel leave", true); }
        };
        cell.appendChild(button);
      }
    });
    ui.employeeLeaveHistory.replaceChildren(table);
  } catch (error) { setEmployeeResult(error.message || "Could not load leave requests", true); }
}

async function loadEmployeeCorrections() {
  if (state.sessionRole !== "employee" || !ui.employeeCorrectionHistory) return;
  try {
    const data = await postToBackend({action:"employeeGetCorrections",deviceUUID:getOrCreateDeviceUUID()});
    ui.employeeCorrectionHistory.innerHTML = '<table><thead><tr><th>Date</th><th>Time</th><th>Direction</th><th>Status</th></tr></thead><tbody>' +
      (data.corrections || []).map(function (c) { return '<tr><td>'+escapeHtml(c.date)+'</td><td>'+escapeHtml(c.time)+'</td><td>'+escapeHtml(c.punchType)+'</td><td>'+escapeHtml(c.status)+'</td></tr>'; }).join("") + '</tbody></table>';
  } catch (error) { setEmployeeResult(error.message || "Could not load requests", true); }
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DEFAULT_SCHEDULE_IDS = ["mon-fri", "mon-sat"];

// A schedule day that ends at or before its start runs past midnight into the next morning.
function scheduleDayText(day) {
  return WEEKDAY_SHORT[day.weekday - 1] + " " + day.start + "–" + day.end + (day.end <= day.start ? " (+1)" : "");
}

function scheduleSummary(group) {
  return (group.days || []).map(scheduleDayText).join(", ") || "No working days";
}

function refreshNextDayNotes() {
  document.querySelectorAll("#schedule-days .schedule-day").forEach(function (row) {
    const start = row.querySelector("[data-start]").value, end = row.querySelector("[data-end]").value;
    const note = row.querySelector(".next-day-note");
    if (note) note.hidden = !(start && end && end <= start && row.querySelector("[data-weekday]").checked);
  });
}

async function loadSchedules() {
  const data = await postToBackend({action:"adminGetScheduleGroups",token:getAdminToken()});
  scheduleGroups = data.groups || [];
  const employeeSelect = ui.employeeScheduleInput;
  if (employeeSelect) {
    const current = employeeSelect.value;
    employeeSelect.innerHTML = '<option value="">Select a group</option>' + scheduleGroups.map(function (g) { return '<option value="'+escapeHtml(g.groupId)+'">'+escapeHtml(g.name)+'</option>'; }).join("");
    employeeSelect.value = current;
  }
  const days = document.getElementById("schedule-days");
  if (days && !days.children.length) {
    WEEKDAY_SHORT.forEach(function (_short, index) {
      const name = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][index];
      const div = document.createElement("div"); div.className = "schedule-day";
      div.innerHTML = '<label><input type="checkbox" data-weekday="'+(index+1)+'" '+(index<6?'checked':'')+' />'+name+'</label><input type="time" data-start="'+(index+1)+'" value="09:00" /><div class="schedule-end"><input type="time" data-end="'+(index+1)+'" value="'+(index===5?'13:00':'18:00')+'" /><span class="next-day-note" hidden>Ends next day</span></div>';
      days.appendChild(div);
    });
    days.addEventListener("input", refreshNextDayNotes);
  }
  const list = document.getElementById("schedule-list"); if (!list) return;
  list.replaceChildren();
  scheduleGroups.forEach(function (group) {
    const row = todayEl("button", "people-row schedule-row-button");
    row.type = "button";
    row.dataset.groupId = group.groupId;
    const chevron = todayEl("span", "people-chevron", "›");
    chevron.setAttribute("aria-hidden", "true");
    row.append(todayEl("span", "people-name", group.name), todayEl("span", "people-detail", scheduleSummary(group)), chevron);
    row.addEventListener("click", function () { openScheduleEdit(group); });
    const item = todayEl("li", "people-item");
    item.append(row);
    list.appendChild(item);
  });
}

function openScheduleEdit(group) {
  const form = document.getElementById("schedule-form");
  if (!form) return;
  form.reset();
  document.getElementById("schedule-id").value = group ? group.groupId : "";
  document.getElementById("schedule-name").value = group ? group.name : "";
  document.querySelectorAll("#schedule-days .schedule-day").forEach(function (row) {
    const weekday = Number(row.querySelector("[data-weekday]").dataset.weekday);
    const day = group ? (group.days || []).find(function (item) { return Number(item.weekday) === weekday; }) : null;
    if (!group) return;
    row.querySelector("[data-weekday]").checked = Boolean(day);
    if (day) { row.querySelector("[data-start]").value = day.start; row.querySelector("[data-end]").value = day.end; }
  });
  state.personTitle = group ? group.name : "New schedule";
  if (ui.scheduleDelete) ui.scheduleDelete.hidden = !group || DEFAULT_SCHEDULE_IDS.indexOf(group.groupId) >= 0;
  if (ui.scheduleError) ui.scheduleError.textContent = "";
  initializeTermsDates();
  refreshNextDayNotes();
  navigateAdmin("schedule-edit");
}

async function submitScheduleForm() {
  const form = document.getElementById("schedule-form");
  if (ui.scheduleError) ui.scheduleError.textContent = "";
  const days = Array.from(document.querySelectorAll("#schedule-days .schedule-day")).filter(function (row) { return row.querySelector("[data-weekday]").checked; }).map(function (row) {
    return { weekday: Number(row.querySelector("[data-weekday]").dataset.weekday), start: row.querySelector("[data-start]").value, end: row.querySelector("[data-end]").value };
  });
  try {
    const terms = termsChangeFields(false, true, true);
    await postToBackend(Object.assign({ action: "adminSaveScheduleGroup", token: getAdminToken(), groupId: document.getElementById("schedule-id").value, name: document.getElementById("schedule-name").value.trim(), days: days }, terms));
    form.reset();
    document.getElementById("schedule-id").value = "";
    navigateAdmin("employees");
    setAdminResult("Schedule saved", false);
  } catch (error) {
    if (ui.scheduleError) ui.scheduleError.textContent = error.message || "Could not save the schedule";
  }
}

async function deleteScheduleGroup() {
  const groupId = document.getElementById("schedule-id").value;
  if (!groupId || !window.confirm("Delete this schedule?")) return;
  try {
    await postToBackend({ action: "adminDeleteScheduleGroup", token: getAdminToken(), groupId: groupId });
    navigateAdmin("employees");
    setAdminResult("Schedule deleted", false);
  } catch (error) {
    if (ui.scheduleError) ui.scheduleError.textContent = error.message || "Could not delete the schedule";
  }
}

function stableSubmissionId(storage, payload) {
  const operation=JSON.stringify(payload);
  if (storage.operation !== operation) { storage.operation=operation;storage.submissionId=generateUUID(); }
  return storage.submissionId;
}

function employeeOptions(list, placeholder = "Select employee") {
  return '<option value="">'+escapeHtml(placeholder)+'</option>'+list.map(function(e) {return '<option value="'+escapeHtml(e.employeeId)+'">'+escapeHtml(e.name)+(e.status==="archived"?' (Archived)':'')+'</option>';}).join("");
}

function auditValue(value) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function auditTable(headings, rows) {
  return '<table><thead><tr>'+headings.map(function(h){return '<th>'+escapeHtml(h)+'</th>';}).join("")+'</tr></thead><tbody>'+rows.map(function(row){return '<tr>'+row.map(function(v,index){return '<td data-label="'+escapeHtml(headings[index])+'">'+escapeHtml(auditValue(v))+'</td>';}).join("")+'</tr>';}).join("")+'</tbody></table>';
}

function termsHistoryHtml(terms) {
  const versions = terms.versions || [].concat(terms.salaries || [],terms.assignments || [],terms.scheduleVersions || []);
  const unique = new Map();
  [terms.salaryVersion].concat(versions).filter(Boolean).forEach(function(version) { unique.set(version.versionId || JSON.stringify(version),version); });
  return '<details class="admin-editor"><summary>Salary & schedule history</summary>' + auditTable(["Version","Effective date","Salary / schedule","Reason","Administrator","Recorded at","Provenance"], Array.from(unique.values()).map(function(v) {
    return [v.versionId,v.effectiveDate || v.effectiveMonth,v.amount != null ? "MYR "+v.amount : [v.scheduleVersionId,v.groupId,v.days ? auditValue(v.days) : ""].filter(Boolean).join(" · "),v.reason,v.actor,v.createdAt,v.provenance];
  })) + '</details>';
}

function warningsHtml(warnings) {
  return warnings.length ? '<h3>Review required</h3><ul>'+Array.from(new Set(warnings)).map(function(w) {return '<li>'+escapeHtml(auditValue(w))+'</li>';}).join("")+'</ul>' : "";
}

async function loadEmploymentTerms(employeeId) {
  const wrap=document.getElementById("employment-terms-history");if (!wrap) return;
  wrap.dataset.employeeId=employeeId;
  wrap.textContent="Loading terms history...";
  try {
    const data=await postToBackend({action:"adminGetEmploymentTerms",token:getAdminToken(),employeeId:employeeId});
    if (wrap.dataset.employeeId !== employeeId) return;
    const terms=data.terms || data;
    wrap.innerHTML=warningsHtml(terms.warnings || [])+termsHistoryHtml(terms);
    const form=document.getElementById("historical-terms-form");
    form.reset(); form.hidden=false;form.dataset.employeeId=employeeId;
    const advanced=document.getElementById("historical-correction");if(advanced){advanced.hidden=false;advanced.open=false;}
    const employee=employees.find(function(item){return item.employeeId===employeeId;});
    document.getElementById("historical-terms-employee").textContent=employee ? employee.name : "Past terms";
    document.getElementById("historical-terms-schedule").innerHTML='<option value="">Keep schedule unchanged</option>'+scheduleGroups.map(function(g){return '<option value="'+escapeHtml(g.groupId)+'">'+escapeHtml(g.name)+'</option>';}).join("");
  } catch(error) {if (wrap.dataset.employeeId === employeeId) wrap.textContent=error.message || "Could not load terms history";}
}

async function saveHistoricalTerms() {
  const form=document.getElementById("historical-terms-form");
  if(form.dataset.busy)return;
  form.dataset.busy="true";
  try {
    const amount=document.getElementById("historical-terms-salary").value;
    const groupId=document.getElementById("historical-terms-schedule").value;
    const reason=document.getElementById("historical-terms-reason").value.trim();
    if(amount===""&&!groupId)throw new Error("Enter a salary or select a schedule to correct");
    const salaryMonth=document.getElementById("historical-terms-month").value;
    const scheduleDate=document.getElementById("historical-terms-date").value;
    if(amount!==""&&!salaryMonth)throw new Error("Select the salary effective month");
    if(groupId&&!scheduleDate)throw new Error("Select the schedule effective date");
    const today=localToday();
    const backdated=(amount!==""&&salaryMonth+"-01"<today)||(groupId&&scheduleDate<today);
    if(backdated&&!window.confirm("This historical correction will recalculate affected payroll reports. Continue?"))return;
    const payload={action:"adminSaveEmploymentTerms",token:getAdminToken(),employeeId:form.dataset.employeeId,reason:reason,allowBackdate:!!backdated};
    if(amount!==""){payload.monthlySalary=Number(amount);payload.salaryEffectiveDate=salaryMonth+"-01";}
    if(groupId){payload.scheduleGroupId=groupId;payload.scheduleEffectiveDate=scheduleDate;}
    await postToBackend(payload);await loadEmploymentTerms(payload.employeeId);setAdminResult("Historical correction recorded. Affected reports will recalculate.",false);
  }catch(error){setAdminResult(error.message || "Could not save historical correction",true);}
  finally{delete form.dataset.busy;}
}

function renderPayrollAudit(report) {
  const wrap=document.getElementById("payroll-audit");if (!wrap) return;
  const terms=report.terms || {};
  const adjustments=(report.adjustments || []).slice().sort(function(a,b) {return String(a.createdAt).localeCompare(String(b.createdAt));});
  wrap.innerHTML=warningsHtml([].concat(report.warnings || [],terms.warnings || []))+termsHistoryHtml(terms)+'<details class="admin-editor"><summary>Adjustment history'+(adjustments.length?' · '+adjustments.length:'')+'</summary>'+auditTable(["Adjustment ID","Period","Changed values","Reason","Administrator","Recorded at"],adjustments.map(function(a) {
    const labels={workHours:"Worked hours",absenceDays:"Absence days",payAmount:"Pay adjustment (MYR)"};
    const values=Object.keys(labels).filter(function(key){return a[key] !== undefined && a[key] !== null && a[key] !== "";}).map(function(key){return labels[key]+": "+a[key];}).join(" · ");
    return [a.adjustmentId,a.date || "Whole month",values,a.reason,a.admin || a.actor || a.createdBy,a.createdAt];
  }))+'</details>';
}

function closePayrollAdjustment() {
  const dialog=document.getElementById("payroll-adjustment-dialog");
  if(typeof dialog.close==="function")dialog.close();else dialog.open=false;
}

function openPayrollAdjustment(day,employeeId,year,month) {
  const dialog=document.getElementById("payroll-adjustment-dialog");
  Object.assign(dialog.dataset,{employeeId:employeeId,year:String(year),month:String(month),date:day.date});
  ["hours","absence","pay","reason"].forEach(function(field){document.getElementById("payroll-adjustment-"+field).value="";});
  document.getElementById("payroll-adjustment-hours").placeholder="Current: "+String(day.workedHours ?? "—");
  document.getElementById("payroll-adjustment-date").textContent=adminDate(day.date);
  document.getElementById("payroll-adjustment-error").textContent="";
  if(typeof dialog.showModal==="function")dialog.showModal();else dialog.open=true;
}

async function savePayrollAdjustment() {
  const dialog=document.getElementById("payroll-adjustment-dialog");
  const save=document.getElementById("payroll-adjustment-save");
  if(save.disabled)return;
  const reason=document.getElementById("payroll-adjustment-reason").value.trim();
  const values={workHours:document.getElementById("payroll-adjustment-hours").value,absenceDays:document.getElementById("payroll-adjustment-absence").value,payAmount:document.getElementById("payroll-adjustment-pay").value};
  const error=document.getElementById("payroll-adjustment-error");
  if(Object.values(values).every(function(value){return value==="";})){error.textContent="Enter an adjustment";return;}
  const payload={action:"adminSaveMonthlyAdjustment",token:getAdminToken(),employeeId:dialog.dataset.employeeId,year:Number(dialog.dataset.year),month:Number(dialog.dataset.month),date:dialog.dataset.date,reason:reason};
  Object.keys(values).forEach(function(key){if(values[key]!=="")payload[key]=Number(values[key]);});
  save.disabled=true;error.textContent="";
  try{await postToBackend(payload);closePayrollAdjustment();await loadPayroll();setAdminResult("Adjustment saved",false);}
  catch(failure){error.textContent=failure.message || "Could not save adjustment";}
  finally{save.disabled=false;}
}

function payrollMoney(value) {
  return "MYR " + Number(value || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function payrollHours(value) {
  return Number(value || 0).toFixed(1) + " h";
}

// One label per day, the most important thing about it first.
function payrollDayStatus(day, today) {
  const warnings = day.warnings || [];
  if (warnings.some(function (warning) { return /Missing clock-out/.test(warning); })) return { label: "Missing clock-out", tone: "bad" };
  if (warnings.length) return { label: "Needs review", tone: "warn" };
  if (Number(day.absenceDays) >= 1) return { label: "Absent", tone: "bad" };
  if (Number(day.absenceDays) > 0) return { label: "Half day absent", tone: "warn" };
  if (day.overtime && day.overtime.status === "pending") return { label: "Overtime pending", tone: "accent" };
  if (day.overtime && day.overtime.status === "rejected") return { label: "Overtime rejected", tone: "quiet" };
  if (Number(day.overtimeHours) > 0) return { label: "Overtime", tone: "accent" };
  if (Number(day.leaveHours) > 0) return { label: "Leave", tone: "info" };
  if (Number(day.workedHours) > 0) return { label: "Worked", tone: "ok" };
  return { label: day.date > today ? "Upcoming" : "Day off", tone: "quiet" };
}

function payrollDate(date) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function payrollLine(label, value) {
  const row = todayEl("div", "payroll-line");
  row.append(todayEl("dt", "", label), todayEl("dd", "", value));
  return row;
}

function payrollDayRow(day, context) {
  const details = todayEl("details", "payroll-day");
  const status = payrollDayStatus(day, localToday());
  const summary = todayEl("summary", "payroll-day-summary");
  summary.append(todayEl("span", "payroll-day-date", payrollDate(day.date)), todayEl("span", "payroll-day-hours", payrollHours(day.workedHours)), todayEl("span", "status-badge tone-" + status.tone, status.label));
  const list = todayEl("dl", "payroll-lines");
  list.append(payrollLine("Scheduled", payrollHours(day.scheduledHours)), payrollLine("Worked", payrollHours(day.workedHours)));
  if (Number(day.leaveHours) > 0) list.append(payrollLine("Leave", payrollHours(day.leaveHours) + (day.leaveType ? " · " + day.leaveType : "")));
  if (Number(day.overtimeHours) > 0) list.append(payrollLine("Overtime", payrollHours(day.overtimeHours) + " · " + payrollMoney(day.overtimePay)));
  if (day.overtime && day.overtime.status === "rejected") list.append(payrollLine("Regular hours credited", payrollHours(day.creditedHours)));
  if (Number(day.absenceDays) > 0) list.append(payrollLine("Absence", Number(day.absenceDays) + " day · " + payrollMoney(day.absenceDeduction)));
  if (Number(day.payAdjustment)) list.append(payrollLine("Pay adjustment", payrollMoney(day.payAdjustment)));
  list.append(payrollLine("Punches", (day.punches || []).map(function (punch) { return punch.time + " " + (punch.punchType || "punch") + (punch.corrected ? " (correction)" : ""); }).join(" · ") || "—"));
  if ((day.warnings || []).length) list.append(payrollLine("Review", day.warnings.join(" · ")));
  const adjust = todayEl("button", "ghost-btn", "Adjust day");
  adjust.type = "button";
  adjust.addEventListener("click", function () { openPayrollAdjustment(day, context.employeeId, context.year, context.month); });
  details.append(summary, list, adjust);
  const overtime = day.overtime;
  if (overtime && overtime.status === "pending") {
    list.append(payrollLine("Overtime pending", payrollHours(overtime.hours)));
    const actions = todayEl("div", "request-actions");
    ["approved", "rejected"].forEach(function (status) {
      const button = requestButton(status === "approved" ? "Approve overtime" : "Reject overtime", "ghost-btn", function () {
        runPayrollAction(button, {
          action: "adminReviewOvertime", employeeId: context.employeeId, year: context.year, month: context.month,
          date: day.date, revision: overtime.revision, status: status
        });
      });
      actions.append(button);
    });
    details.append(actions);
  }
  if (overtime && (overtime.history || []).length) {
    const history = todayEl("details", "log-details");
    history.append(todayEl("summary", "", "Overtime decision history"));
    overtime.history.forEach(function (item) {
      history.append(todayEl("p", "", [payrollHours(item.hours), item.status, item.reviewedBy,
        adminDate(item.reviewedAt, true), item.reason].filter(Boolean).join(" · ")));
    });
    details.append(history);
  }
  return details;
}

// Pay first, then the month day by day; the full calculation is one tap away on each day.
function payrollBreakdown(summary) {
  const breakdown = todayEl("dl", "payroll-lines payroll-breakdown");
  breakdown.append(payrollLine("Base salary", payrollMoney(summary.baseSalary)), payrollLine("Overtime pay", payrollMoney(summary.overtimePay)), payrollLine("Deductions", payrollMoney(-Math.abs(Number(summary.absenceDeduction || 0)))), payrollLine("Adjustments", payrollMoney(summary.payAdjustment)));
  return breakdown;
}

async function runPayrollAction(button, payload) {
  button.disabled = true;
  setAdminResult("", false);
  try {
    const result = await postToBackend(Object.assign({ token: getAdminToken() }, payload));
    setAdminStatus(result.message || "Payroll updated");
    if (state.sessionRole === "admin" && state.adminView === "payroll") await loadPayroll();
  } catch (error) {
    setAdminResult(error.message || "Could not update payroll.", true);
  } finally {
    button.disabled = false;
  }
}

function renderPayrollReport(report, context) {
  const summary = report.summary || {};
  const box = document.getElementById("payroll-summary");
  box.replaceChildren();
  const monthLabel = new Date(context.year, context.month - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const breakdown = payrollBreakdown(summary);
  const stats = todayEl("p", "payroll-stats", [payrollHours(summary.workedHours) + " worked", payrollHours(summary.overtimeHours) + " overtime", payrollHours(summary.leaveHours) + " leave", Number(summary.absenceDays || 0) + " absent days"].join(" · "));
  box.append(todayEl("p", "payroll-who", (context.name || "Employee") + " · " + monthLabel), todayEl("p", "payroll-net-label", "Net pay"), todayEl("h2", "payroll-net", payrollMoney(summary.netPay)), breakdown, stats);
  if (context.payslipRevision) {
    const publish = requestButton(context.publishedAt ? "Publish revised payslip" : "Publish payslip", "primary-btn", function () {
      runPayrollAction(publish, { action: "adminPublishPayslip", employeeId: context.employeeId, year: context.year,
        month: context.month, revision: context.payslipRevision });
    });
    box.append(publish);
    if (context.publishedAt) box.append(todayEl("p", "payroll-stats", "Last published " + adminDate(context.publishedAt, true)));
  }
  const days = report.days || [];
  const pending = days.filter(function (day) { return day.overtime && day.overtime.status === "pending"; }).length;
  if (pending) box.append(todayEl("p", "payroll-review", pending + (pending === 1 ? " day has" : " days have") + " overtime awaiting review."));
  const flagged = days.filter(function (day) { return (day.warnings || []).length; }).length;
  if (flagged) box.append(todayEl("p", "payroll-review", flagged + (flagged === 1 ? " day needs" : " days need") + " review before this pay can be relied on."));
  const wrap = document.getElementById("payroll-records");
  wrap.replaceChildren();
  days.forEach(function (day) { wrap.append(payrollDayRow(day, context)); });
}

let payrollLoad = 0;
async function loadPayroll() {
  const sequence = ++payrollLoad;
  const token = getAdminToken();
  const select = document.getElementById("payroll-employee");
  const month = document.getElementById("payroll-month");
  const summary = document.getElementById("payroll-summary");
  const records = document.getElementById("payroll-records");
  const audit = document.getElementById("payroll-audit");
  summary.replaceChildren(todayEl("p", "requests-empty", "Loading monthly records..."));
  records.replaceChildren();
  audit.replaceChildren();
  const isCurrent = function () { return sequence === payrollLoad && getAdminToken() === token; };

  try {
    const employeeData = await postToBackend({ action: "adminGetEmployees", token: token, status: "all" });
    if (!isCurrent()) return;
    const people = employeeData.employees || [];
    const employeeId = select.value;
    select.innerHTML = employeeOptions(people);
    select.value = employeeId;
    const person = people.find(function (item) { return item.employeeId === employeeId; });
    if (!person) {
      summary.replaceChildren(todayEl("p", "requests-empty", "Choose an employee to see their pay."));
      return;
    }
    if (!month.value) month.value = localToday().slice(0, 7);
    const [year, selectedMonth] = month.value.split("-").map(Number);
    const data = await postToBackend({ action: "adminGetMonthlyReport", token: token, employeeId: employeeId, year: year, month: selectedMonth });
    if (!isCurrent()) return;
    const report = data.report || {};
    renderPayrollReport(report, { employeeId: employeeId, name: person.name, year: year, month: selectedMonth,
      payslipRevision: data.payslipRevision, publishedAt: data.publishedAt });
    renderPayrollAudit(report);
  } catch (error) {
    if (!isCurrent()) return;
    summary.replaceChildren(todayEl("p", "requests-empty", "Report unavailable. " + (error.message || "Could not load monthly records")));
    throw error;
  }
}
