import { db } from "./firebase.js";
import { collection, onSnapshot, orderBy, query, where }
  from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const byId = id => document.getElementById(id);
const day = byId("day");
const dialog = document.querySelector("dialog");
const malaysia = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "medium"
});
let unsubscribe, closeEvents, refresh;
const time = ms => malaysia.format(ms);

function row(table, values) {
  const tr = byId(table).insertRow();
  for (const value of values) tr.insertCell().textContent = value;
  return tr;
}

dialog.addEventListener("close", () => closeEvents?.());

function showEvents(session) {
  const { name, employeeId, loginAt } = session.data();
  byId("person").textContent = (name || employeeId) + " · " + employeeId;
  byId("message").textContent = "Loading activity…";
  byId("events").replaceChildren();
  dialog.showModal();
  closeEvents = onSnapshot(query(collection(session.ref, "events"), orderBy("at", "desc")), snapshot => {
    byId("message").textContent = "Signed in " + time(loginAt.toMillis()) + " · " + snapshot.size + " events";
    byId("events").replaceChildren();
    snapshot.forEach(event => {
      const { at, page, action } = event.data({ serverTimestamps: "estimate" });
      row("events", [time(at.toMillis()), page, action]);
    });
  }, () => byId("message").textContent = "Unable to load activity.");
}

function load() {
  unsubscribe?.();
  clearInterval(refresh);
  byId("sessions").replaceChildren();
  const start = Date.parse(day.value + "T00:00:00+08:00");
  if (!Number.isFinite(start)) {
    byId("summary").textContent = "Choose a login date.";
    return;
  }
  byId("summary").textContent = "Loading sessions…";
  const sessions = query(collection(db, "dashboardSessions"),
    where("loginAt", ">=", new Date(start)), where("loginAt", "<", new Date(start + 86400000)),
    orderBy("loginAt", "desc"));
  unsubscribe = onSnapshot(sessions, snapshot => {
    clearInterval(refresh);
    const people = new Set(snapshot.docs.map(doc => doc.data().employeeId));
    byId("summary").textContent = "Unique employees logged in · " + people.size + "     |     Sign-ins · " + snapshot.size;
    byId("sessions").replaceChildren();
    const updateStatus = [];
    snapshot.forEach(session => {
      const data = session.data({ serverTimestamps: "estimate" });
      const tr = row("sessions", [data.name || "—", data.employeeId, time(data.loginAt.toMillis()), "", ""]);
      const expiry = data.lastSeen.toMillis() + data.idleMinutes * 60000;
      updateStatus.push(() => {
        const expired = Date.now() >= expiry;
        tr.cells[3].textContent = data.logoutAt ? time(data.logoutAt.toMillis()) : expired ? time(expiry) : "—";
        tr.cells[4].textContent = data.logoutAt ? "Signed out" : expired ? "Idle timeout" : "Open";
      });
      const button = document.createElement("button");
      button.textContent = "View activity";
      button.onclick = () => showEvents(session);
      tr.insertCell().append(button);
    });
    const render = () => updateStatus.forEach(update => update());
    render();
    refresh = setInterval(render, 10000);
  }, () => byId("summary").textContent = "Unable to load sessions. Check your access and connection.");
}

function today() {
  day.value = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  load();
}
byId("today").onclick = today;
day.onchange = load;
today();
