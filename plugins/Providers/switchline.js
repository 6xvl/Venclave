// What the model menu says a switch of this chat will read, or null when that isn't known for sure.
//   chat  { size, answered: { model: time }, shown }   `shown`: the room of another provider's model that answered last, else null
//   to    { id, room, claude, inUse }   for a Claude model `room` is the size from which on Claude sums up
function switchLine(chat, to, now) {
  if (!chat || !(chat.size > 0) || !to || !(to.room > 0) || to.inUse) return null;
  // Such a model may have got a shortened chat, which starts at about half its room. Then its count isn't the chat's size.
  if (chat.shown != null && !(chat.size < chat.shown / 3)) return null;
  var short = function (n) { return n < 999500 ? Math.max(1, Math.round(n / 1000)) + 'k' : (n / 1e6).toFixed(1) + 'M'; };
  if (to.claude) {
    if (chat.size > to.room) return { text: 'Too big for it: Claude would sum up this chat', warn: true };
    var plain = function (id) { return id.replace(/\[.*\]$/, '').replace(/-\d{8}$/, ''); };
    var cached = Object.keys(chat.answered || {}).some(function (id) { return plain(id) === plain(to.id) && now - chat.answered[id] < 3600000; });
    return { text: 'Reads about ' + short(chat.size) + ' tokens' + (cached ? ', part of it may be cached' : ''), warn: false };
  }
  var most = to.room * .85;   // where view.js starts to shorten
  return { text: chat.size < most ? 'Reads about ' + short(chat.size) + ' tokens' : 'Reads up to ' + short(most) + ' of ' + short(chat.size) + ' tokens, the rest stays findable', warn: false };
}
if (typeof module !== 'undefined') module.exports = { switchLine };
