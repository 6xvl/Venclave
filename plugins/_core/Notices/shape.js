// What a notice can be, checked here once for every language and for Venclave itself.
//   { type: 'question', title: 'Tidy up?', text: 'It takes a minute.', buttons: ['Later', 'Tidy up'] }
const BUTTONS = { note: [0, 0], question: [1, 3], problem: [0, 1] };   // the types, and how many buttons each can have
const LONGEST = { title: 80, text: 400, button: 30 };
const FIELDS = ['type', 'title', 'text', 'buttons'];

function wrong(what) { throw new Error('notice: ' + what); }
function words(name, value) {
  if (typeof value !== 'string') wrong(name + ' must be text');
  if (value.length > LONGEST[name]) wrong(`${name} can have ${LONGEST[name]} characters, this has ${value.length}`);
  return value;
}
const NOTHING = /^[\s\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]*$/u;   // characters that nobody sees
function line(name, value) {
  if (NOTHING.test(words(name, value)) || /[\r\n]/.test(value)) wrong(name + ' must be one line and not empty');
  return value;
}

module.exports = function check(given) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) wrong(`it must be { ${FIELDS.join(', ')} }`);
  for (const k of Object.keys(given)) if (!FIELDS.includes(k)) wrong(`there is no "${k}". It can have: ${FIELDS.join(', ')}`);
  const { type, title, text = '', buttons = [] } = given;
  if (!Object.keys(BUTTONS).includes(type)) wrong(`type must be one of ${Object.keys(BUTTONS).join(', ')}`);
  if (!Array.isArray(buttons)) wrong('buttons must be a list of texts');
  const [least, most] = BUTTONS[type];
  if (buttons.length < least || buttons.length > most) wrong(`a ${type} has ${most ? least + ' to ' + most : 'no'} buttons`);
  buttons.forEach(b => line('button', b));
  if (new Set(buttons).size < buttons.length) wrong('two buttons say the same');
  if (buttons.includes('closed')) wrong('a button can\'t be called "closed", that is the answer when it is closed');
  return { type, title: line('title', title), text: words('text', text), buttons: [...buttons] };
};
