// The cherry tree at night behind the panel, and the glass in front of it. One canvas draws all of it, the glass too:
// a CSS blur over something that moves would cost more than the whole scene.
const VenclaveScene = (() => {
  const { sheet, grow, wood, random, COLS, ROWS } = VenclaveSprites;

  // Shared by wood and blossoms, so a blossom stays on its branch. Slow wind, with gusts that travel along.
  const WIND = `
  uniform float t; uniform vec2 size, mouse; uniform float open;
  float gust(float x){ return .55+.45*sin(t*.31-x*.0021)*sin(t*.17+1.3); }
  vec2 sway(vec2 p, vec3 root){ float d=length(p-root.xy)/520.; d*=d; float g=gust(p.x);
  return vec2(sin(t*.62+p.y*.006)*5., sin(t*.83+p.x*.0062)*13.+sin(t*1.9+p.x*.017)*2.4)*d*g*root.z; }
  vec4 place(vec2 p){ return vec4(p.x/size.x*2.-1., 1.-p.y/size.y*2., 0., 1.); }
  float spring(float x){ x=clamp(x,0.,1.); return 1.-exp(-6.5*x)*cos(x*8.5)*(1.-x); }`;

  const SKY = `varying vec2 uv; uniform float t; uniform vec2 size, mouse; uniform vec3 back, glow, plum, night; uniform float day;
  void main(){ vec2 p=vec2(uv.x,1.-uv.y); p.x*=size.x/size.y; p+=mouse*.004;
  vec3 deep=mix(night*.34,back,day*.9), c=mix(deep,mix(plum*.42,mix(back,plum,.1),day),smoothstep(1.1,-.1,p.y));
  float moon=exp(-length((p-vec2(.94,.06))*vec2(1.,1.25))*2.6); c=mix(c,mix(glow,plum,.18),moon*mix(.62,.3,day));
  vec2 q=mat2(.86,.51,-.51,.86)*(p-vec2(.5,.5));
  for(int i=0;i<4;i++){ float k=float(i), y=-.62+k*.36+.17*sin(q.x*2.5+k*1.9+t*.09)+.05*sin(q.x*5.3-k+t*.07), e=q.y-y;
    float body=smoothstep(0.,.004,e)*exp(-max(e,0.)*4.6), sheen=.5+.5*sin(q.x*2.1+k*2.4+t*.06);
    vec3 silk=mix(mix(night,plum,sheen),glow,clamp(.62-k*.19+sheen*.2,0.,1.));
    c=mix(c,mix(silk*.72,mix(silk,vec3(1.),.62),day),body*mix(.5,.42,day));
    c+=mix(silk,vec3(1.),.45)*exp(-abs(e)*330.)*(.12+.5*sheen*sheen)*(1.-day*.6)+silk*exp(-abs(e)*30.)*.06*(1.-day); }
  gl_FragColor=vec4(c,1.); }`;

  const FULL = `attribute vec2 position; varying vec2 uv; void main(){ uv=position*.5+.5; gl_Position=vec4(position,0.,1.); }`;
  const COPY = `varying vec2 uv; uniform sampler2D map; void main(){ gl_FragColor=texture2D(map,uv); }`;

  // far: how much is dissolved into the air. soft: out of focus, by reading a smaller copy of the picture.
  const BLOOM_V = `attribute vec2 position,uv; attribute vec4 seat; attribute vec4 look; uniform vec3 root; uniform vec2 drift; varying vec2 vUv; varying float shade; ${WIND}
  void main(){ vec2 p=seat.xy+sway(seat.xy,root)+mouse*drift; float on=spring(open*2.2-look.z*1.1);
  float a=seat.w+sin(t*1.7+look.z*40.)*.07*gust(seat.x)*2.; vec2 q=position; q.y*=.94+.06*sin(t*1.1+look.z*31.);
  q=mat2(cos(a),sin(a),-sin(a),cos(a))*q; vUv=(vec2(mod(look.x,${COLS}.),floor(look.x/${COLS}.))+vec2(uv.x,1.-uv.y))/vec2(${COLS}.,${ROWS}.); shade=look.y; gl_Position=place(p+q*seat.z*on); }`;
  const BLOOM_F = `varying vec2 vUv; varying float shade; uniform sampler2D map; uniform float soft,far,alpha; uniform vec3 air;
  void main(){ vec4 c=texture2D(map,vUv,soft); c.rgb=mix(c.rgb*shade,air*c.a,far); gl_FragColor=c*alpha; }`;

  const WOOD_V = `attribute vec2 position; uniform vec3 root; uniform vec2 drift; uniform vec4 box; varying vec2 vUv; ${WIND}
  void main(){ vUv=position; vec2 p=box.xy+position*box.zw; gl_Position=place(p+sway(p,root)+mouse*drift); }`;
  const WOOD_F = `varying vec2 vUv; uniform sampler2D map; uniform float soft,far; uniform vec3 air;
  void main(){ vec4 c=texture2D(map,vUv,soft); gl_FragColor=vec4(mix(c.rgb,air*c.a,far),c.a); }`;

  // A petal's whole fall comes from its number and the time. It turns in 3D and catches the light when it faces it.
  const FALL_V = `attribute vec2 position,uv; attribute vec4 seed; uniform float near; varying vec2 vUv; varying float light, fade; ${WIND}
  void main(){ float speed=mix(.028,.05,seed.z)*mix(1.,1.7,near), life=fract(t*speed+seed.x), s=seed.w*mix(1.,2.5,near);
  vec2 p=vec2(mix(180.,1240.,seed.y)-life*430.,mix(-50.,size.y+50.,life)); p.x+=sin(t*.6+seed.z*50.)*24.+sin(life*19.+seed.x*30.)*17.; p+=mouse*mix(-9.,-26.,near);
  float a=t*(.7+seed.z)+seed.x*60., b=t*(.9+seed.y*.8)+seed.z*40., g=sin(t*.5+seed.y*20.)*.8+seed.x*6.;
  vec2 q=position*s; q.x*=cos(a); q.y*=.35+.65*abs(cos(b)); q=mat2(cos(g),sin(g),-sin(g),cos(g))*q;
  light=.74+.42*abs(cos(a)*cos(b)); fade=smoothstep(0.,.06,life)*smoothstep(1.,.9,life)*smoothstep(.3,.9,open);
  vUv=(vec2(2.,1.)+vec2(uv.x,1.-uv.y))/vec2(${COLS}.,${ROWS}.); gl_Position=place(p+q); }`;
  const FALL_F = `varying vec2 vUv; varying float light, fade; uniform sampler2D map; uniform float soft; uniform vec4 calm; uniform vec2 size; uniform float px;
  void main(){ vec4 c=texture2D(map,vUv,soft); c.rgb*=light; float k=1.; if(calm.z>0.){ vec2 p=vec2(gl_FragCoord.x,size.y*px-gl_FragCoord.y)/px; vec2 d=abs(p-calm.xy)-calm.zw; k=mix(0.,1.,smoothstep(-6.,10.,max(d.x,d.y))); } gl_FragColor=c*fade*k; }`;

  const BLUR = `varying vec2 uv; uniform sampler2D map; uniform vec2 step1;
  void main(){ vec4 c=texture2D(map,uv)*.1964; c+=(texture2D(map,uv+step1*1.411)+texture2D(map,uv-step1*1.411))*.2969; c+=(texture2D(map,uv+step1*3.294)+texture2D(map,uv-step1*3.294))*.0945; c+=(texture2D(map,uv+step1*5.176)+texture2D(map,uv-step1*5.176))*.0104; gl_FragColor=c; }`;

  // The glass: the blurred scene, bent at the rim, a tint for the text, and light that runs along the edge.
  const GLASS = `varying vec2 uv; uniform sampler2D scene, mist; uniform vec2 size, mouse; uniform vec4 top, body; uniform vec3 card; uniform float day, t, foot;
  float box(vec2 p, vec4 b){ vec2 d=abs(p-b.xy)-b.zw+12.; return length(max(d,0.))+min(max(d.x,d.y),0.)-12.; }
  void main(){ vec2 p=vec2(uv.x,1.-uv.y)*size; vec3 c=texture2D(scene,uv).rgb; float shadow=0.;
  for(int i=0;i<2;i++){ float d=box(p,i==0?top:body); shadow=max(shadow,exp(-max(d-1.,0.)/13.)*step(0.,d)); }
  c*=1.-shadow*mix(.42,.13,day);
  for(int i=0;i<2;i++){ vec4 b=i==0?top:body; float d=box(p,b); if(d<1.){ float rim=smoothstep(-15.,0.,d); vec2 n=vec2(0.); if(rim>0.){ vec2 q=abs(p-b.xy)-b.zw+12., s=sign(p-b.xy); n=s*(max(q.x,q.y)>0.?normalize(max(q,0.)+1e-5):(q.x>q.y?vec2(1.,0.):vec2(0.,1.))); } vec2 bend=vec2(n.x,-n.y)*rim*rim*-6.5/size;
    vec3 fog=texture2D(mist,uv+bend*1.6).rgb; float tint=mix(.74,.72,day);
    vec3 g=mix(fog*mix(1.12,1.,day),card,tint);
    if(i==0){ float clear=smoothstep(.36,.66,(p.x-b.x+b.z)/(2.*b.z))*(1.-smoothstep(foot-1.,foot+1.,p.y));
      if(clear>0.){ vec3 bent=vec3(texture2D(scene,uv+bend*1.12).r,texture2D(scene,uv+bend).g,texture2D(scene,uv+bend*.88).b); g=mix(g,mix(bent,card,.06),clear); } }
    vec2 L=normalize(vec2(-.5,-1.)+mouse*.35); float e=smoothstep(-1.7,-.7,d), k=pow(max(dot(n,L),0.),1.6)*.36+pow(max(dot(n,-L),0.),2.5)*.16+.08;
    g+=e*k*mix(1.,.6,day)+smoothstep(-9.,0.,d)*.035; if(day>.5) g-=e*.05;
    c=mix(c,g,smoothstep(.6,-.6,d)); } }
  c+=(fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; gl_FragColor=vec4(c,1.); }`;

  // Colours of the page's theme. The two that it doesn't have, for the night sky, are worked out from its glow.
  function palette(style, glowName) {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = v => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return Array.from(c.getImageData(0, 0, 1, 1).data).slice(0, 3).map(x => x / 255); };
    const mixed = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), text = a => `rgb(${a.map(v => Math.round(v * 255))})`;
    const glow = rgb(glowName), back = rgb(style.getPropertyValue('--v-back')), card = rgb(style.getPropertyValue('--v-card')), day = back[0] + back[1] + back[2] > 1.5 ? 1 : 0;
    const [r, g, b] = glow, M = Math.max(r, g, b), d = M - Math.min(r, g, b), hue = !d ? 15 : 60 * (M === r ? (g - b) / d + 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4), rich = Math.min(1, d * 6), blue = hue > 185 && hue < 250;   // almost grey stays grey, and a blue tree stands under a blue sky
    const turned = (by, s, l) => rgb(`hsl(${(hue + by + 720) % 360} ${s * rich}% ${l}%)`), plum = turned(blue ? 26 : -42, 48, 48), night = turned(blue ? 8 : -118, 46, 42), strong = turned(-2, 84, 56), deep = turned(-10, 72, 26);
    return { glow, back, card, day, plum, night, mixed,
      tones: [mixed(glow, deep, .62), mixed(strong, turned(-4, 78, 49), .25), mixed(strong, turned(6, 100, 70), .62), mixed(glow, turned(14, 100, 90), .86)].map(text),
      bark: [mixed(rgb('#1d0d0c'), glow, .05), mixed(rgb('#4a2419'), glow, .16), mixed(rgb('#b06a48'), glow, .4)].map(text) };
  }

  async function build({ W, H, px, mouse, mesh, texture, target, rest }, panes, glowName, style) {
    const { glow, back, card, day, plum, night, mixed, tones, bark } = palette(style, glowName);
    const V = o => { for (const k in o) o[k] = { value: o[k] }; return o; }, shared = V({ t: 0, size: [W, H], mouse, open: 1 });
    const drawn = await sheet(tones, rest), atlas = texture(drawn), far = [], middle = [], front = [];
    const QUAD = { position: { size: 2, data: [-1, -1, 1, -1, -1, 1, 1, 1] }, uv: { size: 2, data: [0, 1, 1, 1, 0, 0, 1, 0] }, index: [0, 1, 2, 2, 1, 3] };
    const whole = (fragment, values) => mesh(FULL, fragment, { ...shared, ...values }, { position: { size: 2, data: [-1, -1, 3, -1, -1, 3] }, index: [0, 1, 2], blend: false });

    function branch(into, { limbs, seats }, { root, size, soft = 0, dim = 0, drift }) {
      const all = limbs.flat(), low = i => Math.min(...all.map(p => p[i])) - 14, high = i => Math.max(...all.map(p => p[i])) + 14, x0 = low(0), y0 = low(1), w = high(0) - x0, h = high(1) - y0;
      const nx = 28, ny = 12, grid = [], index = [];
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { grid.push(i / nx, j / ny); if (i < nx && j < ny) { const a = j * (nx + 1) + i; index.push(a, a + 1, a + nx + 1, a + nx + 1, a + 1, a + nx + 2); } }
      const share = { ...shared, ...V({ root, drift, soft, far: dim, alpha: 1, air: mixed(mixed(night, plum, .5), back, day ? .75 : .5) }) };
      into.push(mesh(WOOD_V, WOOD_F, { ...share, ...V({ map: texture(wood(limbs.map(l => l.map(([x, y, k]) => [x - x0, y - y0, k])), w, h, dim ? .75 : 1.5, bark)), box: [x0, y0, w, h] }) }, { position: { size: 2, data: grid }, index }));
      const r = random(seats.length), seat = [], look = [];
      for (const [x, y, s] of seats.slice().sort((p, q) => p[2] - q[2])) { seat.push(x, y, s * size, r() * 6.283); look.push(s < .7 ? 4 + (r() < .4) : Math.floor(r() * 4), .66 + (s - .6) * .62 + r() * .1, Math.min(1, Math.hypot(x - root[0], y - root[1]) / 900 + r() * .12), 0); }
      into.push(mesh(BLOOM_V, BLOOM_F, { ...share, ...V({ map: atlas }) }, { ...QUAD, seat: { size: 4, data: seat, each: true }, look: { size: 4, data: look, each: true }, copies: seats.length }));
    }
    const calm = { value: [0, 0, 0, 0] }, none = { value: [0, 0, 0, 0] };
    const falling = (n, seed, near, soft, low, high) => { const r = random(seed), d = []; for (let i = 0; i < n; i++) d.push(r(), r(), r(), low + (high - low) * r()); return mesh(FALL_V, FALL_F, { ...shared, ...V({ map: atlas, soft, near, px }), calm: near ? calm : none }, { ...QUAD, seed: { size: 4, data: d, each: true }, copies: n }); };

    far.push(whole(SKY, V({ back, glow, plum, night, day })));
    await rest(); branch(far, grow(31, -30, H * .33, .1, 13, 17, { lift: -.004, rich: 1.1 }), { root: [-30, H * .33, .5], size: 25, soft: 1.7, dim: .6, drift: [-3, -2] });
    await rest(); branch(far, grow(12, W + 40, H * .74, 3.35, 12, 15, { lift: .006, rich: 1.1 }), { root: [W + 40, H * .74, .5], size: 27, soft: 1.4, dim: .52, drift: [-4, -3] });
    far.push(falling(26, 3, 0, .6, 9, 13));
    await rest(); branch(middle, grow(8, -26, H - 18, -.16, 13, 11, { lift: -.02 }), { root: [-26, H - 18, .8], size: 21, drift: [-7, -5] });
    await rest(); branch(middle, grow(40, W + 30, 22, 2.98, 17, 17, { lift: .004, twigs: .85 }), { root: [W + 30, 22, .8], size: 22, drift: [-8, -5] });
    middle.push(falling(38, 9, 0, 0, 11, 17));
    await rest();
    if (W > 760) branch(front, grow(5, 372, -22, .62, 5, 3, { lift: -.04, twigs: .7, rich: .8 }), { root: [372, -22, 9], size: 25, soft: .3, drift: [-16, -9] });
    front.push(falling(9, 21, 1, .9, 11, 14));

    const away = target(W / 2, H / 2), scene = target(W * px, H * px), a = target(W / 4, H / 4), b = target(W / 4, H / 4), step1 = { value: [0, 0] }, from = { value: null };
    const top = { value: [0, 0, 1, 1] }, body = { value: [0, 0, 1, 1] }, foot = { value: 0 };
    const copy = whole(COPY, V({ map: away.texture })), blur = whole(BLUR, { map: from, step1 }), glass = whole(GLASS, { ...V({ scene: scene.texture, mist: a.texture, card, day }), top, body, foot });
    const measure = () => {   // offsets, as the panel is scaled while it opens
      const at = e => [e.offsetLeft + e.offsetWidth / 2, e.offsetTop + e.offsetHeight / 2, e.offsetWidth / 2, e.offsetHeight / 2];
      top.value = at(panes.top); body.value = calm.value = at(panes.body); foot.value = panes.top.offsetTop + panes.foot.offsetTop;
    };
    let count = 0;
    // Far away things are soft and slow: they are drawn small, and only every third time.
    function draw(t, open, all) {
      shared.t.value = t + 40; shared.open.value = open;
      if (all || count % 3 === 0) for (const m of far) m(away);
      copy(scene); for (const m of middle) m(scene);
      if (all || count % 2 === 0) { from.value = scene.texture; for (const wide of [3.2, 6.1]) { step1.value[0] = wide / W; step1.value[1] = 0; blur(b); from.value = b.texture; step1.value[0] = 0; step1.value[1] = wide / H; blur(a); from.value = a.texture; } }
      count++; glass(null); for (const m of front) m(null);
    }
    measure();
    return { draw, measure };
  }

  return { start: (box, panes, { glow, ...rest }) => Stage.run(box, { ...rest, watch: [panes.top, panes.body], build: s => build(s, panes, glow(), getComputedStyle(box)) }) };
})();
