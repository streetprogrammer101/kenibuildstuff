(function () {
  const API = '/client_api.php';
  const auth = document.getElementById('clientAuth');
  const loginForm = document.getElementById('clientLogin');
  const loginError = document.getElementById('clientLoginError');
  const authSwitch = document.getElementById('authSwitch');
  const registerNameField = document.getElementById('registerNameField');
  const authKicker = document.getElementById('authKicker');
  const authTitle = document.getElementById('authTitle');
  const authCopy = document.getElementById('authCopy');
  const authSubmit = document.getElementById('authSubmit');
  const clientPassword = document.getElementById('clientPassword');
  const clientPasswordToggle = document.getElementById('clientPasswordToggle');
  const requestModal = document.getElementById('requestModal');
  const requestForm = document.getElementById('requestForm');
  const requestError = document.getElementById('requestError');
  const greetingChoices = {
    morning: ['Good morning,', 'Bright morning,', 'Good to see you this morning,'],
    afternoon: ['Good afternoon,', 'Welcome back this afternoon,', 'Hope your afternoon is going well,'],
    evening: ['Good evening,', 'Good to see you this evening,', 'Hope your evening is going well,'],
    night: ['Good evening,', 'Welcome back tonight,', 'Working late tonight,'],
  };
  const setTimeGreeting = () => {
    const hour = new Date().getHours();
    const period = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 22 ? 'evening' : 'night';
    const choices = greetingChoices[period];
    setText('[data-client-greeting]', choices[Math.floor(Math.random() * choices.length)]);
  };
  const sessionKey = 'kbs_client_session';
  let registerMode = false;
  const token = () => localStorage.getItem(sessionKey) || '';
  const call = async (action, values = {}) => {
    const response = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ action, ...values }) });
    const data = await response.json().catch(() => ({ ok: false, error: 'Invalid server response.' }));
    if (!response.ok || data.ok === false) throw new Error(data.error || 'Request failed.');
    return data;
  };
  const setText = (selector, value) => { const element = document.querySelector(selector); if (element) element.textContent = value; };
  const app = document.getElementById('clientApp');
  const showApp = () => { auth?.classList.add('hidden'); app?.classList.remove('client-locked'); };
  const showLogin = (message = '') => { app?.classList.add('client-locked'); auth?.classList.remove('hidden'); if (loginError) loginError.textContent = message; };
  const renderDashboard = (data) => {
    const name = data.user?.name || 'your team';
    setText('[data-client-name]', `${name}.`);
    setText('.client-workspace strong', name);
    setText('.client-avatar', name.slice(0, 1).toUpperCase());
    const hasProject = !!data.project;
    const project = data.project || { name: 'No active project', description: 'Request a project to begin.', progress: 0 };
    const activityItems = Array.isArray(data.activity) ? data.activity : [];
    const files = Array.isArray(data.files) ? data.files : [];
    const billing = Array.isArray(data.billing) ? data.billing : [];
    const stats = document.querySelectorAll('.client-stat');
    if (stats[0]) { stats[0].querySelector('strong').textContent = hasProject ? '01' : '00'; stats[0].querySelector('span').textContent = hasProject ? project.status || 'Active' : 'No active project'; }
    if (stats[1]) { stats[1].querySelector('strong').textContent = `${project.progress || 0}%`; stats[1].querySelector('span').textContent = hasProject ? 'Current project progress' : 'Waiting for project'; }
    if (stats[2]) { stats[2].querySelector('strong').textContent = '00'; stats[2].querySelector('span').textContent = 'Nothing pending'; }
    if (stats[3]) { stats[3].querySelector('strong').textContent = String(files.length).padStart(2, '0'); stats[3].querySelector('span').textContent = files.length ? 'Available in workspace' : 'No files shared'; }
    document.querySelectorAll('.attention-item').forEach((item) => item.remove());
    setText('.attention-count', '0');
    const attentionPanel = document.querySelector('.attention-panel');
    if (attentionPanel && !attentionPanel.querySelector('.attention-empty')) { const empty = document.createElement('p'); empty.className = 'panel-copy attention-empty'; empty.textContent = 'No approvals or actions are waiting for you.'; attentionPanel.appendChild(empty); }
    if (!project) { setText('.client-project-panel h2', 'No active project'); setText('.client-project-panel .panel-copy', 'Request a project to begin.'); setText('.client-project-panel .project-progress-head b', '0%'); const progress = document.querySelector('.project-progress i'); if (progress) progress.style.width = '0%'; document.querySelector('.milestone-line')?.remove(); document.querySelector('.project-footer')?.remove(); return; }
    setText('.client-project-panel h2', project.name);
    setText('.client-project-panel .panel-copy', project.description);
    setText('.project-progress-head b', `${project.progress || 0}%`);
    const progress = document.querySelector('.project-progress i'); if (progress) progress.style.width = `${Math.max(0, Math.min(100, Number(project.progress || 0)))}%`;
    const activity = document.querySelector('.client-grid-lower .client-panel');
    if (activity) {
      activity.querySelectorAll('.activity-item').forEach((item) => item.remove());
      if (activityItems.length) activityItems.slice(0, 4).forEach((item) => { const row = document.createElement('div'); row.className = 'activity-item'; row.innerHTML = '<span class="activity-node blue-node"></span><div><strong></strong><small></small></div><span class="activity-tag"></span>'; row.querySelector('strong').textContent = item.text || 'Workspace update'; row.querySelector('small').textContent = item.at || ''; row.querySelector('.activity-tag').textContent = item.type || 'Update'; activity.appendChild(row); });
      else { const empty = document.createElement('p'); empty.className = 'panel-copy'; empty.textContent = 'No activity yet.'; activity.appendChild(empty); }
    }
    const filesPanel = document.querySelector('.client-grid-lower .client-panel:nth-child(2)');
    if (filesPanel) { filesPanel.querySelectorAll('.file-item').forEach((item) => item.remove()); if (files.length) files.slice(0, 5).forEach((item) => { const row = document.createElement('div'); row.className = 'file-item'; row.innerHTML = '<span class="file-type blue-file"></span><div><strong></strong><small></small></div><button type="button" aria-label="Download file">&#8595;</button>'; row.querySelector('.file-type').textContent = (item.mime || 'FILE').split('/').pop().slice(0, 4).toUpperCase(); row.querySelector('strong').textContent = item.name || 'Shared file'; row.querySelector('small').textContent = `${item.bytes || 0} bytes`; filesPanel.appendChild(row); }); else { const empty = document.createElement('p'); empty.className = 'panel-copy'; empty.textContent = 'No files shared yet.'; filesPanel.appendChild(empty); } }
    const billingList = document.getElementById('billingList');
    if (billingList) { billingList.replaceChildren(); if (billing.length) billing.slice(0, 20).forEach((item) => { const row = document.createElement('div'); row.className = 'billing-row'; const details = document.createElement('div'); const title = document.createElement('strong'); title.textContent = item.title || item.invoice_number || 'Invoice'; const meta = document.createElement('small'); meta.textContent = [item.invoice_number, item.due_date ? `Due ${item.due_date}` : ''].filter(Boolean).join(' · '); details.append(title, meta); const status = document.createElement('span'); status.className = 'billing-status'; status.textContent = item.status || 'Pending'; row.append(details, status); billingList.appendChild(row); }); else { const empty = document.createElement('p'); empty.className = 'panel-copy'; empty.textContent = 'No invoices or payment records yet.'; billingList.appendChild(empty); } }
  };
  const setAuthMode = (isRegister) => {
    registerMode = isRegister;
    if (registerNameField) registerNameField.hidden = !isRegister;
    if (registerNameField) registerNameField.querySelector('input').required = isRegister;
    if (authKicker) authKicker.textContent = isRegister ? 'CLIENT REGISTRATION' : 'SECURE CLIENT ACCESS';
    if (authTitle) authTitle.textContent = isRegister ? 'Create your workspace access.' : 'Open your workspace.';
    if (authCopy) authCopy.textContent = isRegister ? 'Create an account to receive access to your KeniBuildStuff project workspace.' : 'Sign in to view projects, files, approvals, and updates.';
    if (authSubmit) authSubmit.innerHTML = isRegister ? 'Create account <span>&#8599;</span>' : 'Sign in <span>&#8599;</span>';
    if (authSwitch) authSwitch.textContent = isRegister ? 'Already have an account? Sign in' : 'Create a client account';
  };
  const setActiveView = () => {
    const requested = (window.location.hash || '#overview').slice(1);
    const view = ['overview', 'projects', 'activity', 'files', 'billing'].includes(requested) ? requested : 'overview';
    document.querySelectorAll('.client-view').forEach((element) => { element.hidden = element.dataset.view !== view; });
    const lower = document.querySelector('.client-grid-lower');
    if (lower) lower.hidden = view !== 'activity' && view !== 'files';
    document.querySelectorAll('.client-nav a').forEach((link) => link.classList.toggle('active', link.getAttribute('href') === `#${view}`));
  };
  window.addEventListener('hashchange', setActiveView);
  setActiveView();
  setTimeGreeting();
  const loadDashboard = async () => { try { const data = await call('dashboard'); renderDashboard(data); showApp(); } catch (error) { localStorage.removeItem(sessionKey); showLogin(error.message); } };
  loginForm?.addEventListener('submit', async (event) => { event.preventDefault(); loginError.textContent = ''; const form = new FormData(loginForm); const button = loginForm.querySelector('button[type="submit"]'); button.disabled = true; try { await call(registerMode ? 'register' : 'login', { name: form.get('name'), email: form.get('email'), password: form.get('password') }); localStorage.setItem(sessionKey, 'active'); await loadDashboard(); } catch (error) { loginError.textContent = error.message; } finally { button.disabled = false; } });
  authSwitch?.addEventListener('click', () => { loginForm?.reset(); if (loginError) loginError.textContent = ''; setAuthMode(!registerMode); });
  clientPasswordToggle?.addEventListener('click', () => { const visible = clientPassword?.type === 'text'; if (clientPassword) clientPassword.type = visible ? 'password' : 'text'; clientPasswordToggle.textContent = visible ? 'Show' : 'Hide'; clientPasswordToggle.setAttribute('aria-label', visible ? 'Show password' : 'Hide password'); clientPasswordToggle.setAttribute('aria-pressed', String(!visible)); });
  document.querySelectorAll('.client-nav a').forEach((link) => link.addEventListener('click', () => { document.querySelectorAll('.client-nav a').forEach((item) => item.classList.remove('active')); link.classList.add('active'); }));
  document.getElementById('requestProject')?.addEventListener('click', () => { requestError.textContent = ''; requestModal.style.display = 'flex'; });
  document.getElementById('closeRequest')?.addEventListener('click', () => { requestModal.style.display = 'none'; });
  requestForm?.addEventListener('submit', async (event) => { event.preventDefault(); requestError.textContent = ''; const form = new FormData(requestForm); const button = requestForm.querySelector('button'); button.disabled = true; try { await call('request_project', { title: form.get('title'), brief: form.get('brief') }); requestModal.style.display = 'none'; requestForm.reset(); await loadDashboard(); } catch (error) { requestError.textContent = error.message; } finally { button.disabled = false; } });
  document.querySelector('.client-avatar')?.addEventListener('click', async () => { if (!token() || !confirm('Sign out of this workspace?')) return; await call('logout').catch(() => undefined); localStorage.removeItem(sessionKey); showLogin(); });
  setAuthMode(false);
  if (token()) loadDashboard(); else showLogin();
}());
