// Same-origin JSON client. The session cookie is HttpOnly; this module never sees it.

let unauthorized = () => {};

// Called with no arguments whenever the host answers 401 (device not paired or revoked).
export function onUnauthorized(handler) {
  unauthorized = handler;
}

// The one message for "the request never got an answer from Aterus": the network is down,
// the computer is asleep, or something in between (a tunnel) answered instead. The browser's
// own wording ("Failed to fetch", "Load failed") never reaches the page.
export const UNREACHABLE = "Couldn't reach Aterus on your computer.";
const unreachable = () => Object.assign(new Error(UNREACHABLE), {code: 'UNREACHABLE', status: 0});

export async function api(path, body, {signal, fallback = 'Request failed'} = {}) {
  const post = body !== undefined;
  let response;
  try {
    response = await fetch(path, {
      method: post ? 'POST' : 'GET',
      headers: post ? {'Content-Type': 'application/json'} : {},
      body: post ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw unreachable();
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw unreachable();
  }
  if (!response.ok) {
    // Awaited: a revoked device gives up its sealed channel before anything else happens, so
    // the key is off the device by the time the page says it has been signed out.
    if (response.status === 401) await unauthorized();
    // `code` is the host's stable error code; branch on it, not on the message text.
    throw Object.assign(new Error(data.error || fallback), {code: data.code || 'UNKNOWN', status: response.status});
  }
  return data;
}

