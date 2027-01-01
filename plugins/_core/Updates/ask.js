// What Updates says beside the chat, as one notice that changes with its status.
const notices = require('../Notices/queue');

const SLOT = 'updates';
// What each button does; closing is "not now".
const DOES = { Later: 'later', OK: 'later', closed: 'later', 'Try again': 'update', Update: 'update', 'Update now': 'update', 'Finish now': 'finish', 'Open release page': 'page' };
const INSTALLER = 'The part inside Claude changed too. For that you need the new installer.';

function question(u) {
  if (u.quietly) return null;
  if (u.busy === 'update') return { type: 'note', stays: true, mood: 'work', title: 'Updating Venclave CC', text: 'You can go on working.' };
  const why = u.failed.slice(0, 300);
  if (why && u.unfinished) return { type: 'problem', title: 'The update is not finished', text: why + '\nThe next start of Claude finishes it or takes it back.', buttons: ['OK'] };
  if (why) return { type: 'question', mood: 'sad', title: 'The update did not work', text: 'Venclave works on as before. ' + why, buttons: ['Later', 'Try again'] };
  if (u.newer && !u.later) return { type: 'question', title: `Venclave CC ${u.newer} is out`, text: 'Restart Claude first, the last update waits for that.' + (u.auto && u.install ? ' Then this one installs itself.' : ''), buttons: ['OK'] };
  if (u.done) {
    if (u.done.seen) return null;
    const text = u.done.restart ? 'It is downloaded. Finish now, without a restart, or it comes with the next start of Claude.\nFinishing cuts off answers from other providers, like Codex.' : 'Your plugins are up to date now.';
    if (u.done.alone && !u.done.installer) return { type: 'note', mood: 'cheer', title: `Venclave CC ${u.done.version} is installed`, text: u.done.restart ? 'It works from the next start of Claude.' : text };
    return { type: 'question', mood: 'cheer', title: `Venclave CC ${u.done.version} is installed`, text: u.done.installer ? text + '\n' + INSTALLER : text, buttons: [u.done.restart ? 'Later' : 'OK', ...(u.done.installer ? ['Open release page'] : []), ...(u.done.restart ? ['Finish now'] : [])] };
  }
  if (!u.offer || u.later || u.unfinished) return null;
  const { version, files, installer } = u.offer, says = [], buttons = ['Later'];
  if (files && u.atStart) says.push('It installs itself at the next start of Claude.');
  else if (files) says.push('Do you want to update? Replaced files go to updates/backup.');
  if (installer) { says.push(INSTALLER); buttons.push('Open release page'); }
  if (files) buttons.push(u.atStart ? 'Update now' : 'Update');
  return { type: 'question', title: `Venclave CC ${version} is out`, text: says.join('\n'), buttons };
}

let said = '', leaves;   // whether what is shown leaves by itself; not known when this file was loaded anew
// act('later' | 'update' | 'finish' | 'page') does what was chosen.
module.exports = function ask(status, act) {
  const q = question(status), now = JSON.stringify(q);
  if (now === said) return;
  said = now;
  if (!q) { if (!(leaves ?? (status.done && status.done.alone))) notices.drop(SLOT); return; }
  leaves = q.type === 'note' && !q.stays;
  const { mood, stays, ...notice } = q;
  notices.show(notice, { slot: SLOT, mood, stays, answered(button) { if (q.type !== 'note') { said = ''; act(DOES[button]); } } });
};
