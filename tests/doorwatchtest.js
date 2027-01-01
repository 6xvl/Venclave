// The door's live view in a real page: what it says when things move, hide, get covered, come and go.   node doorwatchtest.js
const assert = require('assert'), edge = require('./edge'), { record } = require('../plugins/Door/watch');
const box = (id, left, more = '') => `<div class="${id}" style="position:absolute;left:${left}px;top:5px;width:60px;height:20px;${more}"><b class="${id}-in" style="position:absolute;left:0;top:0;width:30px;height:10px">secret words</b></div>`;
const html = `<!doctype html><meta charset=utf8><body style="margin:0"><div class=dframe-root style="height:2000px">${['together', 'apart', 'hides', 'covered', 'goes'].map((n, i) => box(n, i * 100)).join('')}
${box('outside', 5000)}<p class=many style="position:absolute;top:100px"></p></div>`;
(async () => {
  const page = await edge(html, { width: 1000, height: 600 }), { ev } = page;
  const watch = (seconds, where, limit) => ev(`(async()=>{const w=(${record})(${seconds},${JSON.stringify(where)},${limit}),r=w&&await w.done;return r&&{log:r.log,functions:r.functions.length}})()`);
  const later = code => ev(`setTimeout(()=>{const at=c=>document.querySelector('.'+c);${code}},250);1`);
  try {
    await later(`at('together').style.left='5px';at('apart').style.left='105px';at('apart-in').style.left='5px';at('hides').style.opacity=0;at('goes').remove();
      const over=document.createElement('div');over.className='over';over.style='position:absolute;left:290px;top:0;width:90px;height:40px';document.querySelector('.dframe-root').append(over);document.querySelector('.dframe-root').setAttribute('data-hovering','')`);
    const { log } = await watch(1, '', 400), first = log.filter(r => !r.from && r.what), of = c => log.filter(r => r.from && r.what.split('.')[1] === c);
    assert(!JSON.stringify(log).includes('secret'), 'no texts');
    assert.equal(first.find(r => r.what === 'div.outside').is, 'off screen');
    assert.equal(first.find(r => r.what === 'div.hides').is, 'shown');
    assert.equal(of('together').length, 1); assert.equal(of('together-in').length, 0, 'it only went along');
    assert.equal(of('apart').length, 1); assert.equal(of('apart-in').length, 1, 'it moved on its own as well');
    assert.equal(of('hides')[0].is, 'hidden'); assert.equal(of('goes')[0].is, 'gone');
    assert.equal(of('covered')[0].by, 'div.over'); assert.equal(of('over')[0].from, 'not there');
    assert.deepEqual(log.filter(r => r.mark).map(r => [r.mark, r.is]), [['data-hovering', 'set']]);
    // More at the start than fits: it says so, and the changes still have their room.
    await ev(`document.querySelector('.many').innerHTML='<i>x</i>'.repeat(50);1`);
    await later(`document.querySelector('.many i').style.display='none'`);
    const full = (await watch(1, '.many i', 10)).log;
    assert.equal(full.filter(r => r.cut)[0].cut, 40); assert(full.some(r => r.from === 'shown' && r.is === 'no size'));
    // What one look costs on a page as large as Claude's.
    await ev(`document.querySelector('.many').innerHTML='<i data-a><u class=x>x</u></i>'.repeat(5000);1`);
    const cost = await ev(`(async()=>{let worst=0,last=performance.now();const t=setInterval(()=>{const n=performance.now();worst=Math.max(worst,n-last-5);last=n},5);await (${record})(1,'',400).done;clearInterval(t);return worst})()`);
    console.log('longest stop on 10000 elements: ' + Math.round(cost) + ' ms');
    assert.equal(await ev(`document.querySelector('.dframe-root').className='x',1`), 1); assert.equal(await watch(0, '', 10), null, 'a page without a sidebar');
    console.log('door watch ok'); return 0;
  } catch (e) { console.log(e.stack); return 1; } finally { await page.close(); }
})().then(code => process.exit(code));
