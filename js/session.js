import { auth, db } from "./firebase.js";
import { onIdTokenChanged, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { addDoc, collection, doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc, updateDoc }
  from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

let ref, page, ending = false;

export async function startSession(profile) {
  const { dashboardSession, idleMinutes } = (await auth.currentUser.getIdTokenResult()).claims;
  if (!dashboardSession) throw new Error("Dashboard sessions are unavailable. Contact your administrator.");
  await setDoc(doc(db, "dashboardSessions", dashboardSession), {
    uid: profile.uid, employeeId: profile.employeeId, name: profile.name ?? "",
    loginAt: serverTimestamp(), lastSeen: serverTimestamp(), logoutAt: null, idleMinutes
  });
}

export function logActivity(action) {
  if (!ref || ending) return;
  addDoc(collection(ref, "events"), { at: serverTimestamp(), page, action: action.slice(0, 300) })
    .catch(error => console.warn("Activity could not be recorded", error));
}

export async function endSession(manual = false) {
  if (ending) return;
  ending = true;
  document.documentElement.removeAttribute("data-access-ready");
  // A different login in another tab can replace the shared Firebase account.
  const user = auth.currentUser;
  if (ref && user) {
    const token = await user.getIdTokenResult().catch(() => null);
    if (token && token.claims.dashboardSession !== ref.id) {
      location.reload();
      return;
    }
  }
  if (manual && ref) {
    await Promise.race([
      updateDoc(ref, { logoutAt: serverTimestamp() }).catch(error => console.warn("Logout record failed", error)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
  }
  try {
    await signOut(auth);
  } finally {
    const login = new URL("../login.html", import.meta.url);
    login.searchParams.set("return", location.pathname + location.search);
    if (!manual) login.searchParams.set("expired", "1");
    location.replace(login);
  }
}

export function sessionEnding() { return ending; }

export async function watchSession(profile, currentPage) {
  const { dashboardSession } = (await auth.currentUser.getIdTokenResult()).claims;
  if (!dashboardSession) return endSession();
  ref = doc(db, "dashboardSessions", dashboardSession);
  page = currentPage;
  let deadline, timer, pending, lastInput, lastWrite = 0;

  function check() {
    if (ending) return false;
    if (Date.now() >= deadline) {
      void endSession();
      return false;
    }
    return true;
  }

  function sync(snapshot) {
    if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
    const data = snapshot.data();
    if (!data || data.logoutAt || data.uid !== profile.uid || data.employeeId !== profile.employeeId) {
      void endSession();
      return false;
    }
    deadline = data.lastSeen.toMillis() + data.idleMinutes * 60000;
    clearTimeout(timer);
    if (!check()) return false;
    timer = setTimeout(check, Math.max(0, deadline - Date.now()));
    return true;
  }

  if (!sync(await getDocFromServer(ref))) return false;
  onIdTokenChanged(auth, async user => {
    if (!user || ending) return;
    const token = await user.getIdTokenResult();
    if (token.claims.dashboardSession !== dashboardSession) location.reload();
  });
  onSnapshot(ref, { includeMetadataChanges: true }, sync, () => endSession());

  function pulse() {
    pending = null;
    if (!check() || Date.now() - lastInput > 16000) return;
    lastWrite = Date.now();
    updateDoc(ref, { lastSeen: serverTimestamp() }).catch(error => {
      if (error.code === "permission-denied") void endSession();
      else console.warn("Could not refresh session", error);
    });
  }
  function interact(event) {
    if (!event.isTrusted) return;
    if (!check()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    lastInput = Date.now();
    if (!pending) pending = setTimeout(pulse, Math.max(0, lastWrite + 15000 - lastInput));
  }
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "click", "input"]) {
    window.addEventListener(type, interact, true);
  }
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", check);
  document.addEventListener("visibilitychange", check);
  document.addEventListener("click", event => {
    const button = event.target.closest("button[id]");
    if (event.isTrusted && button) logActivity("Clicked " + button.id);
  }, true);
  document.addEventListener("change", event => {
    if (event.isTrusted && event.target.id) logActivity("Changed " + event.target.id);
  }, true);
  logActivity("Opened page");
  return true;
}
