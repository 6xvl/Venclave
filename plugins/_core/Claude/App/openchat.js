// Goes to a chat in a window, Claude's own way. `modules()` gives the files Claude has loaded.
module.exports = (modules, ctx) => {
  let navigation;
  return (wc, id) => {
    if (!navigation) for (const m of Object.values(modules())) {
      try { if (typeof m.exports?.Navigation?.getDispatcher === 'function') { navigation = m.exports.Navigation; break; } } catch {}
    }
    try {
      const send = navigation?.getDispatcher(wc);
      if (navigation && !send) return;   // the window has no chats
      if (route.check(ctx, typeof send?.dispatchNavigate === 'function')) send.dispatchNavigate('/epitaxy/' + id);
    } catch {}
  };
};
const route = module.exports.route = require('./point')('chat navigation', 'opening a chat', ['Navigation', 'getDispatcher', 'dispatchNavigate']);
