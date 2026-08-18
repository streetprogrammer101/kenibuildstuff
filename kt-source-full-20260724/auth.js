(() => {
  async function requestJson(url, options = {}, attempts = 2) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetch(url, {...options, signal:controller.signal, credentials:'include', cache:'no-store'});
        clearTimeout(timer);
        const text = await response.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = {error:`Server returned an invalid response (${response.status}).`}; }
        return {response, data};
      } catch (error) {
        clearTimeout(timer);
        lastError = error;
        if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 600));
      }
    }
    throw lastError || new Error('Request failed');
  }
  const form = document.querySelector('#authForm');
  const message = document.querySelector('#authMessage');
  const submit = document.querySelector('#authSubmit');
  if (!form) return;
  const password = form.querySelector('input[name="password"]');
  if (password) {
    const wrap = document.createElement('span');
    wrap.className = 'password-wrap';
    password.parentNode.insertBefore(wrap, password);
    wrap.appendChild(password);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-toggle';
    toggle.setAttribute('aria-label', 'Show password');
    toggle.textContent = '◉';
    toggle.addEventListener('click', () => {
      const visible = password.type === 'text';
      password.type = visible ? 'password' : 'text';
      toggle.textContent = visible ? '◉' : '◌';
      toggle.setAttribute('aria-label', visible ? 'Show password' : 'Hide password');
    });
    wrap.appendChild(toggle);
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    message.textContent = 'Connecting…';
    const action = document.body.dataset.authAction;
    try {
      const login = await requestJson(`/api/auth/v2/${action}`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email:form.email.value, password:form.password.value})});
      if (!login.response.ok) { message.textContent = login.data.error || `Could not complete that request (${login.response.status}).`; submit.disabled = false; return; }
      const session = await requestJson('/api/auth/v2/me');
      if (!session.response.ok) { message.textContent = session.data.error || `Session check failed (${session.response.status}).`; submit.disabled = false; return; }
      if (!session.data.authenticated) { message.textContent = 'Login succeeded, but the session was not retained. Please clear the old PWA session and try again.'; submit.disabled = false; return; }
      message.textContent = 'Success. Opening your Knowledge Tree…';
      window.location.replace('/?signed_in=1');
    } catch(error) { message.textContent = error.name === 'AbortError' ? 'The server took too long to respond. Please try again.' : 'Could not connect to Knowledge Tree. Please check your connection and try again.'; submit.disabled = false; }
  });
})();
