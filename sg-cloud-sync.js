/**
 * SitemapGeneratorXml — IndexedDB + ANH Dashboard Firestore + DPGNotes Real-Time & Gemini AI Sync Module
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
  deleteField,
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
const DPGNOTES_API_BASE = "https://dpgnotes.onrender.com";

const anhApp = getApps().find((a) => a.name === "anh_sg") || initializeApp(ANH_FIREBASE_CONFIG, "anh_sg");
const anhAuth = getAuth(anhApp);
const anhDb = getFirestore(anhApp);
const anhGoogleProvider = new GoogleAuthProvider();
anhGoogleProvider.setCustomParameters({ prompt: "select_account" });

const dpgApp = getApps().find((a) => a.name === "dpg_sg") || initializeApp(DPG_FIREBASE_CONFIG, "dpg_sg");
const dpgAuth = getAuth(dpgApp);
const dpgDb = getFirestore(dpgApp);

/* =========================================================
   2. IndexedDB Persistent Store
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
      const req = tx.objectStore(IDB_STORE).get(key);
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
      const req = tx.objectStore(IDB_STORE).put({ key, value, updatedAt: Date.now() });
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

const cloudState = {
  anhUser: null,
  anhProfile: null,
  sgProfile: loadLocalJson(LOCAL_PROFILE_KEY, null),
  dpgConnected: false,
  dpgUid: null,
  dpgEmail: null,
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
  syncStatus: "local"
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
  await idbSet("sg_db_v1", dbPayload);

  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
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
function launchAnhSsoVerification({ email }) {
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
        resolve({ verified: false, closed: true });
      }
    }, 500);
  });
}

/* =========================================================
   6. Account Creation & Email/Password Auth Fix
      (ANH Dashboard uses Google SSO or DPGNotes Email/Password + /api/anh/session)
   ========================================================= */
async function authenticateWithDpgEmailPassword(cleanEmail, password, displayName, allowCreate = false) {
  try {
    const cred = await signInWithEmailAndPassword(dpgAuth, cleanEmail, password);
    return cred.user;
  } catch (err) {
    if (allowCreate && (err.code === "auth/user-not-found" || err.code === "auth/invalid-credential")) {
      try {
        const created = await createUserWithEmailAndPassword(dpgAuth, cleanEmail, password);
        if (displayName) await updateProfile(created.user, { displayName }).catch(() => {});
        await setDoc(
          doc(dpgDb, "users", created.user.uid),
          {
            uid: created.user.uid,
            name: displayName || cleanEmail.split("@")[0],
            email: cleanEmail,
            createdAt: new Date().toISOString()
          },
          { merge: true }
        ).catch(() => {});
        return created.user;
      } catch (createErr) {
        if (createErr.code === "auth/email-already-in-use") {
          throw new Error("Incorrect password for this email. Please check your password or use Google SSO.");
        }
        throw createErr;
      }
    }
    if (err.code === "auth/wrong-password" || err.code === "auth/invalid-credential") {
      throw new Error("Incorrect Email or Password. Please verify your credentials or use Google SSO.");
    }
    if (err.code === "auth/user-not-found") {
      throw new Error("No account found with this email. Switch to 'Create Account' or use ANH Google SSO.");
    }
    throw err;
  }
}

async function resolveAnhUidByEmail(cleanEmail) {
  try {
    const idxSnap = await getDoc(doc(anhDb, "email_index", cleanEmail));
    if (idxSnap.exists() && idxSnap.data().uid) {
      return idxSnap.data().uid;
    }
  } catch (_) {}
  try {
    const q = query(collection(anhDb, "users"), where("email", "==", cleanEmail));
    const snap = await getDocs(q);
    if (!snap.empty) return snap.docs[0].id;
  } catch (_) {}
  return null;
}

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

  let anhUser = null;
  let dpgUser = null;

  if (!useDefaultPassword && password) {
    if (password.length < 8) {
      throw new Error("Strong Password must be at least 8 characters, or check 'Use Default ANH/DPGNotes Password'.");
    }
    // Sign up / sign in via DPGNotes Email/Password Auth (ANH Firebase disables Email/Password directly)
    dpgUser = await authenticateWithDpgEmailPassword(cleanEmail, password, cleanName, true);
    const matchedAnhUid = await resolveAnhUidByEmail(cleanEmail);
    anhUser = {
      uid: matchedAnhUid || `dpg_${dpgUser.uid}`,
      email: cleanEmail,
      displayName: cleanName,
      isLocalFallback: !matchedAnhUid
    };
  } else {
    // Use Default ANH Dashboard / Google SSO
    const cred = await signInWithPopup(anhAuth, anhGoogleProvider);
    const authedEmail = (cred.user.email || "").toLowerCase();
    if (authedEmail !== cleanEmail) {
      await signOut(anhAuth);
      throw new Error(`Email mismatch! ANH Dashboard account (${authedEmail}) must match entered Email (${cleanEmail}).`);
    }
    anhUser = cred.user;
  }

  let ssoResult = { verified: true, method: "firebase_auth" };
  try {
    const popupRes = await launchAnhSsoVerification({ email: cleanEmail });
    if (popupRes.verified) ssoResult = popupRes;
  } catch (ssoErr) {
    console.warn("ANH SSO popup notice:", ssoErr.message);
  }

  let existingAnhData = {};
  if (anhUser.uid && !anhUser.isLocalFallback) {
    try {
      const snap = await getDoc(doc(anhDb, "users", anhUser.uid));
      if (snap.exists()) existingAnhData = snap.data();
    } catch (_) {}
  }

  const existingSgId =
    existingAnhData?.linked_accounts?.sitemap_generator?.sg_unique_id ||
    existingAnhData?.sitemap_generator_profile?.uniqueId;
  const sgUniqueId = existingSgId || generateSgUniqueId(anhUser.uid);

  // Check if DPGNotes is already linked in ANH Dashboard
  const anhLinkedDpg = existingAnhData?.linked_accounts?.dpgnotes;
  let dpgAutoConnected = !!dpgUser;
  let dpgUid = dpgUser ? dpgUser.uid : (anhLinkedDpg?.dpg_uid || null);
  let dpgEmail = dpgUser ? cleanEmail : (anhLinkedDpg?.email || null);

  if (!dpgUid) {
    try {
      const dpgQ = query(collection(dpgDb, "users"), where("email", "==", cleanEmail));
      const dpgSnap = await getDocs(dpgQ);
      if (!dpgSnap.empty) {
        dpgAutoConnected = true;
        dpgUid = dpgSnap.docs[0].id;
        dpgEmail = dpgSnap.docs[0].data().email || cleanEmail;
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
    dpgnotesConnected: dpgAutoConnected,
    dpgUid: dpgUid || "",
    dpgEmail: dpgEmail || cleanEmail,
    githubPagesUrl: "https://akshat-881236.github.io/SitemapGeneratorXml/",
    createdAt: existingAnhData?.sitemap_generator_profile?.createdAt || nowIso,
    updatedAt: nowIso
  };

  const currentLocalDb = window.SITEMAP_APP ? window.SITEMAP_APP.getDB() : loadLocalJson("sg_db_v1", {});

  if (!anhUser.isLocalFallback) {
    const existingProviders = Array.isArray(existingAnhData.auth_providers) ? existingAnhData.auth_providers : ["google"];
    const nextProviders = Array.from(new Set([...existingProviders, "sitemap_generator"]));

    await setDoc(
      doc(anhDb, "users", anhUser.uid),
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
    ).catch((err) => console.warn("ANH profile write warning:", err.message));
  }

  // Also record link on DPGNotes user doc if DPGNotes UID exists
  if (dpgUid && dpgAuth.currentUser?.uid === dpgUid) {
    await setDoc(
      doc(dpgDb, "users", dpgUid),
      {
        linkedSitemapGenerator: {
          linked: true,
          sgUniqueId,
          email: cleanEmail,
          anhUid: anhUser.uid,
          linkedAt: nowIso
        }
      },
      { merge: true }
    ).catch(() => {});
  }

  cloudState.anhUser = anhUser;
  cloudState.anhProfile = existingAnhData;
  cloudState.sgProfile = sgProfile;
  cloudState.anh2faVerified = true;
  cloudState.dpgConnected = dpgAutoConnected;
  cloudState.dpgUid = dpgUid;
  cloudState.dpgEmail = dpgEmail || cleanEmail;
  cloudState.syncStatus = anhUser.isLocalFallback ? "local" : "synced";

  saveLocalJson(LOCAL_PROFILE_KEY, sgProfile);
  await idbSet("sg_cloud_profile_v1", sgProfile);

  if (dpgAutoConnected && dpgUid) {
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
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !password) throw new Error("Email and Password are required.");

  // Authenticate via DPGNotes Firebase Auth (since ANH Firebase Auth disables Email/Password)
  const dpgUser = await authenticateWithDpgEmailPassword(cleanEmail, password, "", false);
  const matchedAnhUid = await resolveAnhUidByEmail(cleanEmail);

  const syntheticUser = {
    uid: matchedAnhUid || `dpg_${dpgUser.uid}`,
    email: cleanEmail,
    displayName: dpgUser.displayName || cleanEmail.split("@")[0],
    isLocalFallback: !matchedAnhUid
  };

  await hydrateFromAnhUser(syntheticUser, dpgUser.uid);
  return cloudState.sgProfile;
}

async function hydrateFromAnhUser(user, knownDpgUid = null) {
  if (!user) return;
  const cleanEmail = (user.email || "").toLowerCase();
  const prevEmail = (cloudState.sgProfile?.email || "").toLowerCase();
  if (prevEmail && cleanEmail && prevEmail !== cleanEmail) {
    ["dpg_realtime_pdfs", "dpg_realtime_quizzes", "dpg_realtime_assignments", "dpg_realtime_practicals"].forEach((fid) => {
      if (window.SITEMAP_APP?.removeExternalFolder) window.SITEMAP_APP.removeExternalFolder(fid);
    });
    localStorage.removeItem("sg_active_plan_v1");
    localStorage.removeItem("sg_usage_v1");
    localStorage.removeItem("sg_crawl_versions_v1");
    localStorage.removeItem("sg_blocklist_v1");
  }
  cloudState.anhUser = user;

  let data = {};
  if (!user.isLocalFallback) {
    try {
      const snap = await getDoc(doc(anhDb, "users", user.uid));
      if (snap.exists()) data = snap.data();
    } catch (err) {
      console.warn("hydrateFromAnhUser read warning:", err.message);
    }
  }

  cloudState.anhProfile = data;
  const sgProf = data.sitemap_generator_profile || null;
  if (sgProf) {
    cloudState.sgProfile = sgProf;
    saveLocalJson(LOCAL_PROFILE_KEY, sgProf);
    await idbSet("sg_cloud_profile_v1", sgProf);
  } else {
    const autoProfile = {
      uniqueId: generateSgUniqueId(user.uid),
      username: data.name || data.full_name || user.displayName || cleanEmail.split("@")[0],
      email: cleanEmail,
      contactNumber: data.contact_number || data.whatsapp || "",
      whatsappNumber: data.whatsapp || "",
      anhUid: user.uid,
      anh2faEnabled: true,
      anh2faVerified: true,
      dpgnotes2faEnabled: !!(data.linked_accounts?.dpgnotes || knownDpgUid),
      dpgnotesConnected: !!(data.linked_accounts?.dpgnotes || knownDpgUid),
      dpgUid: knownDpgUid || data.linked_accounts?.dpgnotes?.dpg_uid || "",
      updatedAt: new Date().toISOString()
    };
    cloudState.sgProfile = autoProfile;
    saveLocalJson(LOCAL_PROFILE_KEY, autoProfile);
  }

  if (data.sitemap_generator_db && Array.isArray(data.sitemap_generator_db.folders)) {
    const localDb = window.SITEMAP_APP ? window.SITEMAP_APP.getDB() : null;
    if (!localDb || !localDb.folders || localDb.folders.length === 0) {
      if (window.SITEMAP_APP && typeof window.SITEMAP_APP.importFromJSON === "function") {
        window.SITEMAP_APP.importFromJSON(data.sitemap_generator_db);
      }
    }
  }

  // Auto-connect DPGNotes if linked in ANH Dashboard or signed in via DPGNotes
  const linkedDpg = data.linked_accounts?.dpgnotes;
  let resolvedDpgUid = knownDpgUid || linkedDpg?.dpg_uid || null;
  let resolvedDpgEmail = linkedDpg?.email || cleanEmail;

  if (!resolvedDpgUid && cleanEmail) {
    try {
      const q = query(collection(dpgDb, "users"), where("email", "==", cleanEmail));
      const dpgSnap = await getDocs(q);
      if (!dpgSnap.empty) {
        resolvedDpgUid = dpgSnap.docs[0].id;
        resolvedDpgEmail = dpgSnap.docs[0].data().email || cleanEmail;
      }
    } catch (_) {}
  }

  if (resolvedDpgUid && norm(resolvedDpgEmail) === cleanEmail) {
    cloudState.dpgConnected = true;
    cloudState.dpgUid = resolvedDpgUid;
    cloudState.dpgEmail = resolvedDpgEmail;
    startDpgRealtimeSitemapSync({ dpgUid: resolvedDpgUid, email: resolvedDpgEmail });
  }

  cloudState.anh2faVerified = true;
  cloudState.syncStatus = user.isLocalFallback ? "local" : "synced";
  notifyUI();
}

async function unlinkConnection(target = "all") {
  // target: 'dpgnotes' | 'anh' | 'all'
  const anhUid = cloudState.anhUser?.uid;
  const dpgUid = cloudState.dpgUid;

  if (target === "dpgnotes" || target === "all") {
    stopDpgRealtimeSitemapSync();
    // Clear DPGNotes live folders
    ["dpg_realtime_pdfs", "dpg_realtime_quizzes", "dpg_realtime_assignments", "dpg_realtime_practicals"].forEach((fid) => {
      if (window.SITEMAP_APP?.removeExternalFolder) window.SITEMAP_APP.removeExternalFolder(fid);
    });
    cloudState.dpgConnected = false;
    cloudState.dpgUid = null;
    cloudState.dpg2faVerified = false;
    if (anhUid && !cloudState.anhUser?.isLocalFallback) {
      await updateDoc(doc(anhDb, "users", anhUid), {
        "linked_accounts.sitemap_generator.dpgnotes_connected": false,
        "linked_accounts.sitemap_generator.dpgnotes_2fa_enabled": false,
        "linked_accounts.sitemap_generator.dpg_uid": "",
        "sitemap_generator_profile.dpgnotesConnected": false,
        "sitemap_generator_profile.dpgUid": ""
      }).catch(() => {});
    }
    if (dpgUid && dpgAuth.currentUser?.uid === dpgUid) {
      await updateDoc(doc(dpgDb, "users", dpgUid), {
        linkedSitemapGenerator: deleteField()
      }).catch(() => {});
    }
    if (target === "dpgnotes") {
      if (cloudState.sgProfile) {
        cloudState.sgProfile.dpgnotesConnected = false;
        cloudState.sgProfile.dpgUid = "";
        saveLocalJson(LOCAL_PROFILE_KEY, cloudState.sgProfile);
      }
      notifyUI();
      toast("DPGNotes unlinked from Sitemap Generator.", "success");
      return;
    }
  }

  if (target === "anh" || target === "all") {
    if (anhUid && !cloudState.anhUser?.isLocalFallback) {
      await updateDoc(doc(anhDb, "users", anhUid), {
        "linked_accounts.sitemap_generator": deleteField(),
        sitemap_generator_profile: deleteField()
      }).catch(() => {});
    }
    await signOutAll();
    toast("ANH Dashboard connection unlinked.", "success");
  }
}

async function signOutAll() {
  stopDpgRealtimeSitemapSync();
  ["dpg_realtime_pdfs", "dpg_realtime_quizzes", "dpg_realtime_assignments", "dpg_realtime_practicals"].forEach((fid) => {
    if (window.SITEMAP_APP?.removeExternalFolder) window.SITEMAP_APP.removeExternalFolder(fid);
  });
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
   7. DPGNotes 2FA Connect + Real-Time User-Only Contributed Sitemap Sync
   ========================================================= */
async function connectDpgNotesAccount(email, password) {
  const cleanEmail = norm(email || cloudState.sgProfile?.email || cloudState.anhUser?.email);
  const sgEmail = norm(cloudState.sgProfile?.email || cloudState.anhUser?.email || cleanEmail);
  if (!cleanEmail) throw new Error("Email required to connect DPGNotes.");
  if (sgEmail && cleanEmail !== sgEmail) {
    throw new Error(`Email mismatch! DPGNotes Email (${cleanEmail}) must match your ANH / Sitemap Generator Email (${sgEmail}).`);
  }

  let dpgUid = null;
  if (password) {
    const cred = await signInWithEmailAndPassword(dpgAuth, cleanEmail, password);
    dpgUid = cred.user.uid;
  } else {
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

  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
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
  toast("DPGNotes connected! Syncing only your contributed resources.", "success");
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

async function startDpgRealtimeSitemapSync({ dpgUid, email } = {}) {
  stopDpgRealtimeSitemapSync();
  ["dpg_realtime_pdfs", "dpg_realtime_quizzes", "dpg_realtime_assignments", "dpg_realtime_practicals"].forEach((fid) => {
    if (window.SITEMAP_APP?.removeExternalFolder) window.SITEMAP_APP.removeExternalFolder(fid);
  });

  let targetUid = String(dpgUid || dpgAuth.currentUser?.uid || "").trim();
  const targetEmail = norm(email || cloudState.sgProfile?.email || cloudState.anhUser?.email);
  if (!targetUid && targetEmail) {
    try {
      const uq = query(collection(dpgDb, "users"), where("email", "==", targetEmail));
      const usnap = await getDocs(uq);
      if (!usnap.empty) targetUid = usnap.docs[0].id;
    } catch (_) {}
  }
  if (!targetUid) {
    cloudState.realtimeStats.active = false;
    notifyUI();
    return;
  }

  cloudState.dpgUid = targetUid;
  cloudState.realtimeStats.active = true;

  const bl = getBlocklist();
  const isFBlocked = (fid) => bl.folders.some((f) => f.id === fid);
  const isUBlocked = (loc, title) => bl.urls.some((u) => norm(u.loc) === norm(loc) || (title && u.title && norm(u.title) === norm(title)));

  if (!isFBlocked("dpg_realtime_pdfs")) upsertDynamicFolder("dpg_realtime_pdfs", "DPGNotes — PDF Resources (Live)", []);
  if (!isFBlocked("dpg_realtime_quizzes")) upsertDynamicFolder("dpg_realtime_quizzes", "DPGNotes — Quizzes (Live)", []);
  if (!isFBlocked("dpg_realtime_assignments")) upsertDynamicFolder("dpg_realtime_assignments", "DPGNotes — Assignment Solutions (Live)", []);
  if (!isFBlocked("dpg_realtime_practicals")) upsertDynamicFolder("dpg_realtime_practicals", "DPGNotes — Practical Solutions (Live)", []);

  // 1) PDF Resources: Firestore-level query strictly by userId == targetUid (and legacy uploaderUid == targetUid)
  const pdfMapByUserId = new Map();
  const pdfMapByUploaderUid = new Map();
  const flushPdfs = () => {
    if (isFBlocked("dpg_realtime_pdfs")) return;
    const merged = new Map([...pdfMapByUserId, ...pdfMapByUploaderUid]);
    const pdfUrls = Array.from(merged.values());
    cloudState.realtimeStats.pdfs = pdfUrls.length;
    cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
    upsertDynamicFolder("dpg_realtime_pdfs", "DPGNotes — PDF Resources (Live)", pdfUrls);
    notifyUI();
  };
  const mapPdfDoc = (d) => {
    const data = d.data();
    const docId = data.documentId || d.id;
    if (!docId) return null;
    const loc = `${DPGNOTES_WEB_ORIGIN}/dpgnotes-pdf-viewer.html?resourceId=${encodeURIComponent(docId)}`;
    const title = data.title || "Academic PDF Resource";
    if (isUBlocked(loc, title)) return null;
    return {
      id: "dpg_pdf_" + docId,
      loc,
      title,
      description: data.description || `Study notes for ${data.discipline || data.subject || "students"}`,
      tags: Array.isArray(data.tags) ? data.tags : [data.discipline || "PDF", data.category || "Notes"].filter(Boolean),
      network: "external",
      logo: "https://dpgnotes.web.app/ANH.png",
      lastmod: new Date().toISOString(),
      changefreq: "weekly",
      priority: "0.8"
    };
  };

  const unsubDocs1 = onSnapshot(
    query(collection(dpgDb, "documents"), where("userId", "==", targetUid)),
    (snap) => {
      pdfMapByUserId.clear();
      snap.forEach((d) => { const item = mapPdfDoc(d); if (item) pdfMapByUserId.set(item.id, item); });
      flushPdfs();
    },
    (err) => console.warn("DPG PDFs (userId) snapshot error:", err)
  );
  const unsubDocs2 = onSnapshot(
    query(collection(dpgDb, "documents"), where("uploaderUid", "==", targetUid)),
    (snap) => {
      pdfMapByUploaderUid.clear();
      snap.forEach((d) => { const item = mapPdfDoc(d); if (item) pdfMapByUploaderUid.set(item.id, item); });
      flushPdfs();
    },
    (err) => console.warn("DPG PDFs (uploaderUid) snapshot error:", err)
  );

  // 2) Quizzes: Firestore-level query strictly by ownerUid == targetUid
  const unsubQuizzes = onSnapshot(
    query(collection(dpgDb, "quizDirectory"), where("ownerUid", "==", targetUid)),
    (snap) => {
      if (isFBlocked("dpg_realtime_quizzes")) return;
      const quizUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const qzId = data.quizId || d.id;
        if (!qzId) return;
        const loc = `${DPGNOTES_WEB_ORIGIN}/Quizes/index.html?quizId=${encodeURIComponent(qzId)}`;
        const title = data.title || "Online Academic Quiz";
        if (isUBlocked(loc, title)) return;
        quizUrls.push({
          id: "dpg_quiz_" + qzId,
          loc,
          title,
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

  // 3) Assignment Solutions: Firestore-level subcollection strictly under assignment_solutions/{targetUid}/solutions
  const unsubAssign = onSnapshot(
    collection(dpgDb, "assignment_solutions", targetUid, "solutions"),
    (snap) => {
      if (isFBlocked("dpg_realtime_assignments")) return;
      const assignUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const solId = data.id || d.id;
        if (!solId) return;
        const loc = `${DPGNOTES_WEB_ORIGIN}/AssignmentSolution/index.html?id=${encodeURIComponent(solId)}`;
        const title = data.subjectName ? `${data.subjectName} (${data.course || data.subjectCode || "Solution"})` : (data.subjectCode || "Assignment Solution");
        if (isUBlocked(loc, title)) return;
        assignUrls.push({
          id: "dpg_assign_" + solId,
          loc,
          title,
          description: `Verified assignment solutions for ${data.subjectName || solId}`,
          tags: Array.isArray(data.tags) ? data.tags : ["Assignment", data.subjectCode || "Solution"].filter(Boolean),
          network: "external",
          logo: "https://dpgnotes.web.app/ANH.png",
          lastmod: new Date().toISOString(),
          changefreq: "weekly",
          priority: "0.8"
        });
      });
      cloudState.realtimeStats.assignments = assignUrls.length;
      cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
      upsertDynamicFolder("dpg_realtime_assignments", "DPGNotes — Assignment Solutions (Live)", assignUrls);
      notifyUI();
    },
    (err) => console.warn("DPG Assignment Solutions snapshot error:", err)
  );

  // 4) Practical Solutions: Firestore-level subcollection strictly under practical_solutions/{targetUid}/solutions
  const unsubPrac = onSnapshot(
    collection(dpgDb, "practical_solutions", targetUid, "solutions"),
    (snap) => {
      if (isFBlocked("dpg_realtime_practicals")) return;
      const pracUrls = [];
      snap.forEach((d) => {
        const data = d.data();
        const solId = data.id || d.id;
        if (!solId) return;
        const loc = `${DPGNOTES_WEB_ORIGIN}/PracticalSolution/index.html?id=${encodeURIComponent(solId)}`;
        const title = data.subjectName ? `${data.subjectName} (${data.course || data.subjectCode || "Solution"})` : (data.subjectCode || "Practical Solution");
        if (isUBlocked(loc, title)) return;
        pracUrls.push({
          id: "dpg_prac_" + solId,
          loc,
          title,
          description: `Verified practical lab experiments & code for ${data.subjectName || solId}`,
          tags: Array.isArray(data.tags) ? data.tags : ["Practical", data.subjectCode || "Solution"].filter(Boolean),
          network: "external",
          logo: "https://dpgnotes.web.app/ANH.png",
          lastmod: new Date().toISOString(),
          changefreq: "weekly",
          priority: "0.8"
        });
      });
      cloudState.realtimeStats.practicals = pracUrls.length;
      cloudState.realtimeStats.lastSyncAt = new Date().toISOString();
      upsertDynamicFolder("dpg_realtime_practicals", "DPGNotes — Practical Solutions (Live)", pracUrls);
      notifyUI();
    },
    (err) => console.warn("DPG Practical Solutions snapshot error:", err)
  );

  cloudState.realtimeUnsubs.push(unsubDocs0, unsubDocs1, unsubDocs2, unsubQuizzes, unsubAssign, unsubPrac);
  notifyUI();
}

/* =========================================================
   8. Gemini AI Intelligence (via DPGNotes Render Backend GEMINI_API_KEY)
   ========================================================= */
async function callDpgGeminiAI(promptText, contextObj = {}) {
  const endpoints = [
    { url: `${DPGNOTES_API_BASE}/api/ai/chat`, body: { prompt: promptText, question: promptText, context: contextObj } },
    { url: `${DPGNOTES_API_BASE}/api/py/ai-chat`, body: { prompt: promptText, systemContext: JSON.stringify(contextObj) } }
  ];
  let lastErr = null;
  for (const ep of endpoints) {
    try {
      const res = await fetch(ep.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ep.body)
      });
      if (!res.ok) {
        lastErr = new Error(`AI backend returned HTTP ${res.status}`);
        continue;
      }
      const data = await res.json().catch(() => ({}));
      const answer = data.answer || data.response || data.reply || data.text || data.result;
      if (answer) return String(answer);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Could not reach DPGNotes Gemini AI backend on Render.");
}

async function generateSitemapWithAI(sitePrompt) {
  await checkAndConsumeQuota("aiSitemap");
  const prompt = `You are an expert SEO & XML Sitemap Architect. Based on this website description: "${sitePrompt}", generate a JSON array of 6 to 12 recommended sitemap URLs.
Return ONLY valid JSON (no markdown fences) in this exact format:
[{"loc":"https://example.com/","title":"Home","changefreq":"daily","priority":"1.0","description":"Main landing page","tags":["home"]}]`;

  const raw = await callDpgGeminiAI(prompt, { task: "generate_sitemap", sitePrompt });
  const jsonMatch = raw.match(/\[[\s\S]*\]/);
  if (!jsonMatch) throw new Error("AI did not return a valid URL array.");
  const parsed = JSON.parse(jsonMatch[0]);
  if (!Array.isArray(parsed) || !parsed.length) throw new Error("AI returned an empty sitemap.");
  await logActivity("ai_sitemap_generated", "AI Usage", { count: parsed.length });
  return parsed;
}

async function analyzeSitemapWithAI(dbSnapshot) {
  await checkAndConsumeQuota("aiAnalyze");
  const summary = {
    meta: dbSnapshot.meta,
    folderCount: (dbSnapshot.folders || []).length,
    folders: (dbSnapshot.folders || []).map((f) => ({
      name: f.name,
      urlCount: (f.urls || []).length,
      sampleUrls: (f.urls || []).slice(0, 10).map((u) => ({ loc: u.loc, priority: u.priority, changefreq: u.changefreq, lastmod: u.lastmod }))
    }))
  };
  const prompt = `Analyze this XML Sitemap & SEO structure for crawlability, priority distribution, duplicate risks, metadata completeness, and actionable improvements. Keep the response structured with clear bullet points.\n\nData:\n${JSON.stringify(summary)}`;
  const res = await callDpgGeminiAI(prompt, { task: "analyze_sitemap" });
  await logActivity("ai_quality_audit", "AI Usage", { folderCount: summary.folderCount });
  return res;
}

/* =========================================================
   9. Plans, Rate Limits, DPGCoins Upgrade & 3-Hour Pro Crawl
   ========================================================= */
const AIUA_BASE_URL = "https://ai-advance-url-analyzer.vercel.app";

const SG_PLANS = {
  free: {
    id: "free",
    name: "Freemium",
    priceInr: 0,
    coinCost: 0,
    aiDailyLimit: 1,
    urlOverviewDailyLimit: 1,
    proAutoCrawl: false,
    description: "Simple features with 1 use per day for every AI feature."
  },
  go: {
    id: "go",
    name: "Go Plan",
    priceInr: 99,
    coinCost: 79200,
    aiDailyLimit: 10,
    urlOverviewDailyLimit: 5,
    proAutoCrawl: false,
    description: "AI URL Analyzer integration with 5 URL Overviews per day."
  },
  pro: {
    id: "pro",
    name: "Pro Plan",
    priceInr: 199,
    coinCost: 159200,
    aiDailyLimit: 30,
    urlOverviewDailyLimit: 12,
    proAutoCrawl: true,
    description: "12 URL Overviews/day + 24x7 Auto-Crawl every 3 hours with content version diff & AI reports."
  }
};

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function getLocalUsage() {
  const u = loadLocalJson("sg_usage_v1", { date: todayKey(), aiSitemap: 0, aiAnalyze: 0, urlMonitor: 0 });
  if (u.date !== todayKey()) return { date: todayKey(), aiSitemap: 0, aiAnalyze: 0, urlMonitor: 0 };
  return u;
}

async function getActivePlanId() {
  const rank = { free: 0, go: 1, pro: 2 };
  let best = "free";
  const pick = (pid) => {
    if (pid && SG_PLANS[pid] && (rank[pid] || 0) > (rank[best] || 0)) best = pid;
  };

  // 1. Check IndexedDB & localStorage first (resilient when Firestore quota is exceeded)
  const idbPlan = await idbGet("sg_active_plan_v1");
  if (idbPlan && idbPlan.planId && (!idbPlan.expiresAt || idbPlan.expiresAt > Date.now())) {
    pick(idbPlan.planId);
  }
  const lsPlan = loadLocalJson("sg_active_plan_v1", null);
  if (lsPlan && lsPlan.planId && (!lsPlan.expiresAt || lsPlan.expiresAt > Date.now())) {
    pick(lsPlan.planId);
  }

  // 2. Check ANH Firestore profile
  const anhPlan = cloudState.anhProfile?.sitemap_generator_plan;
  if (anhPlan && anhPlan.planId && (!anhPlan.expiresAt || anhPlan.expiresAt > Date.now())) {
    pick(anhPlan.planId);
  }

  // 3. Check DPGNotes Firestore (for Admin-approved manual plans)
  if (cloudState.dpgUid) {
    try {
      const snap = await getDoc(doc(dpgDb, "url_analyzer_users", cloudState.dpgUid));
      if (snap.exists()) {
        const ap = snap.data()?.activePlan;
        if (ap && ap.planId && (!ap.expiresAt || ap.expiresAt > Date.now())) {
          pick(ap.planId);
          saveLocalJson("sg_active_plan_v1", ap);
          await idbSet("sg_active_plan_v1", ap);
        }
      }
    } catch (_) {}
  }

  return best;
}

async function syncPendingPlanToCloud() {
  const idbPlan = await idbGet("sg_active_plan_v1");
  if (!idbPlan || !idbPlan.pendingCloudSync) return;
  let synced = true;
  if (cloudState.dpgUid) {
    try {
      await setDoc(doc(dpgDb, "url_analyzer_users", cloudState.dpgUid), {
        uid: cloudState.dpgUid,
        email: cloudState.sgProfile?.email || "",
        name: cloudState.sgProfile?.username || "",
        product: "sitemap_generator",
        sgUniqueId: cloudState.sgProfile?.uniqueId || "",
        activePlan: idbPlan,
        updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (_) { synced = false; }
  }
  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
    try {
      await setDoc(doc(anhDb, "users", cloudState.anhUser.uid), {
        sitemap_generator_plan: idbPlan,
        updated_at: new Date().toISOString()
      }, { merge: true });
    } catch (_) { synced = false; }
  }
  if (synced) {
    const clean = { ...idbPlan, pendingCloudSync: false };
    saveLocalJson("sg_active_plan_v1", clean);
    await idbSet("sg_active_plan_v1", clean);
  }
}

async function getPlanAndUsage() {
  await syncPendingPlanToCloud().catch(() => {});
  const planId = await getActivePlanId();
  const plan = SG_PLANS[planId] || SG_PLANS.free;
  const usage = getLocalUsage();
  let dpgCoins = null;
  if (cloudState.dpgUid) {
    try {
      const snap = await getDoc(doc(dpgDb, "users", cloudState.dpgUid));
      if (snap.exists()) {
        const d = snap.data();
        dpgCoins = Number(d.dpgCoins ?? d.coins ?? 0);
      }
    } catch (_) {}
  }
  return { plan, usage, dpgCoins };
}

async function checkAndConsumeQuota(kind) {
  const { plan, usage } = await getPlanAndUsage();
  if (kind === "aiSitemap" || kind === "aiAnalyze") {
    const used = Number(usage[kind] || 0);
    if (used >= plan.aiDailyLimit) {
      throw new Error(`Daily limit reached for ${plan.name} (${used}/${plan.aiDailyLimit}). Upgrade your plan for higher limits.`);
    }
    usage[kind] = used + 1;
  } else if (kind === "urlMonitor") {
    const used = Number(usage.urlMonitor || 0);
    if (used >= plan.urlOverviewDailyLimit) {
      throw new Error(`Daily URL Overview limit reached for ${plan.name} (${used}/${plan.urlOverviewDailyLimit}). Upgrade your plan.`);
    }
    usage.urlMonitor = used + 1;
  }
  saveLocalJson("sg_usage_v1", usage);
  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
    await setDoc(doc(anhDb, "users", cloudState.anhUser.uid), {
      sitemap_generator_usage: usage,
      updated_at: new Date().toISOString()
    }, { merge: true }).catch(() => {});
  }
  notifyUI();
}

async function purchasePlanWithDpgCoins(planId) {
  const plan = SG_PLANS[planId];
  if (!plan || plan.id === "free") throw new Error("Select Go or Pro plan to upgrade.");
  if (!cloudState.anhUser) throw new Error("Please sign in first.");
  if (!cloudState.dpgUid) throw new Error("Connect your DPGNotes account in Authenticator App to pay with DPGCoins.");

  const userRef = doc(dpgDb, "users", cloudState.dpgUid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) throw new Error("DPGNotes user profile not found.");
  const uData = snap.data();
  const currentCoins = Number(uData.dpgCoins ?? uData.coins ?? 0);
  if (currentCoins < plan.coinCost) {
    throw new Error(`Insufficient DPGCoins. Need ${plan.coinCost.toLocaleString()}, you have ${currentCoins.toLocaleString()}.`);
  }

  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  const logCutoffMs = now - 45 * 24 * 60 * 60 * 1000;
  const newBalance = currentCoins - plan.coinCost;
  const buyerEmail = cloudState.sgProfile?.email || uData.email || cloudState.anhUser?.email || "";
  const buyerName = cloudState.sgProfile?.username || uData.name || "Contributor";
  const adminTreasuryEmail = "its.akshatnetworkhub23@gmail.com";

  // 1) Deduct coins on DPGNotes user
  await updateDoc(userRef, {
    dpgCoins: newBalance,
    coins: newBalance,
    updatedAt: new Date().toISOString()
  });

  // 2) IMMEDIATELY persist plan to IndexedDB & localStorage (so Firestore quota limits never lose the upgrade)
  const activePlan = {
    planId: plan.id,
    planName: plan.name,
    product: "sitemap_generator",
    activatedAt: now,
    expiresAt,
    paymentMethod: "dpgcoins",
    coinCost: plan.coinCost,
    pendingCloudSync: true
  };
  saveLocalJson("sg_active_plan_v1", activePlan);
  await idbSet("sg_active_plan_v1", activePlan);
  if (cloudState.anhProfile) cloudState.anhProfile.sitemap_generator_plan = activePlan;

  // 3) Record Coin Deduction History in DPGNotes Manage DPGCoins ledger (users/{uid}/coins_transactions)
  //    & top-level coin_transactions, plus auto-prune entries older than 45 days.
  const txId = `sg_deduct_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const particulars = `SitemapGeneratorXml ${plan.name} Upgrade`;
  try {
    await setDoc(doc(dpgDb, "users", cloudState.dpgUid, "coins_transactions", txId), {
      id: txId,
      uid: cloudState.dpgUid,
      type: "debit",
      amount: plan.coinCost,
      previousBalance: currentCoins,
      currentBalance: newBalance,
      particulars,
      reason: `${particulars} (-${plan.coinCost.toLocaleString()} DPGCoins)`,
      source: "sitemap_generator_plan_upgrade",
      product: "sitemap_generator",
      planId: plan.id,
      sgUniqueId: cloudState.sgProfile?.uniqueId || "",
      treasuryEmail: adminTreasuryEmail,
      timestamp: serverTimestamp(),
      createdAtMs: now,
      expiresAtMs: now + 45 * 24 * 60 * 60 * 1000,
      createdAt: new Date().toISOString()
    });

    // Auto-delete expired SitemapGeneratorXml coin transaction logs older than 45 days
    const oldTxSnap = await getDocs(query(
      collection(dpgDb, "users", cloudState.dpgUid, "coins_transactions"),
      where("product", "==", "sitemap_generator"),
      limit(50)
    ));
    for (const oldDoc of oldTxSnap.docs) {
      const d = oldDoc.data() || {};
      const createdMs = Number(d.createdAtMs || 0);
      if (createdMs && createdMs < logCutoffMs) {
        await deleteDoc(oldDoc.ref).catch(() => {});
      }
    }
  } catch (_) {}

  try {
    await setDoc(doc(dpgDb, "coin_transactions", txId), {
      id: txId,
      uid: cloudState.dpgUid,
      userEmail: buyerEmail,
      userName: buyerName,
      type: "deduction",
      amount: -plan.coinCost,
      coinsDeducted: plan.coinCost,
      previousBalance: currentCoins,
      balanceAfter: newBalance,
      currentBalance: newBalance,
      particulars,
      reason: `${particulars} (-${plan.coinCost.toLocaleString()} DPGCoins)`,
      product: "sitemap_generator",
      planId: plan.id,
      sgUniqueId: cloudState.sgProfile?.uniqueId || "",
      treasuryEmail: adminTreasuryEmail,
      createdAtMs: now,
      expiresAtMs: now + 45 * 24 * 60 * 60 * 1000,
      createdAt: new Date().toISOString()
    });
  } catch (_) {}

  // 4) Credit all deducted DPGCoins to Admin Treasury (DPGNotes account: its.akshatnetworkhub23@gmail.com)
  try {
    const adminSnap = await getDocs(query(
      collection(dpgDb, "users"),
      where("email", "==", adminTreasuryEmail),
      limit(1)
    ));
    if (!adminSnap.empty) {
      const adminDoc = adminSnap.docs[0];
      const adminData = adminDoc.data() || {};
      const adminPrevBal = Number(adminData.dpgCoins ?? adminData.coins ?? 0);
      const adminNewBal = adminPrevBal + plan.coinCost;
      if (adminDoc.id !== cloudState.dpgUid) {
        await updateDoc(doc(dpgDb, "users", adminDoc.id), {
          dpgCoins: increment(plan.coinCost),
          coins: increment(plan.coinCost),
          coinsLastUpdated: serverTimestamp(),
          updatedAt: new Date().toISOString()
        });
      }
      const treasuryTxId = `sg_treasury_${now}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(dpgDb, "users", adminDoc.id, "coins_transactions", treasuryTxId), {
        id: treasuryTxId,
        uid: adminDoc.id,
        type: "credit",
        amount: plan.coinCost,
        previousBalance: adminPrevBal,
        currentBalance: adminNewBal,
        particulars: `Admin Treasury: SitemapGeneratorXml ${plan.name} (${buyerEmail || cloudState.dpgUid})`,
        reason: `SitemapGeneratorXml ${plan.name} Payment from ${buyerEmail || cloudState.dpgUid} (+${plan.coinCost.toLocaleString()} DPGCoins)`,
        source: "sitemap_generator_treasury_credit",
        product: "sitemap_generator",
        planId: plan.id,
        fromUid: cloudState.dpgUid,
        fromEmail: buyerEmail,
        sgUniqueId: cloudState.sgProfile?.uniqueId || "",
        treasuryEmail: adminTreasuryEmail,
        timestamp: serverTimestamp(),
        createdAtMs: now,
        expiresAtMs: now + 45 * 24 * 60 * 60 * 1000,
        createdAt: new Date().toISOString()
      });
    }
  } catch (_) {}

  await syncPendingPlanToCloud().catch(() => {});
  await logActivity("coin_deduction", "DPGCoins", {
    txId,
    type: "debit",
    amount: plan.coinCost,
    previousBalance: currentCoins,
    currentBalance: newBalance,
    planId: plan.id,
    planName: plan.name,
    treasuryEmail: adminTreasuryEmail,
    particulars
  }).catch(() => {});
  await logActivity("plan_upgraded_dpgcoins", "Plans", { planId: plan.id, coinCost: plan.coinCost, treasuryEmail: adminTreasuryEmail }).catch(() => {});
  notifyUI();
  return activePlan;
}

async function submitManualPlanRequest(planId, utrRef, notes = "") {
  const plan = SG_PLANS[planId];
  if (!plan || plan.id === "free") throw new Error("Invalid plan selected.");
  if (!cloudState.anhUser) throw new Error("Please sign in first.");
  if (!utrRef || String(utrRef).trim().length < 4) throw new Error("Please enter a valid UTR / Payment Reference ID.");

  const uid = cloudState.dpgUid || cloudState.anhUser.uid;
  const reqId = `sg_req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await setDoc(doc(dpgDb, "url_analyzer_plan_requests", reqId), {
    requestId: reqId,
    uid,
    anhUid: cloudState.anhUser.uid,
    sgUniqueId: cloudState.sgProfile?.uniqueId || "",
    userEmail: cloudState.sgProfile?.email || cloudState.anhUser.email || "",
    userName: cloudState.sgProfile?.username || cloudState.anhUser.displayName || "User",
    product: "sitemap_generator",
    planId: plan.id,
    planName: plan.name,
    amountInr: plan.priceInr,
    utr: String(utrRef).trim(),
    notes: String(notes || "").trim(),
    status: "pending",
    createdAtMs: Date.now(),
    createdAt: new Date().toISOString()
  });
  await logActivity("manual_plan_request", "Plans", { planId: plan.id, amountInr: plan.priceInr });
  return reqId;
}

async function runUrlMonitorOverview(targetUrl, force = false) {
  await checkAndConsumeQuota("urlMonitor");
  const { plan } = await getPlanAndUsage();
  const versions = loadLocalJson("sg_crawl_versions_v1", {});
  const prev = versions[targetUrl] || null;

  let resultData = null;
  if (plan.proAutoCrawl) {
    const res = await fetch(`${DPGNOTES_API_BASE}/api/py/sitemap-generator/crawl-and-diff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: targetUrl,
        planId: "pro",
        lastCrawledAtMs: prev?.crawledAtMs || 0,
        previousContent: prev?.contentSnippet || "",
        force
      })
    });
    const rawText = await res.text();
    try { resultData = JSON.parse(rawText); } catch (_) { throw new Error(`Pro crawl service returned HTTP ${res.status}: ${rawText.slice(0, 140)}`); }
    if (!res.ok || resultData?.success === false) {
      throw new Error(resultData?.error || resultData?.crawl?.error || `Pro crawl failed (HTTP ${res.status})`);
    }
    if (resultData.skipped) return resultData;
  } else {
    const res = await fetch(`${AIUA_BASE_URL}/api/sitemap-generator/process-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: targetUrl, scope: "basic", previousContent: prev?.contentSnippet || "" })
    });
    const rawText = await res.text();
    let crawl = null;
    try { crawl = JSON.parse(rawText); } catch (_) { throw new Error(`AI URL Analyzer returned HTTP ${res.status}: ${rawText.slice(0, 140)}`); }
    if (!res.ok || crawl?.success === false) {
      throw new Error(crawl?.error || `AI URL Analyzer failed (HTTP ${res.status})`);
    }
    resultData = { success: true, skipped: false, crawledAtMs: Date.now(), crawl, aiSummary: "" };
  }

  const record = {
    url: targetUrl,
    statusCode: resultData.crawl?.statusCode || 0,
    title: resultData.crawl?.title || "",
    seoScore: resultData.crawl?.seoScore || 0,
    contentHash: resultData.crawl?.contentHash || "",
    contentSnippet: resultData.crawl?.contentSnippet || "",
    diff: resultData.crawl?.diff || null,
    aiSummary: resultData.aiSummary || "",
    crawledAtMs: resultData.crawledAtMs || Date.now(),
    crawledAt: new Date().toISOString()
  };

  versions[targetUrl] = record;
  saveLocalJson("sg_crawl_versions_v1", versions);

  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
    await setDoc(doc(anhDb, "users", cloudState.anhUser.uid), {
      sitemap_generator_crawl_versions: versions,
      updated_at: new Date().toISOString()
    }, { merge: true }).catch(() => {});
  }

  await logActivity("url_crawl_monitor", "URL Monitoring", { url: targetUrl, statusCode: record.statusCode });
  notifyUI();
  return record;
}

function getCrawlVersions() {
  return loadLocalJson("sg_crawl_versions_v1", {});
}

/* =========================================================
   10. User-Wise Blocklist (Folders & URLs/Titles)
   ========================================================= */
function getBlocklist() {
  const bl = loadLocalJson("sg_blocklist_v1", { folders: [], urls: [] });
  return {
    folders: Array.isArray(bl.folders) ? bl.folders : [],
    urls: Array.isArray(bl.urls) ? bl.urls : []
  };
}

async function saveBlocklist(bl) {
  saveLocalJson("sg_blocklist_v1", bl);
  await idbSet("sg_blocklist_v1", bl);
  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
    await setDoc(doc(anhDb, "users", cloudState.anhUser.uid), {
      sitemap_generator_blocklist: bl,
      updated_at: new Date().toISOString()
    }, { merge: true }).catch(() => {});
  }
  notifyUI();
}

async function blockFolder(folderId, folderName) {
  const bl = getBlocklist();
  if (!bl.folders.some((f) => f.id === folderId)) {
    bl.folders.push({ id: folderId, name: folderName || folderId, blockedAt: new Date().toISOString() });
    await saveBlocklist(bl);
    await logActivity("folder_blocked", "Blocklist", { folderId, folderName });
  }
}

async function blockUrl(urlObj) {
  if (!urlObj || !urlObj.loc) return;
  const bl = getBlocklist();
  if (!bl.urls.some((u) => norm(u.loc) === norm(urlObj.loc))) {
    bl.urls.push({ loc: urlObj.loc, title: urlObj.title || urlObj.loc, blockedAt: new Date().toISOString() });
    await saveBlocklist(bl);
    await logActivity("url_blocked", "Blocklist", { loc: urlObj.loc });
  }
}

async function unblockFolder(folderId) {
  const bl = getBlocklist();
  bl.folders = bl.folders.filter((f) => f.id !== folderId);
  await saveBlocklist(bl);
  if (cloudState.dpgConnected) {
    startDpgRealtimeSitemapSync({ dpgUid: cloudState.dpgUid, email: cloudState.dpgEmail });
  }
}

async function unblockUrl(loc) {
  const bl = getBlocklist();
  bl.urls = bl.urls.filter((u) => norm(u.loc) !== norm(loc));
  await saveBlocklist(bl);
  if (cloudState.dpgConnected) {
    startDpgRealtimeSitemapSync({ dpgUid: cloudState.dpgUid, email: cloudState.dpgEmail });
  }
}

function isUrlInBlocklist(loc, title = "") {
  const bl = getBlocklist();
  return bl.urls.some((u) => norm(u.loc) === norm(loc) || (title && u.title && norm(u.title) === norm(title)));
}

async function logActivity(action, category = "System", meta = {}) {
  const entry = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action,
    category,
    meta,
    uid: cloudState.anhUser?.uid || "guest",
    email: cloudState.sgProfile?.email || cloudState.anhUser?.email || "guest",
    sgUniqueId: cloudState.sgProfile?.uniqueId || "",
    ts: Date.now(),
    iso: new Date().toISOString()
  };
  const cutoff = Date.now() - 45 * 24 * 60 * 60 * 1000;
  const localLogs = loadLocalJson("sg_activity_logs_v1", []).filter((l) => l.ts >= cutoff);
  localLogs.push(entry);
  saveLocalJson("sg_activity_logs_v1", localLogs.slice(-200));

  if (cloudState.anhUser && !cloudState.anhUser.isLocalFallback) {
    try {
      const userRef = doc(anhDb, "users", cloudState.anhUser.uid);
      const snap = await getDoc(userRef);
      const existing = (snap.exists() && Array.isArray(snap.data().sitemap_generator_logs))
        ? snap.data().sitemap_generator_logs.filter((l) => (l.ts || 0) >= cutoff)
        : [];
      existing.push(entry);
      await setDoc(userRef, { sitemap_generator_logs: existing.slice(-300) }, { merge: true });
    } catch (_) {}
  }
}

/* =========================================================
   11. Auth State Listener & Init
   ========================================================= */
onAuthStateChanged(anhAuth, async (user) => {
  if (user) {
    await hydrateFromAnhUser(user);
    if (cloudState.anhProfile?.sitemap_generator_blocklist) {
      saveLocalJson("sg_blocklist_v1", cloudState.anhProfile.sitemap_generator_blocklist);
      await idbSet("sg_blocklist_v1", cloudState.anhProfile.sitemap_generator_blocklist);
    }
    await syncPendingPlanToCloud().catch(() => {});
    await logActivity("user_sign_in", "Auth", { method: "anh" });
  } else if (!dpgAuth.currentUser) {
    cloudState.anhUser = null;
    cloudState.syncStatus = "local";
    notifyUI();
  }
});

onAuthStateChanged(dpgAuth, async (dpgUser) => {
  if (dpgUser && !anhAuth.currentUser) {
    const cleanEmail = (dpgUser.email || "").toLowerCase();
    const matchedAnhUid = cleanEmail ? await resolveAnhUidByEmail(cleanEmail) : null;
    await hydrateFromAnhUser({
      uid: matchedAnhUid || `dpg_${dpgUser.uid}`,
      email: cleanEmail,
      displayName: dpgUser.displayName || cleanEmail.split("@")[0],
      isLocalFallback: !matchedAnhUid
    }, dpgUser.uid);
    if (cloudState.anhProfile?.sitemap_generator_blocklist) {
      saveLocalJson("sg_blocklist_v1", cloudState.anhProfile.sitemap_generator_blocklist);
      await idbSet("sg_blocklist_v1", cloudState.anhProfile.sitemap_generator_blocklist);
    }
    await syncPendingPlanToCloud().catch(() => {});
  }
});

restoreFromIdbOrCloud();

(function restoreCloudProfileSession() {
  const prof = cloudState.sgProfile;
  if (prof && prof.email && prof.anhUid) {
    cloudState.anhUser = {
      uid: prof.anhUid,
      email: prof.email,
      displayName: prof.username || prof.email.split("@")[0],
      isLocalFallback: String(prof.anhUid).startsWith("dpg_")
    };
    cloudState.anh2faVerified = !!prof.anh2faVerified;
    if (prof.dpgnotesConnected && (prof.dpgUid || prof.email)) {
      cloudState.dpgConnected = true;
      cloudState.dpgUid = prof.dpgUid || null;
      cloudState.dpgEmail = prof.dpgEmail || prof.email;
      startDpgRealtimeSitemapSync({ dpgUid: prof.dpgUid, email: prof.email });
    }
    notifyUI();
  }
})();

window.SG_CLOUD = {
  SG_PLANS,
  getState: () => ({ ...cloudState }),
  persistDbEverywhere,
  idbGet,
  idbSet,
  createOrLinkAccount,
  signInWithAnhGoogle,
  signInWithAnhEmail,
  signOutAll,
  unlinkConnection,
  launchAnhSsoVerification,
  connectDpgNotesAccount,
  startDpgRealtimeSitemapSync,
  stopDpgRealtimeSitemapSync,
  generateSitemapWithAI,
  analyzeSitemapWithAI,
  getPlanAndUsage,
  purchasePlanWithDpgCoins,
  submitManualPlanRequest,
  runUrlMonitorOverview,
  getCrawlVersions,
  getBlocklist,
  blockFolder,
  blockUrl,
  unblockFolder,
  unblockUrl,
  isUrlInBlocklist,
  logActivity
};
