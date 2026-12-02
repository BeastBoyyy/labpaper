// Shared helpers for every page.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtCode = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;

async function api(method, path, body) {
  let res;
  try {
    res = await fetch('/api/' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('No connection to the server. Check the internet and try again.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}

// Wire a <form>: collects fields, disables the button while working, shows errors in its .error element.
function onSubmit(id, fn) {
  const form = document.getElementById(id);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button:not([type=button])');
    const err = form.querySelector('.error');
    if (err) err.textContent = '';
    btn.disabled = true;
    try {
      await fn(Object.fromEntries(new FormData(form)), form);
    } catch (x) {
      if (err) err.textContent = x.message; else alert(x.message);
    } finally {
      btn.disabled = false;
    }
  });
}
