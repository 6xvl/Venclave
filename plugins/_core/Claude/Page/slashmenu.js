var SLASH_MENU = '[role="menu"][data-positioning="floating"]', MENU_ROW = '[role^="menuitem"]';
var SLASH = menuPoint('the / menu', '[data-positioning="floating"][data-placement]', SLASH_MENU, 'motion in the / menu');
var CHAT_CHIPS = ':is([data-session-id^="local_"],[data-session-id^="session_"],[data-session-id^="cse_"]) ';
var ENV_CHIP = '[data-testid="composer-row-environment"]', MODE_CHIP = '[data-testid="composer-mode-chip"]', MENU_SWITCH = '[data-cds="Switch"]';
function slashInner(menu) { return menu.hasAttribute('data-slash-menu-nested'); }
function slashPlacement(menu) { return (menu.getAttribute('data-placement') || 'top').split('-')[0]; }
function slashRoot(menu) { return menu.closest('.cds-root') || menu.parentElement; }
function slashScroller(menu) { return menu.querySelector('.cds-menu-scroller'); }
function slashSettings(menu, each) {
  var lines = menu.querySelectorAll('[role="separator"]'), list = lines.length === 2 && lines[0].parentElement;
  if (!list || lines[1].parentElement !== list || !lines[1].nextElementSibling) return;
  for (var e = lines[0].nextElementSibling; e && e !== lines[1]; e = e.nextElementSibling) {
    if (!e.matches(MENU_ROW)) continue;
    var value = e.children[1];
    each(e, value && value.matches('.text-caption') && value.textContent.trim());
  }
  return list;
}
