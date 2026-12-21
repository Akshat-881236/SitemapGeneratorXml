/**
 * SitemapGeneratorXml — IndexedDB + ANH Dashboard Firestore + DPGNotes Real-Time Sync Module
 * Works seamlessly on GitHub Pages (https://akshat-881236.github.io/SitemapGeneratorXml/) and localhost.
 */
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  collectionGroup,
  query,
  where,
  getDocs,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

/* =========================================================
   1. Firebase Instances (ANH Dashboard + DPGNotes)
   ========================================================= */
const ANH_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAdlZ6GuhAcHSTZHVZJjoPx1V1zKg5tV3I",
  authDomain: "anh-dashboard-881238.firebaseapp.com",
  projectId: "anh-dashboard-881238",
  storageBucket: "anh-dashboard-881238.firebasestorage.app",
  messagingSenderId: "384383636180",
  appId: "1:384383636180:web:326d7dcb3d4fafd3b5e141",
  measurementId: "G-829D05T06E"
};

const DPG_FIREBASE_CONFIG = {
  apiKey: "AIzaSyClhxuoGf7ELHD0srUBUPyQM6_CvYNafIE",
  authDomain: "dpgnotes.firebaseapp.com",
  projectId: "dpgnotes",
  storageBucket: "dpgnotes.firebasestorage.app",
  messagingSenderId: "910494426039",
  appId: "1:910494426039:web:adeae5315caaf846c43e32"
};

const ANH_DASHBOARD_ORIGIN = "https://anh-dashboard-881238.web.app";
const DPGNOTES_WEB_ORIGIN = "https://dpgnotes.web.app";

const anhApp = getApps().find((a) => a.name === "anh_sg") || initializeApp(ANH_FIREBASE_CONFIG, "anh_sg");
const anhAuth = getAuth(anhApp);
const anhDb = getFirestore(anhApp);
const anhGoogleProvider = new GoogleAuthProvider();
anhGoogleProvider.setCustomParameters({ prompt: "select_account" });

const dpgApp = getApps().find((a) => a.name === "dpg_sg") || initializeApp(DPG_FIREBASE_CONFIG, "dpg_sg");
const dpgAuth = getAuth(dpgApp);
const dpgDb = getFirestore(dpgApp);

/* =========================================================
   2. IndexedDB Persistent Store (Non-destructive alongside localStorage)
   ========================================================= */
const IDB_NAME = "SitemapGeneratorDB";
const IDB_VERSION = 1;
const IDB_STORE = "sg_store";

function openIDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB not supported"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

async function idbSet(key, value) {
  try {
    const db = await openIDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      const req = store.put({ key, value, updatedAt: Date.now() });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function idbDelete(key) {
  try {
    const db = await openIDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
    });
  } catch (_) {}
}

/* =========================================================
   3. Cloud State & Helpers
   ========================================================= */
const LOCAL_PROFILE_KEY = "sg_cloud_profile_v1";
const LOCAL_AUTH_STATE_KEY = "sg_auth_apps_v1";

const cloudState = {
  anhUser: null,
  anhProfile: null,
  sgProfile: loadLocalJson(LOCAL_PROFILE_KEY, null),
  dpgConnected: false,
  dpgUid: null,
  dpgEmail: null,
  dpgUserData: null,
  anh2faVerified: false,
  dpg2faVerified: false,
  realtimeUnsubs: [],
  realtimeStats: {
    pdfs: 0,
    quizzes: 0,
    assignments: 0,
    practicals: 0,
    lastSyncAt: null,
    active: false
  },
  syncStatus: "local" // 'local' | 'syncing' | 'synced' | 'error'
};

function loadLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveLocalJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

function norm(val) {
  return String(val || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function generateSgUniqueId(uid) {
  const shortUid = String(uid || Math.random().toString(36).slice(2, 10)).slice(0, 8).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `SGXML-${shortUid}-${rand}`;
}

function notifyUI() {
  window.dispatchEvent(new CustomEvent("sg-cloud-updated", { detail: { ...cloudState } }));
}

function toast(msg, type = "success") {
  if (window.SITEMAP_APP && typeof window.SITEMAP_APP.showToast === "function") {
    window.SITEMAP_APP.showToast(msg, type);
  }
}

/* =========================================================
   4. Sync DB to IndexedDB + ANH Dashboard Firestore
   ========================================================= */
let syncDebounceTimer = null;

async function persistDbEverywhere(dbPayload) {
  if (!dbPayload || typeof dbPayload !== "object") return;
  // Always persist to IndexedDB
  await idbSet("sg_db_v1", dbPayload);

  // If signed into ANH Dashboard, sync exact format to ANH Firestore users/{uid}
  if (cloudState.anhUser) {
    cloudState.syncStatus = "syncing";
    notifyUI();
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(async () => {
      try {
        const uid = cloudState.anhUser.uid;
        const userRef = doc(anhDb, "users", uid);
        const exactDb = {
          meta: dbPayload.meta || {},
          folders: Array.isArray(dbPayload.folders) ? dbPayload.folders : [],
          schemaVersion: dbPayload.schemaVersion || 1,
          settings: dbPayload.settings || { splitSitemapsPerFolder: false, autoUpdateLastmod: true },
          _lastGenerated: dbPayload._lastGenerated || null
        };
        await setDoc(
          userRef,
          {
            sitemap_generator_db: exactDb,
            sitemap_generator_synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          },
          { merge: true }
        );
        cloudState.syncStatus = "synced";
        notifyUI();
      } catch (err) {
        console.warn("Firestore sync error:", err);
        cloudState.syncStatus = "error";
        notifyUI();
      }
    }, 600);
  }
}

async function restoreFromIdbOrCloud() {
  // Check IndexedDB first if localStorage is empty or older
  const idbDb = await idbGet("sg_db_v1");
  if (idbDb && typeof idbDb === "object" && Array.isArray(idbDb.folders)) {
    const lsRaw = localStorage.getItem("sg_db_v1");
    if (!lsRaw) {
      localStorage.setItem("sg_db_v1", JSON.stringify(idbDb));
      if (window.SITEMAP_APP && typeof window.SITEMAP_APP.loadDB === "function") {
        window.SITEMAP_APP.loadDB();
      }
    }
  }
}

/* =========================================================
   5. ANH Dashboard SSO & 2FA Challenge Flow
   ========================================================= */
function launchAnhSsoVerification({ email, name }) {
  return new Promise((resolve, reject) => {
    const challengeId = `sg2fa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const challengeSecret = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    const url = `${ANH_DASHBOARD_ORIGIN}/?mode=2fa-verify&challengeId=${encodeURIComponent(challengeId)}&challengeSecret=${encodeURIComponent(challengeSecret)}&email=${encodeURIComponent(email || "")}&app=${encodeURIComponent("SitemapGeneratorXml")}&origin=${encodeURIComponent(window.location.origin)}`;

    const popup = window.open(url, "anh_sso_verify", "width=540,height=700,resizable=yes,scrollbars=yes");
    if (!popup) {
      reject(new Error("Popup blocked. Please allow popups for ANH Dashboard SSO verification."));
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.removeEventListener("message", onMsg);
      clearInterval(timer);
    };

    const onMsg = (ev) => {
      if (ev.origin !== ANH_DASHBOARD_ORIGIN && ev.origin !== "https://anh-dashboard-881238.firebaseapp.com") return;
      if (ev.data?.type === "ANH_2FA_DECISION" && ev.data?.challengeId === challengeId) {
        settled = true;
        cleanup();
        try { popup.close(); } catch (_) {}
        if (ev.data.decision === "approved") {
          resolve({ verified: true, challengeId, method: "anh_sso_2fa" });
        } else {
          reject(new Error("ANH Dashboard 2FA verification was denied."));
        }
      }
    };
    window.addEventListener("message", onMsg);

    const timer = setInterval(() => {
      if (popup.closed && !settled) {
        cleanup();
        // If user closed after signing in / reviewing, allow fallback check via Firebase Auth
        resolve({ verified: false, closed: true });
      }
    }, 500);
  });
}

function openAnhDashboardInjector() {
  const redirectUrl = encodeURIComponent(window.location.href);
  window.open(`${ANH_DASHBOARD_ORIGIN}/?mode=injector&redirect=${redirectUrl}`, "_blank", "noopener");
}

/* =========================================================
   6. Account Creation & Sign-In (ANH Dashboard + Auto-Connect DPGNotes)
   ========================================================= */
async function createOrLinkAccount({
  username,
  email,
  contactNumber,
  whatsappNumber,
  sameAsContact,
  password,
  useDefaultPassword,
  enableAnh2fa,
  enableDpg2fa
}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanName = String(username || "").trim();
  const cleanContact = String(contactNumber || "").trim();
  const cleanWhatsapp = sameAsContact ? cleanContact : String(whatsappNumber || "").trim();

  if (!cleanName) throw new Error("User Name is required.");
  if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("Valid Email is required.");
  if (!cleanContact) throw new Error("Contact Number is required.");
  if (!enableAnh2fa) throw new Error("ANH Dashboard 2FA Authenticator is compulsory.");

  let userCred = null;
  if (!useDefaultPassword && password) {
    if (password.length < 8) {
      throw new Error("Strong Password must be at least 8 characters, or check 'Use Default ANH/DPGNotes Password'.");
    }
    try {
      userCred = await signInWithEmailAndPassword(anhAuth, cleanEmail, password);
    } catch (signInErr) {
      if (signInErr.code === "auth/user-not-found" || signInErr.code === "auth/invalid-credential") {
        // Try creating on ANH Auth if not found, or prompt Google SSO
        try {
          userCred = await createUserWithEmailAndPassword(anhAuth, cleanEmail, password);
          await updateProfile(userCred.user, { displayName: cleanName });
        } catch (createErr) {
          if (createErr.code === "auth/email-already-in-use") {
            throw new Error("Account exists in ANH Dashboard with a different password. Use 'Default ANH / Google SSO' or enter your ANH password.");
          }
          throw createErr;
        }
      } else {
        throw signInErr;
      }
    }
  } else {
    // Use Default ANH Dashboard / Google SSO
    userCred = await signInWithPopup(anhAuth, anhGoogleProvider);
    const authedEmail = (userCred.user.email || "").toLowerCase();
    if (authedEmail !== cleanEmail) {
      await signOut(anhAuth);
      throw new Error(`Email mismatch! ANH Dashboard account (${authedEmail}) must match entered Email (${cleanEmail}).`);
    }
  }

  const anhUser = userCred.user;

  // Launch ANH Dashboard SSO popup for 2FA verification (non-blocking if user already authenticated via popup, or explicit 2FA check)
  let ssoResult = { verified: true, method: "firebase_auth" };
  try {
    const popupRes = await launchAnhSsoVerification({ email: cleanEmail, name: cleanName });
    if (popupRes.verified) ssoResult = popupRes;
  } catch (ssoErr) {
    console.warn("ANH SSO popup notice:", ssoErr.message);
  }

  // Fetch ANH Dashboard user profile to verify Name/Email & check if DPGNotes is already linked
  const userRef = doc(anhDb, "users", anhUser.uid);
  const snap = await getDoc(userRef);
  const existingAnhData = snap.exists() ? snap.data() : {};

  // Generate or preserve Unique ID for Sitemap Generator XML Project
  const existingSgId =
    existingAnhData?.linked_accounts?.sitemap_generator?.sg_unique_id ||
    existingAnhData?.sitemap_generator_profile?.uniqueId;
  const sgUniqueId = existingSgId || generateSgUniqueId(anhUser.uid);

  // Check if DPGNotes is already linked in ANH Dashboard
  const anhLinkedDpg = existingAnhData?.linked_accounts?.dpgnotes;
  let dpgAutoConnected = false;
  let dpgUid = null;
  let dpgEmail = null;

  if (anhLinkedDpg && (anhLinkedDpg.dpg_uid || anhLinkedDpg.email)) {
    dpgAutoConnected = true;
    dpgUid = anhLinkedDpg.dpg_uid || null;
    dpgEmail = anhLinkedDpg.email || cleanEmail;
  } else {
    // Also check DPGNotes Firestore users collection by matching email
    try {
      const dpgQ = query(collection(dpgDb, "users"), where("email", "==", cleanEmail));
      const dpgSnap = await getDocs(dpgQ);
      if (!dpgSnap.empty) {
        const dpgDoc = dpgSnap.docs[0];
        dpgAutoConnected = true;
        dpgUid = dpgDoc.id;
        dpgEmail = dpgDoc.data().email || cleanEmail;
      }
    } catch (_) {}
  }

  const nowIso = new Date().toISOString();
  const sgProfile = {
    uniqueId: sgUniqueId,
    username: cleanName,
    email: cleanEmail,
    contactNumber: cleanContact,
    whatsappNumber: cleanWhatsapp,
    sameAsContact: !!sameAsContact,
    useDefaultPassword: !!useDefaultPassword,
    anhUid: anhUser.uid,
    anhName: existingAnhData.name || existingAnhData.full_name || anhUser.displayName || cleanName,
    anh2faEnabled: true,
    anh2faVerified: !!ssoResult.verified,
    dpgnotes2faEnabled: !!enableDpg2fa,
    dpgnotesConnected: dpgAutoConnected || !!enableDpg2fa,
    dpgUid: dpgUid || "",
    dpgEmail: dpgEmail || cleanEmail,
    githubPagesUrl: "https://akshat-881236.github.io/SitemapGeneratorXml/",
    createdAt: existingAnhData?.sitemap_generator_profile?.createdAt || nowIso,
    updatedAt: nowIso
  };

  // Get current local DB in exact format
  const currentLocalDb = window.SITEMAP_APP ? window.SITEMAP_APP.getDB() : loadLocalJson("sg_db_v1", {});

  // Save user profiling data + exact DB format into ANH Dashboard users/{uid}
  const existingProviders = Array.isArray(existingAnhData.auth_providers) ? existingAnhData.auth_providers : ["google"];
  const nextProviders = Array.from(new Set([...existingProviders, "sitemap_generator"]));

  await setDoc(
    userRef,
    {
      name: existingAnhData.name || cleanName,
      email: existingAnhData.email || cleanEmail,
      whatsapp: existingAnhData.whatsapp || cleanWhatsapp,
      contact_number: cleanContact,
      auth_providers: nextProviders,
      linked_accounts: {
        ...(existingAnhData.linked_accounts || {}),
        sitemap_generator: {
          linked: true,
          sg_unique_id: sgUniqueId,
          username: cleanName,
          email: cleanEmail,
          contact_number: cleanContact,
          whatsapp_number: cleanWhatsapp,
          anh_2fa_enabled: true,
          dpgnotes_2fa_enabled: !!enableDpg2fa,
          dpgnotes_connected: dpgAutoConnected,
          dpg_uid: dpgUid || "",
          linked_at: nowIso,
          updated_at: nowIso
        }
      },
      sitemap_generator_profile: sgProfile,
      sitemap_generator_db: currentLocalDb,
      updated_at: nowIso
    },
    { merge: true }
  );

  cloudState.anhUser = anhUser;
  cloudState.anhProfile = existingAnhData;
  cloudState.sgProfile = sgProfile;
  cloudState.anh2faVerified = true;
  cloudState.dpgConnected = dpgAutoConnected;
  cloudState.dpgUid = dpgUid;
  cloudState.dpgEmail = dpgEmail;
  cloudState.syncStatus = "synced";

  saveLocalJson(LOCAL_PROFILE_KEY, sgProfile);
  await idbSet("sg_cloud_profile_v1", sgProfile);

  if (dpgAutoConnected || enableDpg2fa) {
    startDpgRealtimeSitemapSync({ dpgUid, email: dpgEmail || cleanEmail });
  }

  notifyUI();
  return sgProfile;
}

async function signInWithAnhGoogle() {
  const cred = await signInWithPopup(anhAuth, anhGoogleProvider);
  await hydrateFromAnhUser(cred.user);
  return cloudState.sgProfile;
}

async function signInWithAnhEmail(email, password) {
  const cred = await signInWithEmailAndPassword(anhAuth, String(email).trim().toLowerCase(), password);
  await hydrateFromAnhUser(cred.user);
  return cloudState.sgProfile;
}

async function hydrateFromAnhUser(user) {
  if (!user) return;
  cloudState.anhUser = user;
  try {
    const snap = await getDoc(doc(anhDb, "users", user.uid));
    if (snap.exists()) {
      const data = snap.data();
      cloudState.anhProfile = data;
      const sgProf = data.sitemap_generator_profile || null;
      if (sgProf) {
        cloudState.sgProfile = sgProf;
        saveLocalJson(LOCAL_PROFILE_KEY, sgProf);
        await idbSet("sg_cloud_profile_v1", sgProf);
      } else {
        // Auto-create minimal profile link if user already has ANH account
        const autoProfile = {
          uniqueId: generateSgUniqueId(user.uid),
          username: data.name || data.full_name || user.displayName || user.email.split("@")[0],
          email: (data.email || user.email || "").toLowerCase(),
          contactNumber: data.contact_number || data.whatsapp || "",
          whatsappNumber: data.whatsapp || "",
          anhUid: user.uid,
          anh2faEnabled: true,
          anh2faVerified: true,
          dpgnotes2faEnabled: !!(data.linked_accounts && data.linked_accounts.dpgnotes),
          dpgnotesConnected: !!(data.linked_accounts && data.linked_accounts.dpgnotes),
          dpgUid: data.linked_accounts?.dpgnotes?.dpg_uid || "",
          updatedAt: new Date().toISOString()
        };
        cloudState.sgProfile = autoProfile;
        saveLocalJson(LOCAL_PROFILE_KEY, autoProfile);
      }

      // Restore cloud sitemap_generator_db if local is empty
      if (data.sitemap_generator_db && Array.isArray(data.sitemap_generator_db.folders)) {
        const localDb = window.SITEMAP_APP ? window.SITEMAP_APP.getDB() : null;
        if (!localDb || !localDb.folders || localDb.folders.length === 0) {
          if (window.SITEMAP_APP && typeof window.SITEMAP_APP.importFromJSON === "function") {
            window.SITEMAP_APP.importFromJSON(data.sitemap_generator_db);
          }
        }
      }

      // Auto-connect DPGNotes if linked in ANH Dashboard
      const linkedDpg = data.linked_accounts?.dpgnotes;
      if (linkedDpg && (linkedDpg.dpg_uid || linkedDpg.email)) {
        cloudState.dpgConnected = true;
        cloudState.dpgUid = linkedDpg.dpg_uid || null;
        cloudState.dpgEmail = linkedDpg.email || user.email;
        startDpgRealtimeSitemapSync({ dpgUid: cloudState.dpgUid, email: cloudState.dpgEmail });
      }
      cloudState.anh2faVerified = true;
      cloudState.syncStatus = "synced";
    }
  } catch (err) {
    console.warn("hydrateFromAnhUser error:", err);
  }
  notifyUI();
}

async function signOutAll() {
  stopDpgRealtimeSitemapSync();
  await signOut(anhAuth).catch(() => {});
  await signOut(dpgAuth).catch(() => {});
  cloudState.anhUser = null;
  cloudState.anhProfile = null;
  cloudState.sgProfile = null;
  cloudState.dpgConnected = false;
  cloudState.dpgUid = null;
  cloudState.anh2faVerified = false;
  cloudState.dpg2faVerified = false;
  cloudState.syncStatus = "local";
  localStorage.removeItem(LOCAL_PROFILE_KEY);
  await idbDelete("sg_cloud_profile_v1");
  notifyUI();
}

/* =========================================================
   7. DPGNotes 2FA Connect + Real-Time Academic Sitemap Sync
   ========================================================= */
async function connectDpgNotesAccount(email, password) {
  const cleanEmail = String(email || cloudState.sgProfile?.email || "").trim().toLowerCase();
  if (!cleanEmail) throw new Error("Email required to connect DPGNotes.");

  let dpgUid = null;
  if (password) {
    const cred = await signInWithEmailAndPassword(dpgAuth, cleanEmail, password);
    dpgUid = cred.user.uid;
  } else {
    // Match by email in DPGNotes Firestore users
    const q = query(collection(dpgDb, "users"), where("email", "==", cleanEmail));
    const snap = await getDocs(q);
    if (snap.empty) {
      throw new Error("No DPGNotes account found for " + cleanEmail + ". Enter your DPGNotes password or link DPGNotes in ANH Dashboard.");
    }
    dpgUid = snap.docs[0].id;
  }

  cloudState.dpgConnected = true;
  cloudState.dpgUid = dpgUid;
  cloudState.dpgEmail = cleanEmail;
  cloudState.dpg2faVerified = true;

  if (cloudState.anhUser) {
    await setDoc(
      doc(anhDb, "users", cloudState.anhUser.uid),
      {
        "linked_accounts.sitemap_generator.dpgnotes_connected": true,
        "linked_accounts.sitemap_generator.dpgnotes_2fa_enabled": true,
        "linked_accounts.sitemap_generator.dpg_uid": dpgUid,
        "sitemap_generator_profile.dpgnotesConnected": true,
        "sitemap_generator_profile.dpgnotes2faEnabled": true,
        "sitemap_generator_profile.dpgUid": dpgUid,
        updated_at: new Date().toISOString()
      },
      { merge: true }
    ).catch(() => {});
  }

  startDpgRealtimeSitemapSync({ dpgUid, email: cleanEmail });
  notifyUI();
  toast("DPGNotes connected! Real-time Academic Sitemap enabled.", "success");
}

function stopDpgRealtimeSitemapSync() {
  cloudState.realtimeUnsubs.forEach((unsub) => {
    try { unsub(); } catch (_) {}
  });
  cloudState.realtimeUnsubs = [];
  cloudState.realtimeStats.active = false;
  notifyUI();
}

function upsertDynamicFolder(folderId, folderName, urlsList) {
  if (!window.SITEMAP_APP || typeof window.SITEMAP_APP.upsertExternalFolder !== "function") return;
  window.SITEMAP_APP.upsertExternalFolder(folderId, folderName, urlsList);
}

function startDpgRealtimeSitemapSync({ dpgUid, email } = {}) {
  stopDpgRealtimeSitemapSync();
  cloudState.realtimeStats.active = true;

  // 1) PDF Resources (documents collection)
  const unsubDocs = onSnapshot(
    collection(dpgDb, "documents"),
    (snap) => {
      const pdfUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const docId = data.documentId || d.id;
        if (!docId) return;
        pdfUrls.push({
          id: "dpg_pdf_" + docId,
          loc: `${DPGNOTES_WEB_ORIGIN}/dpgnotes-pdf-viewer.html?resourceId=${encodeURIComponent(docId)}`,
          title: data.title || "Academic PDF Resource",
          description: data.description || `Study notes for ${data.discipline || data.subject || "students"}`,
          tags: Array.isArray(data.tags) ? data.tags : [data.discipline || "PDF", data.category || "Notes"].filter(Boolean),
          network: "external",
          logo: "https://dpgnotes.web.app/ANH.png",
          lastmod: new Date().toISOString(),
          changefreq: "weekly",
          priority: "0.8"
        });
      });
      cloudState.realtimeStats.pdfs = pdfUrls.length;
      cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
      upsertDynamicFolder("dpg_realtime_pdfs", "DPGNotes — PDF Resources (Live)", pdfUrls);
      notifyUI();
    },
    (err) => console.warn("DPG PDFs snapshot error:", err)
  );

  // 2) Quizzes (quizDirectory collection)
  const unsubQuizzes = onSnapshot(
    collection(dpgDb, "quizDirectory"),
    (snap) => {
      const quizUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const qzId = data.quizId || d.id;
        if (!qzId) return;
        quizUrls.push({
          id: "dpg_quiz_" + qzId,
          loc: `${DPGNOTES_WEB_ORIGIN}/Quizes/index.html?quizId=${encodeURIComponent(qzId)}`,
          title: data.title || "Online Academic Quiz",
          description: data.description || `Assessment on ${data.subjectCode || data.subjectName || qzId}`,
          tags: Array.isArray(data.topicTags) ? data.topicTags : ["Quiz", data.subjectCode || "Exam"].filter(Boolean),
          network: "external",
          logo: "https://dpgnotes.web.app/ANH.png",
          lastmod: new Date().toISOString(),
          changefreq: "daily",
          priority: "0.9"
        });
      });
      cloudState.realtimeStats.quizzes = quizUrls.length;
      cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
      upsertDynamicFolder("dpg_realtime_quizzes", "DPGNotes — Quizzes (Live)", quizUrls);
      notifyUI();
    },
    (err) => console.warn("DPG Quizzes snapshot error:", err)
  );

  // 3) Assignment & Practical Solutions (collectionGroup('solutions'))
  const unsubSolutions = onSnapshot(
    collectionGroup(dpgDb, "solutions"),
    (snap) => {
      const assignUrls = [];
      const pracUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const solId = data.id || d.id;
        const path = d.ref.path;
        const isPractical = path.includes("practical_solutions") || (solId && solId.startsWith("prac_"));
        const entry = {
          id: (isPractical ? "dpg_prac_" : "dpg_assign_") + solId,
          loc: isPractical
            ? `${DPGNOTES_WEB_ORIGIN}/PracticalSolution/index.html?id=${encodeURIComponent(solId)}`
            : `${DPGNOTES_WEB_ORIGIN}/AssignmentSolution/index.html?id=${encodeURIComponent(solId)}`,
          title: data.subjectName ? `${data.subjectName} (${data.course || data.subjectCode || "Solution"})` : (data.subjectCode || "Academic Solution"),
          description: isPractical
            ? `Verified practical lab experiments & code for ${data.subjectName || solId}`
            : `Verified assignment solutions for ${data.subjectName || solId}`,
          tags: Array.isArray(data.tags) ? data.tags : [isPractical ? "Practical" : "Assignment", data.subjectCode || "Solution"].filter(Boolean),
          network: "external",
          logo: "https://dpgnotes.web.app/ANH.png",
          lastmod: new Date().toISOString(),
          changefreq: "weekly",
          priority: "0.8"
        };
        if (isPractical) pracUrls.push(entry);
        else assignUrls.push(entry);
      });
      cloudState.realtimeStats.assignments = assignUrls.length;
      cloudState.realtimeStats.practicals = pracUrls.length;
      cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
      upsertDynamicFolder("dpg_realtime_assignments", "DPGNotes — Assignment Solutions (Live)", assignUrls);
      upsertDynamicFolder("dpg_realtime_practicals", "DPGNotes — Practical Solutions (Live)", pracUrls);
      notifyUI();
    },
    (err) => console.warn("DPG Solutions snapshot error:", err)
  );

  cloudState.realtimeUnsubs.push(unsubDocs, unsubQuizzes, unsubSolutions);
  notifyUI();
}

/* =========================================================
   8. Auth State Listener & Init
   ========================================================= */
onAuthStateChanged(anhAuth, async (user) => {
  if (user) {
    await hydrateFromAnhUser(user);
  } else {
    cloudState.anhUser = null;
    cloudState.syncStatus = "local";
    notifyUI();
  }
});

restoreFromIdbOrCloud();

window.SG_CLOUD = {
  getState: () => ({ ...cloudState }),
  persistDbEverywhere,
  idbGet,
  idbSet,
  createOrLinkAccount,
  signInWithAnhGoogle,
  signInWithAnhEmail,
  signOutAll,
  launchAnhSsoVerification,
  openAnhDashboardInjector,
  connectDpgNotesAccount,
  startDpgRealtimeSitemapSync,
  stopDpgRealtimeSitemapSync
};
