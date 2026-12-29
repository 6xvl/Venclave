// Jobs that need the same folder share one question. A no is kept until the plugin starts again. A yes counts for that
// moment only: trust that the person takes back in Claude is asked for again.
module.exports = ask => {
  const pending = new Map(), refused = new Set();
  return (folder, name) => {
    if (refused.has(folder)) return Promise.resolve(false);
    if (!pending.has(folder)) pending.set(folder, ask(folder, name)
      .then(yes => { if (!yes) refused.add(folder); return yes; }, () => false).finally(() => pending.delete(folder)));
    return pending.get(folder);
  };
};
