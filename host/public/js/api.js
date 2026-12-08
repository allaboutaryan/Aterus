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
    throw new Error(data.error || fallback);
  }
  return data;
}

