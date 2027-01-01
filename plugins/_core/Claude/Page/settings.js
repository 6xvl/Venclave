// Claude's settings dialog, for scripts in Claude's page. It has a list of rows, or of tabs in a narrow window. Needs find.js.
var SETTINGS_ROW = '[data-testid=settings-nav-row]', SETTINGS_TAB = '[role=tablist] [role=tab]';
var SETTINGS_SEARCH = '[data-settings-search]', SETTINGS_PANEL = '[data-perf-region=settings_panel]';
var SETTINGS_CLOSE = '[data-testid=settings-top-row] button,[data-testid=dialog-close]';
var SETTINGS_ICON = '[data-cds=Icon]';
var SETTINGS_OPEN_ROW = SETTINGS_ROW + '[aria-current=page],' + SETTINGS_TAB + '[aria-selected=true]';

function openSettings() { location.hash = '#settings/general'; }

// Each is proven open by one of the others.
var SETTINGS_POINTS = [
  ['the list in settings', 'the Venclave entry in settings', '[role=dialog] ' + SETTINGS_PANEL, ['[role=dialog] ' + SETTINGS_ROW, '[role=dialog] ' + SETTINGS_TAB + ':not(' + SETTINGS_PANEL + ' *)']],
  ['the search field in settings', 'the Venclave entry in settings', '[role=dialog] ' + SETTINGS_ROW + ',[role=dialog] ' + SETTINGS_PANEL, ['[role=dialog] ' + SETTINGS_SEARCH]],
  ['the panel in settings', 'the Venclave page in settings', '[role=dialog] ' + SETTINGS_ROW, ['[role=dialog] ' + SETTINGS_PANEL]],
  ['the close button of settings', 'the Open button for the Venclave panel', '[role=dialog] ' + SETTINGS_SEARCH, ['[role=dialog] :is(' + SETTINGS_CLOSE + ')']],
].map(function (p) { return { name: p[0], without: p[1], when: p[2], ways: p[3], many: true, right: function () { return true; } }; });
