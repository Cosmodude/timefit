// One backend: the app's own server, on 127.0.0.1.
//
// There was a browser fallback here, for the version published as a static
// page. That version is gone. Without a server there is no key, and without a
// key the model path — the one thing the lexicon cannot do — is unreachable.
// It also meant baking the samples into the JavaScript, manuscript and all.

async function json(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

const post = (path, body) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(json);

export const getStatus = () => fetch("/api/status").then(json);
export const getScenes = () => fetch("/api/scenes").then(json);
// The language rides along so the server can refuse a bad key in the
// language the writer is reading.
export const setKey = (key, lang) => post("/api/key", { key, lang });
export const check = (body) => post("/api/check", body);
