(() => {
  const steps = [
    ['Your Knowledge Brain','.brain-stage','This is your visual knowledge map. Click a concept, drag the brain to explore, and use the zoom and direction controls to move around it.'],
    ['Inspect every concept','#inspector','The inspector shows what you know, your understanding level, connected ideas, and the next best learning action.'],
    ['Add what you learn','#addNodeBtn','Use Add knowledge whenever you learn something. Explain it in your own words and KT will plant a new branch.'],
    ['Learn and review','.nav-list','Learn builds focused paths. Review uses active recall and spaced repetition so important ideas stay strong.'],
    ['Apply knowledge','#navProjects','Projects turn concepts into real capability. Connect milestones and notes to make learning practical.'],
    ['Use your AI learning tools','.tools-launch','Tools includes AI knowledge-gap analysis, daily plans, source processing, achievements, search, and exports.'],
    ['Share safely','.top-actions','Share creates a read-only link to your tree. You can choose an expiry date and revoke it later.'],
    ['Control your account','.account-button','Account settings manage sync, reminders, recovery, and permanent account deletion.']
  ];
  const overlay = document.createElement('div');
  overlay.className = 'tutorial-overlay';
  overlay.hidden = true;
  overlay.innerHTML = '<section class="tutorial-card"><div class="tutorial-progress"><span class="tutorial-step-count"></span><button class="tutorial-close" type="button">Skip tutorial</button></div><p class="eyebrow">KT QUICK TOUR</p><h2 class="tutorial-title"></h2><p class="tutorial-copy"></p><div class="tutorial-actions"><button class="tiny-btn tutorial-back" type="button">Back</button><button class="primary-btn tutorial-next" type="button">Next <span>→</span></button></div></section>';
  document.body.appendChild(overlay);
  let index = 0;
  let email = '';
  let prompted = false;
  const key = () => `kt-tutorial-${btoa(email).replace(/=/g,'')}`;
  const clearFocus = () => document.querySelectorAll('.tutorial-focus').forEach(item => item.classList.remove('tutorial-focus'));
  const render = () => {
    clearFocus();
    const [title,target,copy] = steps[index];
    const element = document.querySelector(target);
    element?.classList.add('tutorial-focus');
    overlay.querySelector('.tutorial-title').textContent = title;
    overlay.querySelector('.tutorial-copy').textContent = copy;
    overlay.querySelector('.tutorial-step-count').textContent = `${index + 1} of ${steps.length}`;
    overlay.querySelector('.tutorial-back').hidden = index === 0;
    overlay.querySelector('.tutorial-next').innerHTML = index === steps.length - 1 ? 'Finish <span>✓</span>' : 'Next <span>→</span>';
  };
  const close = completed => { clearFocus(); overlay.hidden = true; if(email && completed) localStorage.setItem(key(),'done'); };
  const start = () => { if(window.KT_AUTHENTICATED !== true) return; index = 0; overlay.hidden = false; render(); };
  overlay.querySelector('.tutorial-next').addEventListener('click', () => { if(index === steps.length - 1) return close(true); index += 1; render(); });
  overlay.querySelector('.tutorial-back').addEventListener('click', () => { if(index > 0){ index -= 1; render(); } });
  overlay.querySelector('.tutorial-close').addEventListener('click', () => close(false));
  const accountModal = document.querySelector('.account-modal');
  if(accountModal){ const replay = document.createElement('button'); replay.type='button'; replay.className='tiny-btn tutorial-replay'; replay.textContent='Take the quick tour again'; accountModal.appendChild(replay); replay.addEventListener('click', () => { accountModal.closest('.modal-backdrop').hidden=true; start(); }); }
  const check = async () => {
    if(window.KT_AUTHENTICATED !== true || prompted) return;
    try {
      const account = await (await fetch('/api/auth/v2/me',{credentials:'include',cache:'no-store'})).json();
      if(!account.authenticated) return;
      email = account.email;
      if(!localStorage.getItem(key())){ prompted=true; setTimeout(() => { if(window.KT_AUTHENTICATED === true) start(); },900); }
    } catch {}
  };
  setTimeout(check,700);
  setInterval(check,2500);
  window.KTStartTutorial = () => { if(window.KT_AUTHENTICATED !== true) return; localStorage.removeItem(key()); start(); };
})();
