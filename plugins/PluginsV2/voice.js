// Voice settings in the panel. The page sends commands, never addresses the speech server itself.
var VenclaveVoiceTab = (function () {
  const css = `
  #venclave .v-voice{grid-column:1/-1;display:grid;grid-template-columns:270px minmax(0,1fr);gap:24px;align-items:start;text-align:left;--v-ink:oklch(from var(--v-accent) clamp(.16,(.66 - l) * 999,1) 0 0)}
  #venclave .v-voice p{margin:0;color:var(--v-dim)}
  #venclave .v-voice-preview{position:sticky;top:0;display:flex;flex-direction:column;align-items:center;min-width:0;padding:26px 18px 18px;border-radius:18px;background:linear-gradient(color-mix(in srgb,var(--v-text) 6%,transparent),color-mix(in srgb,var(--v-text) 2%,transparent));box-shadow:inset 0 0 0 1px var(--v-line)}
  #venclave .v-voice-orb{width:112px;height:112px;border-radius:50%;display:grid;place-items:center;color:var(--v-ink);background:radial-gradient(circle at 34% 26%,color-mix(in oklab,var(--v-accent) 45%,#fff),var(--v-accent) 58%,color-mix(in oklab,var(--v-accent) 72%,#000));box-shadow:0 14px 34px color-mix(in srgb,var(--v-accent) 32%,transparent),inset 0 1px 1px #fff8;transform:scale(var(--loud,1));transition:transform .09s linear}
  #venclave .v-voice-orb svg{width:46px;height:46px}
  #venclave .v-voice-who{display:flex;align-items:center;gap:9px;max-width:100%;margin-top:20px}
  #venclave .v-voice-name{min-width:0;padding:9px 18px;border-radius:22px;font-size:19px;line-height:25px;font-weight:650;color:var(--v-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:color-mix(in srgb,var(--v-text) 9%,transparent);box-shadow:inset 0 0 0 1px var(--v-line)}
  #venclave .v-voice-play{flex:none;width:43px;height:43px;border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:var(--v-accent);color:var(--v-ink);transition:transform .16s cubic-bezier(.3,1.3,.5,1)} #venclave .v-voice-play:hover{transform:scale(1.06)} #venclave .v-voice-play:active{transform:scale(.96)} #venclave .v-voice-play svg{width:18px;height:18px;fill:currentColor}
  #venclave .v-voice :is(button,input,select):focus-visible{outline:2px solid var(--v-accent);outline-offset:2px}
  #venclave .v-voice-meter{height:30px;display:flex;align-items:center;justify-content:center;gap:3px;margin:16px 0 4px}
  #venclave .v-voice-meter i{width:3px;height:3px;background:var(--v-accent);border-radius:3px;transition:height .08s linear}
  #venclave .v-voice-speed{align-self:stretch;border-top:1px solid var(--v-line);margin-top:16px;padding-top:14px;display:grid;grid-template-columns:1fr auto;gap:8px} #venclave .v-voice-speed span+span{color:var(--v-dim)}
  #venclave .v-voice input[type=range]{grid-column:1/-1;width:100%;margin:0;accent-color:var(--v-accent)}
  #venclave .v-voice h3{color:var(--v-dim);font-size:12.5px;line-height:18px;font-weight:600;margin:0 0 8px} #venclave .v-voice h3:not(:first-child){margin-top:20px}
  #venclave .v-voice-card{overflow:hidden;border-radius:14px;background:color-mix(in srgb,var(--v-text) 4%,transparent);box-shadow:inset 0 0 0 1px var(--v-line)}
  #venclave .v-voice-row{display:flex;align-items:center;gap:8px;min-width:0;padding-right:12px;transition:background .14s} #venclave .v-voice-row+.v-voice-row{box-shadow:inset 0 1px 0 var(--v-line)}
  #venclave .v-voice-row:has(button.v-voice-pick:not(:disabled):hover){background:var(--v-hover)}
  #venclave .v-voice-row:has(.v-voice-pick[aria-pressed=true]){background:linear-gradient(90deg,color-mix(in srgb,var(--v-accent) 20%,transparent),color-mix(in srgb,var(--v-accent) 6%,transparent))}
  #venclave .v-voice-pick{flex:1;min-width:0;display:flex;align-items:center;gap:13px;min-height:60px;padding:10px 4px 10px 13px;border:0;background:none;color:inherit;font:inherit;text-align:left} #venclave button.v-voice-pick:not(:disabled){cursor:pointer} #venclave .v-voice-pick:focus-visible{outline-offset:-3px!important;border-radius:13px}
  #venclave .v-voice-sign{flex:none;width:36px;height:36px;border-radius:11px;display:grid;place-items:center;font-weight:700;background:color-mix(in srgb,var(--v-text) 10%,transparent)} #venclave .v-voice-sign svg{width:19px;height:19px}
  #venclave .v-voice-words{flex:1;min-width:0} #venclave .v-voice-words>*{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} #venclave .v-voice-words b{font-weight:600} #venclave .v-voice-words span{color:var(--v-dim);font-size:13px;line-height:18px}
  #venclave .v-voice-words span:before{content:"";display:inline-block;width:7px;height:7px;margin-right:7px;border-radius:50%;vertical-align:1px;background:#4fb878} #venclave .v-voice-words .v-voice-bad{white-space:normal} #venclave .v-voice-words .v-voice-bad:before{background:var(--v-bad)}
  #venclave .v-voice-tick{flex:none;width:21px;height:21px;color:var(--v-accent);visibility:hidden} #venclave [aria-pressed=true]>.v-voice-tick{visibility:visible}
  #venclave .v-voice-actions{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0} #venclave .v-voice .v-voice-go{background:var(--v-accent);color:var(--v-ink);border-color:transparent}
  #venclave .v-voice-note{padding-top:12px} #venclave .v-voice-note:empty{display:none}
  #venclave .v-voice-form{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px;padding:16px;border-radius:14px;background:color-mix(in srgb,var(--v-text) 4%,transparent);box-shadow:inset 0 0 0 1px var(--v-line)}
  #venclave .v-voice-form label{display:grid;gap:5px;min-width:0;font-size:13px;color:var(--v-dim)} #venclave .v-voice-form .v-voice-actions{grid-column:1/-1;margin:2px 0 0} #venclave .v-voice-form .v-voice-far{margin-left:auto}
  #venclave .v-voice :is(.v-voice-form input,select){min-width:0;max-width:100%;height:34px;padding:0 10px;border:0;border-radius:9px;color:var(--v-text);font:inherit;background:color-mix(in srgb,var(--v-text) 8%,transparent);box-shadow:inset 0 0 0 1px var(--v-line)} #venclave .v-voice option{color:#111;background:#fff} #venclave .v-voice-row select{flex:none;width:130px}
  @media(max-width:700px){#venclave .v-voice{grid-template-columns:minmax(0,1fr)} #venclave .v-voice-preview{position:static} #venclave .v-voice-form{grid-template-columns:minmax(0,1fr)}}
  @media(prefers-reduced-motion:reduce){#venclave .v-voice *{transition:none!important} #venclave .v-voice-orb{transform:none}}`;
  const SIGNS = {
    play: ['M8 5.5v13l11-6.5z', true], stop: ['M7 7h10v10H7z', true], tick: ['m5 12.5 4.5 4.5L19 7.5'], voice: ['M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10v4'],
    buttery: ['M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4'], system: ['M3 4h18v12H3zM8 20h8M12 16v4'],
  };
  function sign(name, cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS(svg.namespaceURI, 'path'), [d, full] = SIGNS[name];
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls || '', fill: full ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
    line.setAttribute('d', d); svg.appendChild(line); return svg;
  }
  const builtins = [{ id: 'buttery', name: 'Claude', voice: 'Buttery', about: 'Buttery, with your Claude account' }, { id: 'system', name: 'System voices', about: 'Free, works offline' }];
  let state, answer, kit, editing, sample, meter, status, message = '', found;
  const lists = new Map();
  function send(what, extra) { kit.push({ type: 'voice', what, ...extra }); }
  function take(next, reply) {
    state = next; answer = reply;
    if (reply.error) message = reply.error;
    else if (['add', 'change', 'remove'].includes(reply.what)) { editing = null; message = 'Saved.'; }
    if (reply.found) found = reply.found;
    if (reply.voices) lists.set(reply.id, reply.voices);
  }
  function fill(list, k) {
    const focus = document.activeElement?.getAttribute('data-voice-focus');
    kit = k;
    const el = k.el, pick = state?.chosen || { service: 'builtin', voice: 'buttery', speed: 1 };
    const rows = state?.services || [], selected = rows.find(row => row.id === pick.service);
    const current = selected ? lists.get(selected.id)?.find(v => v.id === pick.voice)?.name || pick.voice : builtins.filter(v => v.id === pick.voice).map(v => v.voice || v.name)[0] || 'Buttery';
    const root = el('div', 'v-voice'), preview = el('section', 'v-voice-preview'), right = el('section');
    root.setAttribute('data-plugin', 'Voice tab');
    const button = (text, click, parent, id, extra = '') => {
      const b = el('button', 'v-small ' + extra, text); b.type = 'button'; b.setAttribute('data-control', id || text);
      b.addEventListener('click', click); parent.appendChild(b); return b;
    };
    const choose = (id, voice, speed = pick.speed) => send('choose', { id, voice, speed });
    const orb = el('div', 'v-voice-orb'), who = el('div', 'v-voice-who'), main = el('b', 'v-voice-name', current); main.title = current;
    orb.appendChild(sign('voice')); who.appendChild(main); preview.append(orb, who);
    const playing = (control, on) => { control.replaceChildren(sign(on ? 'stop' : 'play')); control.setAttribute('aria-label', control.title = on ? 'Stop sample' : 'Play sample'); };
    const play = button('', () => {
      if (sample) { sample.stop(); return; }
      if (!window.__VenclaveSpeech) { message = 'Speech is not running.'; k.draw(); return; }
      let ended = false;
      const h = window.__VenclaveSpeech.speak('This is a voice test.', {
        voice: selected ? 'added' : pick.voice, speed: pick.speed,
        onstate(s, reason) {
          ended = ['done', 'stopped', 'error'].includes(s);
          if (ended) { sample = null; if (s === 'error') { message = reason; send('list'); } }
          if (status) status.textContent = ended ? 'AI voice' : 'AI voice, ' + (s === 'playing' ? 'reading a sample' : 'loading');
          const control = preview.isConnected ? play : document.querySelector('#venclave [data-control="voice sample"]');
          if (control) playing(control, !ended);
          if (ended) document.querySelector('#venclave .v-voice-orb')?.style.removeProperty('--loud');
          if (ended) for (const bar of meter?.children || []) bar.style.height = '3px';
        },
        onlevel(value) { document.querySelector('#venclave .v-voice-orb')?.style.setProperty('--loud', (1 + Math.min(.09, value * .16)).toFixed(3)); Array.from(meter?.children || []).forEach((bar, i) => { bar.style.height = `${3 + Math.min(25, value * (30 + 30 * Math.sin(i * 1.7) ** 2))}px`; }); },
      });
      if (!ended) sample = h;
    }, who, 'voice sample'); play.className = 'v-voice-play'; playing(play, !!sample);
    meter = el('div', 'v-voice-meter'); meter.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 26; i++) meter.appendChild(el('i'));
    preview.appendChild(meter); status = el('p', '', sample ? 'AI voice, reading a sample' : 'AI voice'); preview.appendChild(status);
    const speed = el('label', 'v-voice-speed'), slider = el('input'), told = el('span', '', pick.speed.toFixed(2) + '×'); speed.append(el('span', '', 'Speed'), told); slider.type = 'range'; slider.min = '.7'; slider.max = '1.5'; slider.step = '.05'; slider.value = pick.speed;
    slider.setAttribute('aria-label', 'Speed'); slider.setAttribute('data-control', 'voice speed'); slider.addEventListener('input', () => { told.textContent = Number(slider.value).toFixed(2) + '×'; }); slider.addEventListener('change', () => choose(pick.service, pick.voice, Number(slider.value))); speed.appendChild(slider); preview.appendChild(speed);
    function group(title, entries, draw) {
      if (!entries.length) return;
      right.appendChild(el('h3', '', title)); const card = el('div', 'v-voice-card'); right.appendChild(card);
      for (const entry of entries) { const row = el('div', 'v-voice-row'); card.appendChild(row); draw(entry, row); }
    }
    // The sign, the name and one line about it. With `choice` the whole of it is the button that chooses.
    function face(place, name, about, mark, choice) {
      const it = el(choice ? 'button' : 'div', 'v-voice-pick'), words = el('span', 'v-voice-words'), badge = el('span', 'v-voice-sign', mark ? '' : (name.match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase());
      if (mark) badge.appendChild(sign(mark));
      const title = el('b', '', name); title.title = name; words.append(title, el('span', choice ? '' : 'v-voice-bad', about)); it.append(badge, words); place.appendChild(it);
      if (!choice) return;
      it.type = 'button'; it.disabled = !choice.voice; it.setAttribute('data-control', 'choose ' + choice.control); it.setAttribute('aria-pressed', String(choice.on));
      it.addEventListener('click', () => choose(choice.id, choice.voice)); it.appendChild(sign('tick', 'v-voice-tick'));
    }
    function edit(value) { editing = value; message = ''; k.draw(); }
    function service(row, place, ready) {
      const options = lists.get(row.id), voice = pick.service === row.id ? pick.voice : row.voice || options?.[0]?.id;
      const cost = row.paid ? 'Costs money' : 'Free';
      face(place, row.name, ready ? cost + (row.address ? ', ' + row.address : '') : row.reason, '', ready && { id: row.id, control: row.id, voice, on: pick.service === row.id });
      if (options?.length > 1) {
        const select = el('select'); select.setAttribute('aria-label', `Voices for ${row.name}`);
        for (const entry of options) { const option = el('option', '', entry.name); option.value = entry.id; select.appendChild(option); }
        select.value = voice || options[0].id; select.addEventListener('change', () => choose(row.id, select.value)); place.appendChild(select);
      } else if (!options) button('Voices', () => send('voices', { id: row.id }), place, 'voices ' + row.id);
      button('Change', () => edit(row), place, 'change ' + row.id);
    }
    group('Ready now', [...builtins, ...rows.filter(r => !r.reason)], (row, place) => {
      if (row.about) face(place, row.name, row.about, row.id, { id: 'builtin', control: row.id, voice: row.id, on: !selected && pick.voice === row.id });
      else service(row, place, true);
    });
    group('Needs you', rows.filter(r => r.reason), (row, place) => service(row, place, false));
    const actions = el('div', 'v-voice-actions'); right.appendChild(actions);
    button('Find running engines', () => send('look'), actions, '', 'v-voice-go');
    button('Add by address', () => edit({ kind: 'compatible' }), actions);
    const keyed = state?.kinds.filter(s => s.needs.includes('key')) || [];
    if (keyed.length) button('Add with a key', () => edit({ kind: keyed[0].id, keyed: true }), actions);
    if (!state) { const note = el('p', '', answer?.off ? 'Turn on Providers to save voice settings.' : 'Loading voice settings.'); right.appendChild(note); }
    if (found) {
      right.appendChild(el('h3', '', found.length ? 'Running on this PC' : 'No engine is running'));
      if (!found.length) right.appendChild(el('p', '', 'Start yours and look again, or add it by its address.'));
      const card = found.length ? right.appendChild(el('div', 'v-voice-card')) : null;
      for (const row of found) { const place = card.appendChild(el('div', 'v-voice-row')); face(place, row.name, row.address, 'voice', { id: '', control: row.name, voice: '', on: false }); button('Add', () => { found = found.filter(r => r !== row); edit({ kind: 'compatible', name: row.name, address: row.address, voice: row.items[0]?.id }); }, place, `Add ${row.name}`); }
    }
    if (editing) {
      const form = el('form', 'v-voice-form'); right.appendChild(form);
      const fields = {};
      function field(key, title, type = 'text') {
        const label = el('label', '', title), input = el('input'); input.type = type; input.setAttribute('data-voice-focus', key); input.setAttribute('data-control', 'voice field ' + key); input.value = type === 'password' ? '' : editing[key] || ''; input.maxLength = type === 'password' ? 4096 : 300;
        if (type !== 'password') input.addEventListener('input', () => { editing = { ...editing, [key]: input.value }; });
        label.appendChild(input); form.appendChild(label); fields[key] = input;
      }
      if (editing.keyed && keyed.length > 1) {
        const label = el('label', '', 'Service'), input = el('select'); for (const s of keyed) { const opt = el('option', '', s.name); opt.value = s.id; input.appendChild(opt); }
        input.value = editing.kind; input.addEventListener('change', () => edit({ ...editing, kind: input.value })); label.appendChild(input); form.appendChild(label);
      }
      field('name', 'Name');
      const kind = state?.kinds.find(s => s.id === editing.kind);
      if (kind?.needs.includes('address') || editing.kind === 'compatible') field('address', 'Address');
      if (kind?.needs.includes('model') || editing.kind === 'compatible') field('model', 'Model');
      field('voice', 'Voice name'); field('key', 'API key', 'password');
      const ends = el('div', 'v-voice-actions'); form.appendChild(ends);
      const save = button('Save', () => form.requestSubmit(), ends, '', 'v-voice-go'); save.disabled = !state;
      button('Cancel', () => edit(null), ends);
      if (editing.id) { const { id, name } = editing; button('Remove', () => send('remove', { id }), ends, 'remove ' + id, 'v-voice-far').setAttribute('aria-label', `Remove ${name}`); }
      form.addEventListener('submit', event => {
        event.preventDefault();
        const value = { kind: editing.kind }; for (const [key, input] of Object.entries(fields)) if (input.value) value[key] = input.value;
        fields.key.value = ''; send(editing.id ? 'change' : 'add', { id: editing.id, value });
      });
    }
    const live = el('p', 'v-voice-note', message); live.setAttribute('role', 'status'); right.appendChild(live);
    root.append(preview, right); list.appendChild(root);
    if (focus) root.querySelector(`[data-voice-focus="${focus}"]`)?.focus({ preventScroll: true });
  }
  return { css, fill, take, stop() { sample?.stop(); } };
})();
