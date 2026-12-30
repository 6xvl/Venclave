// How the limits of the AIs are read: the Smart Router gives it as soon as its code is loaded, and the Limits
// popup takes it here. So neither needs the other's folder, which an update can leave old.
let given = null;
module.exports = { give(it) { given = it; }, get: () => given };
