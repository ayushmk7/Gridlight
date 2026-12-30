// Sun and moon shadows. One light, one texture, two tiles side by side in it:
//   near: a fixed-size window ahead of the camera (fine texels), far: FAR metres round a point LEAD metres ahead of the camera, never beyond the city.
// Neither window changes size with altitude, so nothing jumps on the way up; the shader blends from near to far.
// Windows are cut in light space: a shadow lies on the same light ray as its caster, so however long it is, it is never cut off.
// ctx.sun.shadow.matrix maps world to light-space METRES (right, up, depth), not to 0..1. In custom shaders use three's lighting chunks or getShadowMask(), not getShadow().
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const NEAR = 100, AHEAD = 72, FAR = 1250, LEAD = 600, FAR_EVERY = 3; // metres, metres, metres, metres, frames
const BOX = 2000, STEP = 256, HOLD = 24; // the city: casters this far round the camera go into the tiles, those beyond it into the height field
const THIN = /^(street lamps|signals|props (rack|street|river|escape|scaffold))$/, SMALL = /^props (rack|street|river)$/; // meshes of posts and rods; those too small for the far tile

const glsl = (soft, wide) => `
#if NUM_DIR_LIGHT_SHADOWS > 0
uniform highp sampler2DShadow uShDepth;
uniform vec4 uShNear, uShFar;    // light-space metres -> tile 0..1: scale.xy, offset.zw
uniform vec4 uShTexel;           // metres per texel: near.xy, far.xy
uniform sampler2D uShClouds; uniform vec4 uShCloud; // sunlight through the clouds (one repeating tile); its drift.xy, strength, 1/tile
uniform vec2 uShSoft;            // penumbra radius per metre between caster and receiver (0: hard, four taps), and in the far tile, metres
uniform vec4 uShR, uShV, uShL;   // light axes in the world; uShL.w = depth range in metres; uShR.w turns the taps each frame, so TAA averages many more of them
const mat2 SH_SPIN = mat2(-0.737369, 0.675490, -0.675490, -0.737369); // golden angle: successive taps fill a disc evenly
vec2 shPx = vec2(0.0);           // screen pixel size on the light's plane, set before any branch (derivatives need that)
// Most pixels are plainly lit or shaded: seven fetches agree and that is the answer. Only edges pay for the disc.
float shTile(sampler2D map, vec3 p, vec2 slope, vec4 win, vec2 texel, float tile, float noise, bool simple) {
  float bias = 0.04 + dot(abs(slope), texel) * 1.1, a = 6.2831853 * noise;
  vec2 dir = vec2(cos(a), sin(a)), size = max(texel * 1.3, min(shPx, vec2(4.0))); // never finer than texels or pixels: no stair-steps, no sparkle
  #define SH_UV(q) (((q) * win.xy + win.zw + vec2(tile, 0.0)) * vec2(0.5, 1.0))
  #define SH_TAP(o) texture(uShDepth, vec3(SH_UV(p.xy + (o)), (p.z + dot(slope, o) - bias) / uShL.w))
  ${soft ? `
  if (!simple) {
    float mid = SH_TAP(vec2(0.0)), sum = 0.0, hits = 0.0, all = 0.0, turn = fract(noise * 7.0 + 0.5);
    if (tile < 0.5) {
      for (int i = 0; i < 7; i++) { // what blocks the light, and how far away? It counts only if the sun's disc, seen from here, reaches as far as the tap.
        float r = 0.04 + 1.7 * (float(i) + turn) / 7.0; r *= r * 0.6; vec2 o = dir * r; dir = SH_SPIN * dir;
        float d = p.z + dot(slope, o) - bias - (dot(texture2D(map, SH_UV(p.xy + o)).rg, vec2(255.0 / 256.0, 255.0 / 65536.0)) + 1.0 / 65536.0) * uShL.w;
        if (d > 0.0) { float w = smoothstep(0.7, 1.0, (d * uShSoft.x + size.x) / r); sum += d * w; hits += w; all += 1.0; }
      }
      if (hits > 0.01) size = max(size, vec2(min(sum / hits * uShSoft.x, 1.8)));
    } else { size = max(size, vec2(uShSoft.y)); all = 7.0; } // too coarse to tell: what a tower 150 m off gives
    if ((hits < 0.01 && mid > 0.99) || (all > 6.5 && mid < 0.01)) { // four more on the rim must agree, or leafy shade shows stray dots
      vec2 o = dir * size * 0.85, q = vec2(-o.y, o.x);
      if (abs(0.25 * (SH_TAP(o) + SH_TAP(-o) + SH_TAP(q) + SH_TAP(-q)) - mid) < 0.02) return mid;
    }
    float lit = 0.0;
    for (int i = 0; i < 12; i++) {
      vec2 o = dir * sqrt((float(i) + turn) / 12.0) * size; dir = SH_SPIN * dir;
      lit += SH_TAP(o);
    }
    return lit / 12.0;
  }` : ''}
  vec2 o = dir * size * 0.7, q = vec2(-o.y, o.x); // four taps on a ring
  return 0.25 * (SH_TAP(o) + SH_TAP(-o) + SH_TAP(q) + SH_TAP(-q));
}
// Every point on a light ray has the same light-space x and y, so they say where that ray came through the clouds.
float cloudShade(vec3 p) {
  if (uShCloud.z < 0.01) return 1.0;
  vec3 w = uShR.xyz * p.x + uShV.xyz * p.y;
  w += uShL.xyz * (700.0 - w.y) / uShL.y;
  return mix(1.0, textureLod(uShClouds, (w.xz - uShCloud.xy) * uShCloud.w, 0.0).r, uShCloud.z);
}
float shInside(vec3 p, vec4 win, float band) { // 1 inside the window, easing to 0 at its edge
  vec2 q = abs((p.xy * win.xy + win.zw) * 2.0 - 1.0);
  return 1.0 - smoothstep(1.0 - band, 1.0, max(q.x, q.y));
}
${wide ? `
uniform sampler2D uShTall; uniform vec4 uShTallAt; // under which height a place lies in the shadow of the far city; scale, offset.xy, depth of the shadow matrix
float tallShade(vec3 p, vec3 n, float ahead) { // asked a little towards the light, so that nothing shades itself
  vec3 w = uShR.xyz * p.x + uShV.xyz * p.y + uShL.xyz * (uShTallAt.w - p.z + ahead) + n; vec2 uv = w.xz * uShTallAt.x + uShTallAt.yz;
  return uv == clamp(uv, 0.0, 1.0) ? smoothstep(-2.0, 3.0, w.y - textureLod(uShTall, uv, 0.0).r) : 1.0;
}` : ''}
// n: view-space face normal, any length or sign. It tilts every comparison to the surface, which is what stops acne.
float cityShadow(sampler2D map, float strength, vec3 p, vec3 n) {
  if (strength < 0.02) return 1.0;
  float sky = cloudShade(p);
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uShR.w);
  bool near = shInside(p, uShNear, 0.25) > noise; // the tiles meet in a dither, so every pixel reads just one
  float edge = near ? 1.0 : shInside(p, uShFar, 0.15);
  ${wide ? `vec3 w = n * mat3(viewMatrix); float tall = 1.0, ahead = edge < 1.0 ? 14.0 : ${BOX}.0 / length(uShL.xz);
  if (ahead * uShL.y < 560.0) tall = mix(1.0, tallShade(p, w * (dot(w, uShL.xyz) < 0.0 ? -14.0 : 14.0) / (length(w) + 1e-20), ahead), strength);
  if (edge <= 0.0) return sky * tall;
  vec3` : `if (edge <= 0.0) return sky;
  vec3 w = n * mat3(viewMatrix),`} l = vec3(dot(w, uShR.xyz), dot(w, uShV.xyz), dot(w, uShL.xyz));
  vec2 slope = l.xy * (l.z < 0.0 ? -1.0 : 1.0) / max(abs(l.z), 0.06 * length(l) + 1e-20);
  bool simple = uShSoft.x <= 0.0 || strength < 0.25 || max(shPx.x, shPx.y) > 0.3; // faint (heavy cloud) or so far that the soft edge is a pixel or two
  float s = near ? shTile(map, p, slope, uShNear, uShTexel.xy, 0.0, noise, simple) : shTile(map, p, slope, uShFar, uShTexel.zw, 1.0, noise, simple);
  ${wide ? 's = mix(1.0, s, strength); return (edge < 1.0 ? mix(tall, s, edge) : min(s, tall)) * sky;' : 'return mix(1.0, s, strength * edge) * sky;'}
}
// For leaves and grass, which neither need 20 taps nor suit a tilt by their surface: a few taps on a ring, reach metres wide.
float leafShadow(float strength, vec3 p, float reach) {
  if (strength < 0.02) return 1.0;
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uShR.w);
  bool near = shInside(p, uShNear, 0.25) > noise;
  vec4 win = near ? uShNear : uShFar; vec2 size = max(vec2(reach), (near ? uShTexel.xy : uShTexel.zw) * 1.3);
  #ifndef LEAF_TAPS
    #define LEAF_TAPS 3
  #endif
  float lit = 0.0;
  for (int i = 0; i < LEAF_TAPS; i++) {
    float a = 6.2831853 * (noise + float(i) / float(LEAF_TAPS));
    vec2 o = vec2(cos(a), sin(a)) * size;
    lit += texture(uShDepth, vec3(((p.xy + o) * win.xy + win.zw + vec2(near ? 0.0 : 1.0, 0.0)) * vec2(0.5, 1.0), (p.z - 0.25) / uShL.w));
  }
  return mix(1.0, lit / float(LEAF_TAPS), strength * (near ? 1.0 : shInside(p, uShFar, 0.15))) * cloudShade(p);
}
#endif
`;

export function install(ctx) {
  const { sun, camera, renderer, lightDir: L, uniforms: U } = ctx, O = ctx.origin, wide = !!ctx.quality, shadow = sun.shadow, cam = shadow.camera;
  let px = Math.min(ctx.quality ? 3072 : 1280, renderer.capabilities.maxTextureSize / 2);

  // Colour holds packed depth, the upper two of its four bytes (read as distance, rounded away from the light), the depth texture compares in hardware (4 texels a tap).
  const map = shadow.map = new THREE.WebGLRenderTarget(px * 2, px, { format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const depth = map.depthTexture = new THREE.DepthTexture(px * 2, px, THREE.UnsignedIntType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  depth.clone = () => depth; // three clones uniform values for each material; this one has to stay the live texture
  map.scissor.set(0, 0, px, px);
  renderer.initRenderTarget(map);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  sun.castShadow = true;
  shadow.mapSize.setScalar(px);
  shadow.getFrameExtents().set(2, 1);
  shadow.autoUpdate = false; // needsUpdate is set once a frame, so extra scene passes (AO, mirror) do not redraw it
  shadow.bias = shadow.normalBias = 0;

  // Sunlight through the clouds, drawn by clouds.js.
  const sky = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, minFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  sky.texture.clone = () => sky.texture; sky.texture.isRenderTargetTexture = false; // as with the depth texture: materials must keep this very one
  renderer.initRenderTarget(sky);
  shadow.clouds = { target: sky, info: { x: 0, y: 0, z: 0, w: 1 } };

  // Plain objects: three keeps them by reference in every material (see aerial.js).
  const v4 = () => ({ x: 0, y: 0, z: 0, w: 0 }), near = v4(), far = v4(), texel = v4(), uR = v4(), uV = v4(), uL = v4(), soft = { x: 0, y: 0 };
  const extra = { uShDepth: { value: depth }, uShNear: { value: near }, uShFar: { value: far }, uShTexel: { value: texel },
    uShR: { value: uR }, uShV: { value: uV }, uShL: { value: uL }, uShSoft: { value: soft }, uShClouds: { value: sky.texture }, uShCloud: { value: shadow.clouds.info } };
  shadow.soft = { enabled: true, sun: 0.0065 }; // the sun's disc is 0.0046 in radius; a little more reads better
  const tall = wide && (shadow.tall = tallField(ctx)); if (tall) Object.assign(extra, tall.uniforms);
  shadow.uniforms = extra; // for passes that march through the shadow map (rays.js)
  Object.assign(THREE.UniformsLib.lights, extra);
  for (const s of Object.values(THREE.ShaderLib)) if (s.uniforms.directionalShadowMap) Object.assign(s.uniforms, extra);
  const C = THREE.ShaderChunk, stock = /getShadow\( directionalShadowMap\[ i \].*?vDirectionalShadowCoord\[ i \] \)/g;
  const call = n => `cityShadow( directionalShadowMap[ i ], directionalLightShadow.shadowIntensity, vDirectionalShadowCoord[ i ].xyz, ${n} )`;
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace('float getShadow(', glsl(ctx.quality, wide) + '\nfloat getShadow(');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(stock, `( SH_FACES_LIGHT ? ${call('shFace')} : 0.0 )`)
    .replace('DirectionalLightShadow directionalLightShadow;', `$&
 vec3 shFace = cross( dFdx( geometryPosition ), dFdy( geometryPosition ) );
 shPx = fwidth( vDirectionalShadowCoord[ 0 ].xy ) * 0.6;
 #ifdef DOUBLE_SIDED
  #define SH_FACES_LIGHT true
 #else // turned away from the sun: unlit anyway, so save the lookups. Leaves (two-sided) still need them, light shines through.
  #define SH_FACES_LIGHT ( dot( geometryNormal, directLight.direction ) > 0.0 )
 #endif`);
  C.shadowmask_pars_fragment = C.shadowmask_pars_fragment.replace(stock, call('vec3( 0.0 )').replace('directionalLightShadow.', 'directionalLight.'))
    .replace('DirectionalLightShadow directionalLight;', '$& shPx = fwidth( vDirectionalShadowCoord[ 0 ].xy ) * 0.6;');

  // The box that holds every caster.
  const pad = 25, mid = new THREE.Vector3(0, 287, 0), half = new THREE.Vector3(BOX, 299, BOX);
  const reach = a => Math.abs(a.x) * half.x + Math.abs(a.y) * half.y + Math.abs(a.z) * half.z;

  const R = new THREE.Vector3(), V = new THREE.Vector3(), P = new THREE.Vector3(), F = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const lastL = new THREE.Vector3(), tiles = [new THREE.Vector4(0, 0, 1, 1), new THREE.Vector4(1, 0, 1, 1)];
  const win = [v4(), v4()]; // centre x, y and half size z, w of each tile, light-space metres
  let depthHalf = 1, count = 2, first = 0, age = FAR_EVERY, sided = false;

  const snap = (w, x, y, hx, hy) => { // whole texels only, so edges stay put while the camera moves
    const tx = (2 * hx) / px, ty = (2 * hy) / px;
    w.x = Math.round(x / tx) * tx; w.y = Math.round(y / ty) * ty; w.z = hx; w.w = hy;
  };
  const full = px; shadow.resize = n => { n = Math.min(n, full); if (n === px) return; px = n; map.setSize(px * 2, px); map.scissor.set(0, 0, px, px); shadow.mapSize.setScalar(px); shadow.thin.value = full / px; lastL.set(0, 0, 0); }; // for quality.js
  shadow.getViewportCount = () => count;
  shadow.getViewport = i => tiles[first + i];
  // three calls this as it draws each tile, so the shader's numbers always describe what is in the texture.
  shadow.updateMatrices = (light, i) => {
    i += first;
    shadow.tile = i; // 0 near, 1 far: lets a mesh draw less into the coarse tile
    const w = win[i], eye = mid.dot(L) + depthHalf, or = O.x * R.x + O.z * R.z, ov = O.x * V.x + O.z * V.z; // windows are kept in true coordinates, what the graphics card gets counts from the origin
    cam.position.copy(mid).addScaledVector(L, depthHalf); cam.position.x -= O.x; cam.position.z -= O.z;
    P.copy(cam.position).sub(L);
    cam.lookAt(P);
    cam.updateMatrixWorld();
    const x = w.x - mid.dot(R), y = w.y - mid.dot(V);
    cam.left = x - w.z; cam.right = x + w.z; cam.bottom = y - w.w; cam.top = y + w.w;
    cam.near = 0; cam.far = 2 * depthHalf;
    cam.updateProjectionMatrix();
    shadow.getFrustum().setFromProjectionMatrix(shadow.matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    shadow.matrix.set(R.x, R.y, R.z, 0, V.x, V.y, V.z, 0, -L.x, -L.y, -L.z, eye - O.x * L.x - O.z * L.z, 0, 0, 0, 1);
    for (const [to, w] of [[near, win[0]], [far, win[1]]]) { to.x = 0.5 / w.z; to.y = 0.5 / w.w; to.z = 0.5 - (w.x - or) * to.x; to.w = 0.5 - (w.y - ov) * to.y; } // both: the origin may have moved since the far one was drawn
    if (tall) tall.place(shadow.matrix.elements[14]);
    if (i) { texel.z = (2 * w.z) / px; texel.w = (2 * w.w) / px; } else { texel.x = (2 * w.z) / px; texel.y = (2 * w.w) / px; }
    Object.assign(uR, { x: R.x, y: R.y, z: R.z }); Object.assign(uV, { x: V.x, y: V.y, z: V.z });
    uL.x = L.x; uL.y = L.y; uL.z = L.z; uL.w = cam.far;
  };

  // Posts and rods grow by half a texel to each side as they are drawn into the map: anything narrower than a texel would come out in pieces.
  shadow.thin = { value: 1 }; // the switch
  const thicken = o => {
    const from = o.customDepthMaterial, m = o.customDepthMaterial = from.clone(); // others share it
    m.onBeforeCompile = (s, r) => {
      from.onBeforeCompile(s, r); s.uniforms.uShThin = shadow.thin;
      const n = s.vertexShader.includes('N = normal') ? 'N' : 'normal'; // streetlife.js turns normals along with its parts
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uShThin;').replace('#include <project_vertex>', `$&
        if (transformed != vec3(0.0)) { vec2 side = (mat3(modelViewMatrix) * mat3(instanceMatrix) * ${n}).xy; gl_Position.xy += side / max(length(side), 0.3) * uShThin / ${full}.0; }`);
    };
    m.customProgramCacheKey = () => from.customProgramCacheKey() + ' thin';
    if (!SMALL.test(o.name)) return;
    let n = 0;
    o.onBeforeShadow = () => { n = o.count; if (shadow.tile) o.count = 0; };
    o.onAfterShadow = () => { o.count = n; };
  };

  ctx.onUpdate(() => {
    uR.w = ctx.taa?.enabled ? (uR.w + 0.618034) % 1 : 0;
    if (!sided) { // draw the lit faces: tier boxes have no underside, so back faces alone would leak light
      sided = true;
      ctx.scene.traverse(o => { if (o.castShadow && o.material) for (const m of [o.material].flat()) m.shadowSide ??= m.side; if (ctx.quality && THIN.test(o.name) && o.customDepthMaterial) thicken(o); });
    }
    let moved = false, floor = 30;
    { const x = Math.round(camera.position.x / STEP) * STEP, z = Math.round(camera.position.z / STEP) * STEP; moved = x !== mid.x || z !== mid.z; mid.x = x; mid.z = z; floor += ctx.terrainY(camera.position.x, camera.position.z); }
    sun.target.position.copy(mid);
    sun.position.copy(mid).addScaledVector(L, 1800);
    const cover = THREE.MathUtils.smoothstep(U.uCloud.value, 0.2, 1); // full overcast: no shadow, no cost
    const low = 1 - THREE.MathUtils.smoothstep(L.y, 0.1, 0.5), haze = Math.min(1, U.uCloud.value + U.uRain.value + U.uSnowfall.value); // a bright rim round the sun
    soft.x = shadow.soft.enabled ? shadow.soft.sun * (1 + 0.8 * low + haze) : 0; soft.y = Math.min(soft.x * 150, 1.8);
    shadow.intensity = Math.max(0, (1 - cover) * (1 - 0.7 * U.uNight.value) * 1.08 - 0.08); // the last few per cent under a closed deck are 70 draws that nobody sees

    R.crossVectors(UP, L).normalize();
    V.crossVectors(L, R);
    depthHalf = reach(L) + pad;
    // Near: around the point the camera looks at, about a block ahead, but not below the lower floors.
    camera.getWorldDirection(F);
    P.copy(camera.position).addScaledVector(F, AHEAD);
    P.y = Math.max(P.y, floor);
    const flat = Math.abs(L.y), up = Math.hypot(L.x, L.z);
    const nx = P.dot(R), ny = P.dot(V);
    // The far tile changes when cars or the camera move, by next to nothing in FAR_EVERY frames: it moves only when it is drawn.
    let all = ++age >= FAR_EVERY || moved || !lastL.equals(L);
    // Far: slightly larger than the city, so that the edge fade falls outside it, or else as much as fits ahead of the camera.
    const w = win[1], er = reach(R) / 0.92, ev = reach(V) / 0.92;
    P.copy(camera.position).addScaledVector(F, LEAD); P.y = Math.max(P.y, floor);
    const hr = Math.min(er, FAR), hv = Math.min(ev, FAR * flat + half.y * up), cr = mid.dot(R), cv = mid.dot(V);
    const x = cr + THREE.MathUtils.clamp(P.dot(R) - cr, hr - er, er - hr), y = cv + THREE.MathUtils.clamp(P.dot(V) - cv, hv - ev, ev - hv);
    if (all && !moved && age < HOLD && lastL.equals(L) && Math.max(Math.abs(x - w.x), Math.abs(y - w.y)) < 48) all = false; // the window still fits: its walls do not move
    if (all) snap(w, x, y, hr, hv);
    first = all && !moved && lastL.equals(L) ? 1 : 0; // the far tile in a frame of its own: the near one stays as it was for that frame, window and all. Not when light or box have changed, both tiles hang on those
    if (!first) snap(win[0], nx, ny, NEAR, NEAR * flat + 45 * up);

    if (all) { age = 0; lastL.copy(L); }
    count = all && !first ? 2 : 1;
    map.scissorTest = count === 1; map.scissor.x = first * px; // clear only the tile that is drawn
    shadow.needsUpdate = shadow.intensity >= 0.02; if (!shadow.needsUpdate) lastL.set(0, 0, 0); // not drawn: both tiles when it comes back
    shadow.broad = all && shadow.needsUpdate ? moved ? 2 : 1 : 0; // the far tile is drawn, 2: because the box has moved. For reflection.js
    if (tall && shadow.needsUpdate) tall.update(L);
  });
}

// The city beyond the tiles: the skyline meshes drawn from above as heights, then swept along the light. A texel holds the height under which that place is in shadow.
// Drawn again when the camera has gone 2 km or more skyline has come in, swept again when the light turns. Otherwise it costs one fetch a pixel.
function tallField(ctx) {
  const { renderer, camera } = ctx, MOST = 128, SIZE = 2048, HALF = 8192, O = ctx.origin, at = { x: 0.5 / HALF, y: 0, z: 0, w: 0 }, mid = new THREE.Vector2(1e9, 0), next = new THREE.Vector2(), was = new THREE.Vector3(), clear = new THREE.Color();
  const target = depthBuffer => new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer }), tops = target(true), spare = target(false), map = target(false);
  map.texture.clone = () => map.texture; map.texture.isRenderTargetTexture = false; renderer.initRenderTarget(map);
  const plain = o => new THREE.ShaderMaterial({ side: THREE.DoubleSide, toneMapped: false, blending: THREE.NoBlending, ...o });
  const draw = plain({ uniforms: { uMid: { value: next } }, vertexShader: `uniform vec2 uMid; varying float vY; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = vec4((w.xz - uMid) / ${HALF}.0, 0.5 - w.y / 1000.0, 1.0); }`, fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(vY); }' });
  const step = { value: new THREE.Vector3() }, from = { value: null }, sweep = new FullScreenQuad(plain({ depthTest: false, depthWrite: false, uniforms: { uFrom: from, uStep: step }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'varying vec2 vUv; uniform sampler2D uFrom; uniform vec3 uStep; void main() { vec2 q = vUv + uStep.xy; float h = texture2D(uFrom, vUv).r; if (q == clamp(q, 0.0, 1.0)) h = max(h, texture2D(uFrom, q).r - uStep.z); gl_FragColor = vec4(h); }' }));
  const scene = new THREE.Scene(), eye = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, 3000); eye.rotation.x = -Math.PI / 2; let had = -1, age = 0, todo = null, rest = null, ready = false, mesh = null;
  const into = f => { const a = renderer.getClearAlpha(), auto = renderer.autoClear, old = renderer.getRenderTarget(); renderer.getClearColor(clear); renderer.setClearColor(0, 0); f(); renderer.setClearColor(clear, a); renderer.autoClear = auto; renderer.setRenderTarget(old); };
  return {
    uniforms: { uShTall: { value: map.texture }, uShTallAt: { value: at } }, enabled: true,
    place(depth) { at.w = depth; at.y = this.enabled ? 0.5 - (mid.x - O.x) * at.x : -1e6; at.z = 0.5 - (mid.y - O.z) * at.x; },
    update(L) {
      age++; const P = camera.position, go = Math.max(Math.abs(P.x - mid.x), Math.abs(P.z - mid.y)) > 2048;
      if (!rest && !ready) {
        const far = ctx.world.far, set = far?.version; if (!far?.pieces.length) return; if (!mesh) { mesh = scene.add(far.mesh(draw, 'tall field', 1 / 8, [0, 0, 0], (p, shadow, out) => { if (!todo?.has(p)) return false; out.start = p.ends[3]; out.count = p.ends[8] - p.ends[3]; })); return; } // arena.js; it gets its place with the next frame
        if (go || had !== set && age > 20) { had = set; next.copy(mid); if (go) next.set(Math.round(P.x / 1024) * 1024, Math.round(P.z / 1024) * 1024); rest = far.pieces.flatMap(p => p.parts).filter(p => !p.low); into(() => { renderer.setRenderTarget(tops); renderer.clear(); }); }
      }
      if (rest) { // MOST cells a frame, only what is over 15 m; the old field serves until the new one is whole
        todo = new Set(rest.splice(0, MOST)); eye.position.set(next.x - O.x, 1500, next.y - O.z); /* each frame: the origin may move in between */ into(() => { renderer.autoClear = false; renderer.setRenderTarget(tops); renderer.render(scene, eye); });
        if (!rest.length) { rest = null; ready = true; }
        return;
      }
      if (!ready && (was.equals(L) || age < 3 || mid.x === 1e9)) return; ready = false; age = 0; was.copy(L); mid.copy(next);
      const flat = Math.hypot(L.x, L.z), M = 2 * HALF / SIZE, n = Math.max(1, Math.ceil(Math.log2(560 * flat / L.y / M))); let a = tops;
      into(() => { for (let i = 0; i < n; i++) { const b = (n - i) % 2 ? map : spare, d = M * 2 ** i; from.value = a.texture; step.value.set(L.x / flat * d * at.x, L.z / flat * d * at.x, d * L.y / flat); renderer.setRenderTarget(b); sweep.render(renderer); a = b; } });
    },
  };
}
