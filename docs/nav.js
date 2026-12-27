// 底部分頁：總覽、控制、紀錄、設定（警示與連線區塊在每一頁都看得到）
(() => {
  const tabs = [...document.querySelectorAll('.tabbar [role="tab"]')];
  const views = [...document.querySelectorAll('.view')];
  const store = {
    get() { try { return localStorage.getItem('fv-tab'); } catch (_) { return null; } },
    set(v) { try { localStorage.setItem('fv-tab', v); } catch (_) { /* 只影響記住分頁 */ } },
  };

  function show(id, focus) {
    if (!tabs.some(t => t.dataset.tab === id)) id = 'home';
    for (const t of tabs) {
      const on = t.dataset.tab === id;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    tabs[0].parentElement.style.setProperty('--tab', tabs.findIndex(t => t.dataset.tab === id));
    document.documentElement.dataset.tab = id;
    for (const v of views) v.hidden = v.dataset.view !== id;
    store.set(id);
    window.FV.render();
    window.FV.stage.refit();
  }

  const at = () => tabs.findIndex(t => t.getAttribute('aria-selected') === 'true');
  const go = (i, focus) => {  // 往右的分頁從右邊滑進來，往左則相反
    const from = at();
    if (i !== from) window.FVMotion.swap(() => { show(tabs[i].dataset.tab, focus); window.scrollTo({ top: 0, behavior: 'instant' }); }, i > from ? 'next' : 'back');
  };

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => {
      if (i === at()) window.scrollTo({ top: 0, behavior: 'smooth' });
      else go(i);
    });
    t.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      go((i + d + tabs.length) % tabs.length, true);
    });
  });

  show(store.get() || 'home');
})();
