// One spirit of the cherry tree, drawn by the graphics card alone. Its rig:
//   bones    body, head, flower, two arms, each eye, each lid, each brow, jaw, mouth corners
//   weights  how far a bone reaches: the head's fades out towards the belly, the jaw's and the cheeks' around the mouth
// Each bone has a spring of its own. Eyes are quick, the head comes after them, the body last, and the flower swings behind.
const RIG = `precision highp float;
uniform float t,light,look; uniform vec3 col,deep,leaf;
uniform vec3 body;    // yaw, roll, squash
uniform vec3 head;    // yaw, pitch, roll
uniform vec3 bloom;   // swing x, swing z, breath
uniform vec4 arms;    // left and right: raise, reach
uniform vec4 eyes;    // left x y, right x y
uniform vec4 lids;    // upper left, upper right, lower (joy), wide
uniform vec4 brows;   // left raise, right raise, frown, strength
uniform vec4 mouth;   // jaw, round, corners, width
uniform float hop;
mat2 R(float a){ float c=cos(a),s=sin(a); return mat2(c,-s,s,c); }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float smax(float a,float b,float k){ return -smin(-a,-b,k); }
float ell(vec3 p,vec3 r){ float k=length(p/r); return k*(k-1.)/length(p/(r*r)); }

vec3 root(vec3 p){ p.y-=hop; p.y=(p.y+.7)/(1.-body.z)-.7; p.xz*=1.-body.z*.6; p.xz=R(body.x)*p.xz; p.xy=R(body.y)*p.xy; return p; }
vec3 toHead(vec3 p){ float w=smoothstep(-.42,.3,p.y); p.y+=.08; p.xy=R(head.z*w)*p.xy; p.yz=R(-head.y*w)*p.yz; p.xz=R(head.x*w)*p.xz; p.y-=.08; return p; }

float line(float x){ return mouth.z*(x*x-.0012)*mix(9.5,3.2,min(mouth.x*2.,1.))*(1.-.55*mouth.x*(1.-mouth.y)); }
vec3 lips(vec2 q){ float wd=mouth.w*(1.-.16*mouth.y), ax=clamp(q.x/wd,-1.,1.), dome=1.-ax*ax, y=q.y-.075, u=line(q.x)+mouth.y*mouth.x*.05*sqrt(dome)+.0065*sqrt(dome), l=line(q.x)-mouth.x*mix(.125,.072,mouth.y)*pow(dome,mix(.62,.5,mouth.y))-.0065*sqrt(dome);
  return vec3(max(max(y-u,l-y),abs(q.x)-wd),l+.075,wd); }
float skin(vec3 p,vec3 q){ float br=1.+.014*bloom.z; vec3 b=vec3(p.x/br,p.y,p.z/br);
  float d=smin(ell(b-vec3(0,-.23,0),vec3(.61,.47,.55)),ell(q-vec3(0,.2,0),vec3(.47,.49,.45)),.36);
  vec3 f=vec3(abs(p.x),p.yz); d=smin(d,ell(f-vec3(.235,-.645,.15),vec3(.15,.09,.2)),.1);
  float r=step(0.,p.x); vec2 arm=mix(arms.xy,arms.zw,r); vec3 a=vec3(abs(p.x),p.yz); a.xy=R(-.62+arm.x)*(a.xy-vec2(.47,-.13)); d=smin(d,ell(a-vec3(.07+arm.y*.09,0,.12),vec3(.17+arm.y*.08,.082,.098)),.13);
  float cheek=exp(-dot(vec3(abs(q.x)-.235,q.y-.085,q.z-.38),vec3(abs(q.x)-.235,q.y-.085,q.z-.38))*62.), chin=exp(-dot(vec3(q.x,q.y+.1,q.z-.43),vec3(q.x,q.y+.1,q.z-.43))*34.);
  return d-cheek*(.012+max(mouth.z,0.)*.012+lids.z*.02)-chin*mouth.x*.03; }

`;
const SPIRIT_V = `#version 300 es
${RIG} in vec2 a; out vec2 uv;
void main(){ uv=a*.5+.5; gl_Position=vec4(a,0.,1.); }`;
const SPIRIT_F = `#version 300 es
${RIG} in vec2 uv; out vec4 o;
// 1 skin, 2 petal, 3 its heart, 4 leaf, 7 inside of the mouth
vec2 pick(vec2 a,vec2 b){ return b.x<a.x?b:a; }
// An eye is one soft shape on the skin. Its numbers alone take it from an oval over a line to a happy arc.
float eyeShape(vec3 q){ float r=step(0.,q.x),sd=r*2.-1.,shut=mix(lids.x,lids.y,r); vec2 g=mix(eyes.xy,eyes.zw,r),e=vec2(q.x-sd*.168-g.x*.05,q.y-.195-g.y*.04);
  float k=shut*shut*(3.-2.*shut); e.y-=e.x*e.x*mix(5.5,-9.,lids.z)*k-k*mix(-.012,.016,lids.z);
  return length(max(abs(e)-mix(vec2(.0,.025+lids.w*.012),vec2(.043,.0),k),0.))-mix(.048+lids.w*.006,.0125,k); }
vec2 map(vec3 p0){ vec3 p=root(p0),q=toHead(p); float s=skin(p,q); vec2 d=vec2(s,1.);
  if(s<.22&&q.z>0.&&q.y>-.2){ vec3 m=lips(q.xy); float deepth=mix(.02,.17,smoothstep(0.,.35,mouth.x)), hole=max(m.x,-(skin(p,q)+deepth)); if(-hole>d.x-.012&&d.y<1.5){ float c=smax(d.x,-hole,.014); d=vec2(c,skin(p,q)<-.012-.02*smoothstep(.02,.2,mouth.x)&&m.x<.004?7.:1.); }
 }
  vec3 f=q-vec3(.12,.67,.06); if(length(f)<.62){ f.xy=R(.36+bloom.x)*f.xy; f.yz=R(-.5+bloom.y)*f.yz; vec3 g=f; float a=atan(f.z,f.x),n=6.28318/5.; a=mod(a+n*.5,n)-n*.5; float r=length(f.xz); vec3 k=vec3(cos(a)*r,f.y,sin(a)*r); k.y-=r*r*.85; float notch=.055*smoothstep(.05,0.,abs(k.z))*smoothstep(.2,.31,k.x);
    d=pick(d,vec2(ell(k-vec3(.175,0,0),vec3(.175-notch,.026,.12))*.85,2.)); d=pick(d,vec2(ell(g-vec3(0,.04,0),vec3(.052,.042,.052)),3.));
    vec3 l=q-vec3(-.12,.68,0.); l.xy=R(-.6+bloom.x*.6)*l.xy; l.x+=.13; l.y-=l.x*l.x*1.2; d=pick(d,vec2(ell(l,vec3(.18,.02,.075))*.85,4.)); }
  return d; }
vec3 norm(vec3 p){ vec2 e=vec2(.0022,-.0022); return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x); }
void main(){ vec2 s=(uv*2.-1.)*1.2; s.y+=.02; vec3 ro=vec3(s*.86,3.2),rd=normalize(vec3(s*.135,-1.)); float z=2.2,near=1.; vec2 h=vec2(1.); bool hit=false;
  if(abs(s.x)<1.05) for(int i=0;i<80;i++){ h=map(ro+rd*z); near=min(near,h.x); if(h.x<.0012){hit=true;break;} z+=h.x*.8; if(z>4.3)break; }
  vec3 c=vec3(0.); float a=0., hr=length(s*vec2(1.,1.05)-vec2(0.,-.08)), halo=exp(-hr*hr*2.3)*light*.6*smoothstep(1.2,.7,hr); c+=mix(col,deep,.25)*halo; a=halo*.6;
  float shade=exp(-pow(length((s-vec2(0.,-.77))*vec2(1.75+hop*3.,8.)),2.)); a=max(a,shade*(.5-hop*1.5)); c*=1.-shade*.6;
  if(hit){ vec3 p=ro+rd*z,n=norm(p),v=-rd,q=toHead(root(p)),L=normalize(vec3(-.5,.75,.72)); float nv=max(dot(n,v),0.),w=dot(n,L),dif=smoothstep(-.55,1.,w),rim=pow(1.-nv,3.);
    float ao=clamp(.45+map(p+n*.05).x*7.+map(p+n*.14).x*1.6,0.,1.); vec3 H=normalize(L+v),k; float gloss=pow(max(dot(n,H),0.),26.),sky=.5+.5*n.y;
    // Skin: light goes in, turns warm and comes out where it is thin or in half shade.
    vec3 lit=mix(col,vec3(1.),.4),dark=mix(deep,col,.32),through=mix(col,vec3(1.,.5,.55),.45);
    k=mix(dark,lit,dif)*mix(.8,1.05,sky)+through*exp(-w*w*9.)*.1; k=mix(k,k*mix(col,vec3(1.,.75,.8),.4),(1.-ao)*.8)*mix(.62,1.,ao);
    vec3 b=root(p); float core=exp(-dot(b-vec3(0.,-.2,.15),b-vec3(0.,-.2,.15))*4.2); k+=mix(col,vec3(1.,.7,.68),.35)*core*light*.24; k+=mix(col,vec3(1.),.55)*rim*(.32+.4*light)+gloss*.1;
    if(h.y<1.5){ float front=smoothstep(.1,.25,q.z); vec2 ch=vec2(abs(q.x)-.262,q.y-.085-lids.z*.014)/vec2(.078,.05); k=mix(k,mix(col,vec3(1.,.34,.42),.6),exp(-dot(ch,ch))*(.36+lids.z*.3)*front);
      vec3 ink=mix(deep*.2,vec3(.06,.035,.085),.7); float r=step(0.,q.x),sd=r*2.-1.,shut=mix(lids.x,lids.y,r); vec2 g=mix(eyes.xy,eyes.zw,r);
      k=mix(k,ink*(.85+.3*dif),smoothstep(.004,-.004,eyeShape(q))*front);
      vec2 l=vec2(q.x-sd*.168-g.x*.05-g.x*.006+.013,q.y-.228-g.y*.046); k=mix(k,vec3(1.),smoothstep(.0165,.0095,length(l))*(1.-smoothstep(.1,.5,shut))*.95*front);
      vec2 b=vec2(q.x-sd*.172,q.y-.33-mix(brows.x,brows.y,r)*.045); b=R(-sd*(brows.z*.5-.06))*b; b.y+=b.x*b.x*4.; float brow=length(vec2(max(abs(b.x)-.034,0.),b.y))-.0085; k=mix(k,mix(deep,ink,.25),smoothstep(.004,-.004,brow)*smoothstep(.5,1.,brows.w)*.75*front);
      vec3 m=lips(q.xy); k=mix(k,mix(deep*.3,vec3(.25,.05,.12),.5),smoothstep(.006,-.002,m.x)*.75*front); }
    else if(h.y<2.5) k=mix(mix(col,deep,.12),mix(col,vec3(1.),.62),smoothstep(.02,.3,length(q-vec3(.12,.67,.06))))*(.62+.55*dif)*mix(.78,1.,ao)+rim*.25+through*(1.-dif)*.12;
    else if(h.y<3.5) k=mix(vec3(1.,.78,.34),col,.15)*(.55+.55*dif);
    else if(h.y<4.5) k=leaf*(.4+.75*dif)+rim*.14;
    else k=mix(vec3(.34,.07,.15),vec3(.13,.025,.07),smoothstep(-.02,.05,q.y-.02));
    k*=mix(.84,.95,light); c=mix(k,1.-exp(-k*1.9),smoothstep(.55,1.1,max(k.r,max(k.g,k.b)))*.55); a=1.; }
  else a=max(a,smoothstep(.01,0.,near)*.5);
  for(int i=0;i<6;i++){ float f=float(i),w=t*(.7+f*.09)+f*1.047,zz=sin(w); if(hit)continue; float d=length(s-vec2(cos(w)*(.86+.06*sin(f*3.)),-.05+sin(t*1.1+f*2.)*.36)),k=look*(exp(-d*d*2600.)+exp(-d*26.)*.3)*(.55+.45*sin(t*3.+f*4.)); c+=mix(col,vec3(1.,.95,.75),.6)*k; a=max(a,min(k,1.)); }
  c=min(c,1.); o=vec4(hit?c:min(c,vec3(a)),a); }`;

// A pose says only what differs from calm. head: yaw, pitch, roll. eyes: x, y.
const CALM = { yaw: 0, pitch: 0, roll: 0, eyeX: 0, eyeY: 0, lidL: 0, lidR: 0, joy: 0, wide: 0, browL: 0, browR: 0, frown: 0, brows: .5, jaw: 0, round: 0, smile: .5, width: .058, armL: 0, armR: 0, reachL: 0, reachR: 0, lean: 0, light: .7, look: 0, wave: 0, hop: 0, laugh: 0 };
const POSES = {
  calm: {},
  asleep: { pitch: -.3, roll: .16, lidL: 1, lidR: 1, smile: .35, width: .042, brows: .2, light: .22, lean: .05 },
  yawn: { pitch: .3, lidL: 1, lidR: 1, browL: .9, browR: .9, jaw: 1, round: 1, smile: .1, armL: .7, armR: .7, reachL: .4, reachR: .4, light: .45 },
  curious: { yaw: .42, pitch: .08, roll: -.17, eyeX: .8, eyeY: .35, browL: .15, browR: .95, brows: 1, wide: .35, smile: .3, width: .046, look: 1, light: 1 },
  happy: { pitch: .1, roll: .07, lidL: 1, lidR: 1, joy: 1, jaw: .75, smile: 1, width: .088, browL: .6, browR: .6, light: 1, wave: 1, hop: 1, brows: .6 },
  laughing: { pitch: .22, roll: -.08, lidL: 1, lidR: 1, joy: 1, jaw: 1, smile: 1, width: .096, browL: .75, browR: .75, light: 1, armL: .35, armR: .35, laugh: 1 },
  surprised: { pitch: .06, wide: 1, browL: 1.25, browR: 1.25, brows: 1, jaw: .7, round: 1, smile: .1, armL: .5, armR: .5, light: 1 },
  worried: { pitch: -.12, roll: .1, eyeY: -.3, eyeX: -.3, browL: .35, browR: .35, frown: 1, brows: 1, smile: -.75, width: .046, armL: -.15, armR: -.15, light: .55 },
  wink: { yaw: -.16, roll: -.15, lidR: 1, joy: 1, browL: .8, browR: -.15, smile: 1, jaw: .32, width: .08, light: 1 },
};
const QUICK = { eyeX: [.34, .52], eyeY: [.34, .52], lidL: [.5, .42], lidR: [.5, .42], jaw: [.17, .6], round: [.17, .6], smile: [.1, .68], width: [.1, .68], armL: [.08, .72], armR: [.08, .72], reachL: [.08, .72], reachR: [.08, .72], browL: [.22, .62], browR: [.18, .64], yaw: [.075, .74], pitch: [.075, .76], roll: [.06, .78], lean: [.04, .8], light: [.05, .6], look: [.05, .6] };


// Movements that lie over a pose, each on its own layer: they fade in and out, run at the same time and add up.
// `move` gives what is added at a time since the layer began, which starts from rest.
const CLIPS = {
  look: { fade: [.7, .5], move: t => ({ yaw: Math.sin(t * .8) * .34, eyeX: Math.sin(t * .8 + .55) * .5, roll: Math.sin(t * .8 + .3) * -.05 }) },
  wave: { fade: [.32, .42], move: t => ({ armR: 1.12 - Math.cos(t * 11) * .34, reachR: 1.5, roll: Math.sin(t * 5.5) * .05, lean: -.03 }) },
  laugh: { fade: [.2, .45], move: t => ({ pitch: Math.sin(t * 15) * .035, squash: Math.sin(t * 15) * .016, jaw: Math.sin(t * 7.5) * .12, armL: Math.sin(t * 15) * .07, armR: Math.sin(t * 15) * .07 }) },
};
const HOPS = 3.3, ease = x => x * x * (3 - 2 * x);

// The rig without its picture: poses in, numbers for every bone out. 60 steps a second.
function rigOf(pose, seed = 0) {
  const now = { ...CALM, ...pose }, speed = {}, layers = {}, swing = [0, 0], swung = [0, 0], mouse = [0, 0], extra = {};
  let t = 0, blink = 2 + seed, body = 0, glance = [0, 0], until = 0, air = 0, high = 0, out = now;
  for (const name in CLIPS) layers[name] = { at: 0, clock: 0 };
  function step() {
    t += 1 / 60;
    const want = { ...CALM, ...pose }, awake = want.lidL < .9 || want.lidR < .9;
    if (t > until) { until = t + .7 + Math.random() * 2.2; glance = awake && Math.random() < .6 ? [(Math.random() - .5) * .5, (Math.random() - .5) * .3] : [0, 0]; }
    if (awake) { want.eyeX += glance[0] + mouse[0] * .7; want.eyeY += glance[1] + mouse[1] * .6; want.yaw += mouse[0] * .3; want.pitch += mouse[1] * .16; }
    if (awake && t > blink) { want.lidL = want.lidR = 1; if (t > blink + .09) blink = t + (Math.random() < .18 ? .16 : 2 + Math.random() * 3.5); }
    // The pose: springs, so a new one starts from where each bone is and as fast as it is going.
    for (const k in CALM) { const [pull, keep] = QUICK[k] || [.14, .66]; speed[k] = ((speed[k] || 0) + (want[k] - now[k]) * pull) * keep; now[k] += speed[k]; }
    // The layers on top of it.
    out = { ...now, squash: 0 };
    for (const name in CLIPS) {
      const l = layers[name], [come, go] = CLIPS[name].fade, on = Math.max(want[name] || 0, t < (extra[name] || 0) ? 1 : 0);
      if (on && !l.at) l.clock = 0;
      l.at = on ? Math.min(1, l.at + 1 / 60 / come) : Math.max(0, l.at - 1 / 60 / go);
      if (!l.at) continue;
      l.clock += 1 / 60;
      const add = CLIPS[name].move(l.clock), w = ease(l.at);
      for (const k in add) out[k] += add[k] * w;
    }
    // A hop ends on the ground, never in the air.
    const hops = want.hop || t < (extra.hop || 0);
    if (air || hops) { air += HOPS / 60; if (air >= Math.PI) { air = hops ? air - Math.PI : 0; } }
    const lift = air ? Math.sin(air) : 0; high = lift * .13;
    out.squash += (air && lift < .35 ? (1 - lift / .35) * .09 : 0) * (air > 0 ? 1 : 0);
    body += (out.yaw * .35 - body) * .05;
    for (const [i, push] of [[0, -(speed.roll * 3) - speed.yaw * 1.6], [1, speed.pitch * 3]]) { swung[i] = (swung[i] + (push - swing[i]) * .05) * .86; swing[i] += swung[i]; }
  }
  return { step, mouse, pose: next => { pose = next; }, play: (name, seconds) => { extra[name] = t + seconds; }, get now() { return { ...out, t, body, high, swing }; } };
}

// One program on the graphics card draws every spirit, into a picture that is then copied to where it belongs: a page may
// have only so many WebGL canvases. `spiritOn(canvas, colours, kind, pose)` gives { draw(t), pose, play }.
// Without a graphics card, or when it stops, the plain brush of flat.js draws the same bones.
let shared, again = 0;   // a card that comes back is found half a minute later
function painter() {
  if (shared || shared === null && performance.now() < again) return shared;
  again = performance.now() + 30000;
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return shared = null;
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, SPIRIT_V], [gl.FRAGMENT_SHADER, SPIRIT_F]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
  gl.linkProgram(p);
  const side = gl.getExtension('KHR_parallel_shader_compile'), at = {};
  let ready = false;
  canvas.addEventListener('webglcontextlost', () => { shared = undefined; });
  const check = () => {   // asking before the driver is done would stop the page
    if (ready) return true;
    if (side && !gl.getProgramParameter(p, side.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('Venclave: no spirits.', gl.getProgramInfoLog(p)); shared = null; return false; }
    gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); const slot = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, 2, gl.FLOAT, false, 0, 0);
    return ready = true;
  };
  return shared = { canvas, gl, check, set: (n, ...v) => gl['uniform' + v.length + 'f'](at[n] ??= gl.getUniformLocation(p, n), ...v) };
}
function spiritOn(canvas, colours, kind, pose) {
  const rig = rigOf(pose, kind), ctx = canvas.getContext('2d'); let last = 0;
  const draw = t => {
    const it = painter(), size = canvas.width; if (it && !it.check() && shared) return false;
    const steps = last ? Math.min(8, Math.max(0, Math.round((t - last) * 60))) : 1; for (let i = 0; i < steps; i++) rig.step(); if (steps || !last) last = last ? last + steps / 60 : t; if (Math.abs(t - last) > .2) last = t;
    const n = rig.now, { body, swing, high: hop } = n, breath = Math.sin(t * 1.7), cut = v => Math.max(0, Math.min(1, v));
    if (!it || !shared) { flatSpirit(ctx, size, n, colours, t); return true; }
    const { gl, set } = it;
    if (it.canvas.height < size) it.canvas.width = it.canvas.height = size;
    gl.viewport(0, 0, size, size); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    set('col', ...colours.col); set('deep', ...colours.deep); set('leaf', ...colours.leaf); set('t', t); set('light', n.light); set('look', n.look); set('hop', hop);
    set('body', body, n.lean + Math.sin(t * .8) * .02, n.squash - breath * .008); set('head', n.yaw - body, n.pitch + breath * .012, n.roll); set('bloom', swing[0] * 1.3 + Math.sin(t * .9) * .014 - hop * .3, swing[1] * 1.3 + Math.sin(t * 1.1) * .012, breath);
    set('arms', n.armL + breath * .03, n.reachL, n.armR + breath * .03, n.reachR); set('eyes', n.eyeX, n.eyeY, n.eyeX, n.eyeY); set('lids', cut(n.lidL), cut(n.lidR), cut(n.joy), n.wide); set('brows', n.browL, n.browR, n.frown, n.brows); set('mouth', Math.max(0, Math.min(1.1, n.jaw)), cut(n.round), n.smile, n.width);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ctx.clearRect(0, 0, size, size); ctx.drawImage(it.canvas, 0, it.canvas.height - size, size, size, 0, 0, size, size);
    return true;
  };
  return { draw, mouse: rig.mouse, pose: rig.pose, play: rig.play, settle: () => { for (let i = 0; i < 240; i++) rig.step(); } };
}
