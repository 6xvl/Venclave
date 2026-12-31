// Goes to a chat in a window, Claude's own way. `modules()` gives the files Claude has loaded.
module.exports = modules => {
  let navigation;
  return (wc, id) => {
    if (!navigation) for (const m of Object.values(modules())) {
      try { if (typeof m.exports?.Navigation?.getDispatcher === 'function') { navigation = m.exports.Navigation; break; } } catch {}
    }
    try { navigation?.getDispatcher(wc)?.dispatchNavigate('/epitaxy/' + id); } catch {}
  };
};
