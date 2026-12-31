// Claude's search window, for scripts in Claude's page. Needs find.js.
var SEARCH_OPEN = '[data-command-palette][data-open]';
var SEARCH_LIST = '#command-palette-results';
var SEARCH_ROW = SEARCH_LIST + ' [role=option]';
var SEARCH_ICON = '[data-item-type=session] [data-cds=Icon], [data-item-type=conversation] [data-cds=Icon]';

function searchPoint(name, when, ways, many) { return { name: name, when: when, ways: ways, many: many, right: function () { return true; }, without: 'found chat messages in Search' }; }
var SEARCH_WINDOW = searchPoint('the search window', '#command-palette-input', [SEARCH_OPEN]);
var SEARCH_FIELD = searchPoint('the search field', SEARCH_OPEN, [SEARCH_OPEN + ' textarea#command-palette-input', SEARCH_OPEN + ' textarea']);
var SEARCH_MODE = searchPoint('the tabs of the search window', SEARCH_OPEN + ' [role=tablist]', [SEARCH_OPEN + ' [data-palette-tab][aria-selected=true]']);
var SEARCH_RESULTS = searchPoint('the search results', SEARCH_OPEN + ' [role=option]', [SEARCH_LIST + '[role=listbox]']);
var SEARCH_NATIVE = searchPoint('the rows of the search results', SEARCH_ROW, [SEARCH_LIST + ' [role=group]:not([data-chat-search]) > [role=presentation] > button[role=option]'], true);
