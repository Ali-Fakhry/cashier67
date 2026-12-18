"use strict";

(() => {
  const CONFIG_KEY = "rifd-firebase-config-v1";
  const OWNER_KEY = "rifd-firebase-owner-v1";
  const SESSION_KEYS = {
    refreshToken: "rifd-firebase-refresh-token",
    uid: "rifd-firebase-uid",
    email: "rifd-firebase-email",
  };
  const COLLECTIONS = ["products", "sales", "expenses"];
  let config = loadConfig();
  let idToken = null;
  let tokenExpiresAt = 0;
  let signedInEmail = sessionStorage.getItem(SESSION_KEYS.email);
  let isSyncing = false;
  let syncTimer = null;

  const $ = (selector) => document.querySelector(selector);

  function loadConfig() {
    try {
      return JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}");
    } catch (error) {
      console.error("Could not load Firebase configuration:", error);
      return {};
    }
  }

  function saveConfig(apiKey, projectId) {
    config = { apiKey: apiKey.trim(), projectId: projectId.trim() };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  }

  function updateStatus(message, online = false, badge = online ? "متصل" : "غير متصل") {
    $("#cloud-status").innerHTML = `<span class="status-dot${online ? "" : " offline"}"></span><span>${escapeHtml(message)}</span>`;
    $("#cloud-badge").textContent = badge;
    $("#cloud-badge").classList.toggle("badge-ok", online);
    $("#cloud-badge").classList.toggle("badge-warning", !online);
    $("#cloud-signin").hidden = Boolean(signedInEmail);
    $("#cloud-signup").hidden = Boolean(signedInEmail);
    $("#cloud-sync-now").hidden = !signedInEmail;
    $("#cloud-signout").hidden = !signedInEmail;
    $("#cloud-form input[name=email]").readOnly = Boolean(signedInEmail);
    $("#cloud-form input[name=password]").closest("label").hidden = Boolean(signedInEmail);
    $("#cloud-form input[name=password]").required = !signedInEmail;
    $("#cloud-form input[name=apiKey]").readOnly = Boolean(signedInEmail);
    $("#cloud-form input[name=projectId]").readOnly = Boolean(signedInEmail);
    $("#cloud-form input[name=apiKey]").value = config.apiKey || "";
    $("#cloud-form input[name=projectId]").value = config.projectId || "";
    $("#cloud-form input[name=email]").value = signedInEmail || $("#cloud-form input[name=email]").value;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[char]));
  }

  async function firebaseRequest(url, options = {}) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = body?.error?.message || `HTTP_${response.status}`;
      const descriptions = {
        EMAIL_EXISTS: "هذا البريد مسجل بالفعل. سجلي الدخول بدلاً من إنشاء حساب.",
        EMAIL_NOT_FOUND: "البريد الإلكتروني غير مسجل.",
        INVALID_PASSWORD: "كلمة المرور غير صحيحة.",
        INVALID_LOGIN_CREDENTIALS: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
        WEAK_PASSWORD: "كلمة المرور يجب أن تتكون من ٦ أحرف على الأقل.",
        USER_DISABLED: "هذا الحساب معطل.",
        OPERATION_NOT_ALLOWED: "فعّلي تسجيل الدخول بالبريد وكلمة المرور من إعدادات Firebase Authentication.",
        PROJECT_ID_INVALID: "معرّف مشروع Firebase غير صحيح.",
        PERMISSION_DENIED: "رفضت قواعد Firestore هذا الإجراء. راجعي قواعد الأمان في README.",
        UNAUTHENTICATED: "انتهت جلسة الدخول. سجلي الدخول مرة أخرى.",
      };
      const error = new Error(descriptions[code] || `تعذر إكمال الطلب إلى Firebase (${code}).`);
      error.code = code;
      throw error;
    }
    return body;
  }

  async function authenticate(action, email, password) {
    if (!config.apiKey || !config.projectId) throw new Error("أدخلي Firebase API Key ومعرّف المشروع أولاً.");
    const endpoint = action === "signup" ? "signUp" : "signInWithPassword";
    const result = await firebaseRequest(`https://identitytoolkit.googleapis.com/v1/accounts:${endpoint}?key=${encodeURIComponent(config.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    idToken = result.idToken;
    tokenExpiresAt = Date.now() + (Number(result.expiresIn) || 3600) * 1000 - 60_000;
    signedInEmail = result.email || email;
    sessionStorage.setItem(SESSION_KEYS.refreshToken, result.refreshToken);
    sessionStorage.setItem(SESSION_KEYS.uid, result.localId);
    sessionStorage.setItem(SESSION_KEYS.email, signedInEmail);
    $("#cloud-form input[name=password]").value = "";
    updateStatus(`تم تسجيل الدخول باسم ${signedInEmail}. جارٍ مزامنة البيانات...`, true, "جارٍ المزامنة");
    $("#connection-label").textContent = navigator.onLine ? "متصل · مزامنة سحابية" : "غير متصل · الحفظ على هذا الجهاز";
    await synchronize();
  }

  async function getIdToken() {
    if (idToken && Date.now() < tokenExpiresAt) return idToken;
    const refreshToken = sessionStorage.getItem(SESSION_KEYS.refreshToken);
    if (!refreshToken) throw new Error("انتهت جلسة الدخول. سجلي الدخول مرة أخرى.");
    const form = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken });
    const result = await firebaseRequest(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    idToken = result.id_token;
    tokenExpiresAt = Date.now() + (Number(result.expires_in) || 3600) * 1000 - 60_000;
    sessionStorage.setItem(SESSION_KEYS.refreshToken, result.refresh_token);
    sessionStorage.setItem(SESSION_KEYS.uid, result.user_id);
    return idToken;
  }

  function documentUrl(collection, id = "") {
    const uid = sessionStorage.getItem(SESSION_KEYS.uid);
    const path = `users/${encodeURIComponent(uid)}/${collection}${id ? `/${encodeURIComponent(id)}` : ""}`;
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents/${path}`;
  }

  async function firestoreFetch(url, options = {}) {
    const token = await getIdToken();
    return firebaseRequest(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
  }

  async function readCollection(collection) {
    const records = [];
    let pageToken = "";
    do {
      const url = new URL(documentUrl(collection));
      url.searchParams.set("pageSize", "1000");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const result = await firestoreFetch(url);
      for (const document of result.documents || []) {
        const id = document.name.split("/").pop();
        const fields = document.fields || {};
        const rawData = fields.data?.stringValue;
        if (typeof rawData !== "string") throw new Error(`بيانات غير صالحة في سجل ${collection}.`);
        let data;
        try {
          data = JSON.parse(rawData);
        } catch {
          throw new Error(`تعذر قراءة سجل ${collection} من Firebase.`);
        }
        records.push({ ...data, id, updatedAt: fields.updatedAt?.stringValue || data.updatedAt || "1970-01-01T00:00:00.000Z" });
      }
      pageToken = result.nextPageToken || "";
    } while (pageToken);
    return records;
  }

  async function writeRecord(collection, record) {
    if (!/^[A-Za-z0-9_-]+$/.test(record.id)) throw new Error(`معرّف غير صالح في مجموعة ${collection}.`);
    const url = new URL(documentUrl(collection, record.id));
    url.searchParams.append("updateMask.fieldPaths", "data");
    url.searchParams.append("updateMask.fieldPaths", "updatedAt");
    await firestoreFetch(url, {
      method: "PATCH",
      body: JSON.stringify({
        fields: {
          data: { stringValue: JSON.stringify(record) },
          updatedAt: { stringValue: record.updatedAt || record.createdAt || new Date().toISOString() },
        },
      }),
    });
  }

  async function readSettings() {
    const url = documentUrl("settings", "main");
    try {
      const result = await firestoreFetch(url);
      const data = JSON.parse(result.fields?.data?.stringValue || "{}");
      return { ...data, updatedAt: result.fields?.updatedAt?.stringValue || data.updatedAt || "1970-01-01T00:00:00.000Z" };
    } catch (error) {
      if (error.code === "NOT_FOUND") return null;
      throw error;
    }
  }

  async function writeSettings(settings) {
    const url = new URL(documentUrl("settings", "main"));
    url.searchParams.append("updateMask.fieldPaths", "data");
    url.searchParams.append("updateMask.fieldPaths", "updatedAt");
    await firestoreFetch(url, {
      method: "PATCH",
      body: JSON.stringify({
        fields: {
          data: { stringValue: JSON.stringify(settings) },
          updatedAt: { stringValue: settings.updatedAt },
        },
      }),
    });
  }

  function mergeRecords(localRecords, remoteRecords, isFresh) {
    if (isFresh && remoteRecords.length) return remoteRecords;
    const localById = new Map(localRecords.map((record) => [record.id, record]));
    const remoteById = new Map(remoteRecords.map((record) => [record.id, record]));
    const merged = new Map();
    for (const id of new Set([...localById.keys(), ...remoteById.keys()])) {
      const local = localById.get(id);
      const remote = remoteById.get(id);
      if (!local) merged.set(id, remote);
      else if (!remote || (local.updatedAt || local.createdAt || "") >= (remote.updatedAt || remote.createdAt || "")) merged.set(id, local);
      else merged.set(id, remote);
    }
    return [...merged.values()];
  }

  async function synchronize() {
    if (isSyncing) return;
    if (!navigator.onLine) {
      updateStatus("أنتِ غير متصلة بالإنترنت. ستظل البيانات محفوظة محلياً.", false, "دون اتصال");
      return;
    }
    if (!sessionStorage.getItem(SESSION_KEYS.uid)) throw new Error("سجلي الدخول إلى Firebase قبل المزامنة.");
    const uid = sessionStorage.getItem(SESSION_KEYS.uid);
    const linkedUid = localStorage.getItem(OWNER_KEY);
    if (linkedUid && linkedUid !== uid) {
      throw new Error("هذه البيانات المحلية مرتبطة بحساب Firebase آخر. سجلي الخروج، نزّلي نسخة احتياطية، ثم امسحي بيانات الجهاز قبل ربط حساب مختلف.");
    }
    isSyncing = true;
    updateStatus("جارٍ جلب التغييرات ومزامنتها...", true, "جارٍ المزامنة");
    try {
      const localState = window.RifdApp.getBusinessState();
      const isFresh = !window.RifdApp.hasSavedState();
      const nextState = { ...localState };
      for (const collection of COLLECTIONS) {
        const [remoteRecords] = await Promise.all([readCollection(collection)]);
        nextState[collection] = mergeRecords(localState[collection], remoteRecords, isFresh);
      }
      const remoteSettings = await readSettings();
      const localSettings = {
        businessName: localState.businessName,
        businessType: localState.businessType,
        updatedAt: localState.settingsUpdatedAt || "1970-01-01T00:00:00.000Z",
      };
      const settings = remoteSettings && (isFresh || remoteSettings.updatedAt > localSettings.updatedAt) ? remoteSettings : localSettings;
      nextState.businessName = settings.businessName || localState.businessName;
      nextState.businessType = settings.businessType || localState.businessType;
      nextState.settingsUpdatedAt = settings.updatedAt || localSettings.updatedAt;
      if (!window.RifdApp.replaceState(nextState)) throw new Error("تعذر حفظ البيانات المدمجة على هذا الجهاز.");

      const localAfterMerge = window.RifdApp.getBusinessState();
      for (const collection of COLLECTIONS) {
        const remoteById = new Map((await readCollection(collection)).map((record) => [record.id, record]));
        const pending = localAfterMerge[collection].filter((record) => {
          const remote = remoteById.get(record.id);
          return !remote || (record.updatedAt || record.createdAt || "") >= (remote.updatedAt || remote.createdAt || "");
        });
        for (let index = 0; index < pending.length; index += 10) {
          await Promise.all(pending.slice(index, index + 10).map((record) => writeRecord(collection, record)));
        }
      }
      const currentSettings = {
        businessName: localAfterMerge.businessName,
        businessType: localAfterMerge.businessType,
        updatedAt: localAfterMerge.settingsUpdatedAt || new Date().toISOString(),
      };
      if (!remoteSettings || currentSettings.updatedAt >= remoteSettings.updatedAt) await writeSettings(currentSettings);
      localStorage.setItem(OWNER_KEY, uid);
      updateStatus(`تمت المزامنة بنجاح · ${signedInEmail}`, true, "متصل");
      $("#connection-label").textContent = "متصل · مزامنة سحابية";
    } finally {
      isSyncing = false;
    }
  }

  function showError(error) {
    console.error("Firebase operation failed:", error);
    updateStatus(error.message || "تعذرت المزامنة. راجعي إعدادات Firebase والاتصال.", false, "تعذرت المزامنة");
    $("#connection-label").textContent = navigator.onLine ? "المزامنة متوقفة" : "غير متصل · الحفظ على هذا الجهاز";
  }

  async function withBusy(button, action) {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  }

  function signOut() {
    for (const key of Object.values(SESSION_KEYS)) sessionStorage.removeItem(key);
    idToken = null;
    tokenExpiresAt = 0;
    signedInEmail = null;
    updateStatus("تم تسجيل الخروج. بيانات هذا الجهاز لم تتغير.", false, "غير متصل");
    $("#cloud-form input[name=email]").readOnly = false;
    $("#cloud-form input[name=apiKey]").readOnly = false;
    $("#cloud-form input[name=projectId]").readOnly = false;
    $("#cloud-form input[name=password]").value = "";
    $("#connection-label").textContent = navigator.onLine ? "متصل · محلي فقط" : "غير متصل · الحفظ على هذا الجهاز";
  }

  function bindEvents() {
    const form = $("#cloud-form");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      saveConfig(String(values.get("apiKey")), String(values.get("projectId")));
      const button = $("#cloud-signin");
      withBusy(button, () => authenticate("signin", String(values.get("email")), String(values.get("password"))));
    });
    $("#cloud-signup").addEventListener("click", () => {
      if (!form.reportValidity()) return;
      const values = new FormData(form);
      saveConfig(String(values.get("apiKey")), String(values.get("projectId")));
      withBusy($("#cloud-signup"), () => authenticate("signup", String(values.get("email")), String(values.get("password"))));
    });
    $("#cloud-sync-now").addEventListener("click", () => withBusy($("#cloud-sync-now"), synchronize));
    $("#cloud-signout").addEventListener("click", signOut);
    window.addEventListener("online", () => {
      if (signedInEmail) synchronize().catch(showError);
    });
    window.addEventListener("offline", () => {
      if (signedInEmail) updateStatus("أنتِ غير متصلة بالإنترنت. التغييرات ستُحفظ محلياً وتُزامن عند عودة الاتصال.", false, "دون اتصال");
    });
    window.addEventListener("rifd:data-changed", () => {
      if (!signedInEmail || isSyncing || !navigator.onLine) return;
      window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => synchronize().catch(showError), 500);
    });
  }

  async function restoreSession() {
    if (!sessionStorage.getItem(SESSION_KEYS.refreshToken) || !config.apiKey || !config.projectId) {
      updateStatus("غير مربوط. أدخلي إعدادات Firebase لتفعيل المزامنة.", false);
      return;
    }
    signedInEmail = sessionStorage.getItem(SESSION_KEYS.email);
    updateStatus(`تم استعادة جلسة ${signedInEmail}.`, true, "متصل");
    if (navigator.onLine) await synchronize();
    else updateStatus("أنتِ غير متصلة بالإنترنت. ستُزامن التغييرات عند عودة الاتصال.", false, "دون اتصال");
  }

  function initialize() {
    bindEvents();
    updateStatus("غير مربوط. أدخلي إعدادات Firebase لتفعيل المزامنة.", false);
    restoreSession().catch(showError);
  }

  initialize();
  window.RifdCloud = { isSignedIn: () => Boolean(signedInEmail) };
})();
