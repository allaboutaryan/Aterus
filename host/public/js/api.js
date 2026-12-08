// Same-origin JSON client. The session cookie is HttpOnly; this module never sees it.

let unauthorized = () => {};

// Called with no arguments whenever the host answers 401 (device not paired or revoked).
export function onUnauthorized(handler) {
  unauthorized = handler;
}

export async function api(path, body, {signal, fallback = 'Request failed'} = {}) {
  const post = body !== undefined;
  const response = await fetch(path, {
    method: post ? 'POST' : 'GET',
    headers: post ? {'Content-Type': 'application/json'} : {},
    body: post ? JSON.stringify(body) : undefined,
    signal,
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) unauthorized();
    // `code` is the host's stable error code; branch on it, not on the message text.
    throw Object.assign(new Error(data.error || fallback), {code: data.code || 'UNKNOWN', status: response.status});
  }
  return data;
}

