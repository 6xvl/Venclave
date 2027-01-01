var MODEL_BUTTON = 'button[data-cds="ModelSelector"]', MODEL_OPEN = MODEL_BUTTON + '[aria-expanded="true"]';
var MODEL_MENU = menuPoint('the model menu', MODEL_OPEN, '[role="menu"][data-cds="ModelSelector"][data-open]', 'provider rows', modelScroller);
function modelScroller(menu) { return menu.querySelector('.cds-menu-scroller'); }
function modelSubmenus(scroller) { return scroller.querySelectorAll(':scope>[role="menuitem"][aria-haspopup="menu"]'); }
function modelLine(scroller) { return scroller.querySelector(':scope>[role="separator"]'); }
function modelRow(root, id) { return root.querySelector((root === document ? '[role^="menuitem"]' : '') + '[data-model-id="' + CSS.escape(id) + '"]'); }
function markedModel(scroller) { return scroller.querySelector('[data-model-id][data-highlighted]'); }
function modelButton() { return document.querySelector(MODEL_OPEN); }
function openModels() { return document.querySelector(MODEL_MENU.ways[0]); }
function modelPopup(trigger) { var id = trigger.getAttribute('aria-expanded') === 'true' && trigger.getAttribute('aria-controls'); return id ? document.getElementById(id) : null; }

var SURFACES = ['ccd', 'cc', 'code'], KEY = 'current_account';
function findClient() {
  var isRoot = function (k) { return k.indexOf('__reactContainer$') === 0; };
  var root = Array.from(document.body ? document.body.children : []).concat([document]).find(function (e) { return Object.keys(e).some(isRoot); });
  if (!root) return null;
  var fiber = root[Object.keys(root).find(isRoot)];
  for (var left = [fiber.stateNode && fiber.stateNode.current || fiber], n = 0; left.length && n < 4000; n++) {
    var at = left.pop(), c = at.memoizedProps && at.memoizedProps.client;
    if (c && typeof c.getQueryCache === 'function') return c;
    if (at.sibling) left.push(at.sibling);
    if (at.child) left.push(at.child);
  }
  return null;
}

function modelData(data) { return data && Array.isArray(data.model_selector_config); }
function desktopModels(data) { return data.model_selector_config.find(function (s) { return s.id === 'ccd'; }); }
function withModels(data, arranged) {
  return Object.assign({}, data, { model_selector_config: data.model_selector_config.map(function (s) {
    return SURFACES.indexOf(s.id) < 0 || !s.models.length ? s : Object.assign({}, s, { models: arranged(s.models) });
  }) });
}
function accountQueries(client) {
  return client.getQueryCache().getAll().filter(function (q) { return q.queryKey[0] === KEY; });
}
function onModels(client, update) {
  return client.getQueryCache().subscribe(function (e) { if (e.type === 'updated' && e.query.queryKey[0] === KEY) update(); });
}
function setModels(client, q, next) {
  client.setQueryData(q.queryKey, next, { updatedAt: q.state.dataUpdatedAt });
  return q.state.data;
}
var MODEL_DATA = menuPoint('the list of models', '[data-testid=epitaxy-cds-model-selector]', function () {
  var found = findClient();
  return found ? accountQueries(found) : [];
}, 'models from other providers', function (q) { return modelData(q.state.data); });
