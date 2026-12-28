import { LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Texture, Vector2, Vector3, Vector4, WebGLRenderer } from "three";

const DROPS = 14;
/** Seconds until a ripple has died away. */
const LIFE = 2.2;

const FACES = 4;

const VERTEX = /* glsl */ `
  varying vec2 at;
  void main() {
    at = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Each drop is a ring that grows and fades. It bends the photo and catches some light:
// only ever lighter, so dark words over it stay readable.
// The colours are the file's own, untouched, so the photo looks the same with and without the canvas.
const FRAGMENT = /* glsl */ `
  uniform sampler2D photo;
  uniform vec2 share;
  uniform vec2 corner;
  uniform float aspect;
  uniform float photoAspect;
  uniform vec3 faces[${FACES}];
  uniform vec4 drops[${DROPS}];
  varying vec2 at;

  void main() {
    vec2 bend = vec2(0.0);
    float light = 0.0;
    for (int i = 0; i < ${DROPS}; i++) {
      vec4 drop = drops[i];
      if (drop.w <= 0.0) continue;
      vec2 away = (at - drop.xy) * vec2(aspect, 1.0);
      float far = length(away);
      float ring = (far - drop.z * 0.38) * 42.0;
      float wave = sin(ring) * exp(-ring * ring * 0.035) * exp(-drop.z * 1.6) * drop.w;
      bend += away / max(far, 0.0001) * wave;
      light += wave;
    }
    float moves = 1.0; // a face stays still
    for (int i = 0; i < ${FACES}; i++) {
      float off = length((corner + at * share - faces[i].xy) * vec2(photoAspect, 1.0));
      moves *= smoothstep(faces[i].z, faces[i].z * 1.4 + 0.0001, off);
    }
    bend *= moves;
    light *= moves;
    vec2 from = corner + (at - bend * vec2(1.0 / aspect, 1.0) * 0.028) * share;
    gl_FragColor = vec4(texture2D(photo, clamp(from, 0.0, 1.0)).rgb + max(light, 0.0) * 0.16, 1.0);
  }
`;

export type Water = { drop: (x: number, y: number, strength: number) => void; dry: () => void };

/** The same crop as `object-fit: cover` with this `object-position`: which share of the photo shows, and from where. */
function crop(img: HTMLImageElement, box: number) {
  const photo = img.naturalWidth / img.naturalHeight;
  const share = box > photo ? { x: 1, y: photo / box } : { x: box / photo, y: 1 };
  const [x = 50, y = 50] = getComputedStyle(img).objectPosition.split(" ").map(parseFloat);
  return { share, corner: { x: (1 - share.x) * (x / 100), y: (1 - share.y) * (1 - y / 100) } }; // WebGL counts from the bottom
}

/** Three.js: a sheet of water over one photo. It draws only while something ripples, then hides again. */
export async function pour(picture: HTMLElement): Promise<Water> {
  const img = picture.querySelector("img")!;
  await img.decode();

  const renderer = new WebGLRenderer({ powerPreference: "low-power" });
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.removeProperty("display"); // Three sets it, and it would beat `hidden`
  canvas.hidden = true;
  picture.append(canvas);

  const texture = new Texture(img);
  Object.assign(texture, { minFilter: LinearFilter, generateMipmaps: false, needsUpdate: true });
  const drops = Array.from({ length: DROPS }, () => new Vector4(0, 0, LIFE, 0));
  const marked = JSON.parse(picture.dataset.faces ?? "[]") as [number, number, number][];
  const faces = Array.from({ length: FACES }, (_, i) => {
    const [x, y, radius] = marked[i] ?? [-9, -9, 0];
    return new Vector3(x, 1 - y, radius);
  });
  const uniforms = { faces: { value: faces }, photoAspect: { value: img.naturalWidth / img.naturalHeight }, photo: { value: texture }, share: { value: new Vector2(1, 1) }, corner: { value: new Vector2() }, aspect: { value: 1 }, drops: { value: drops } };
  const material = new ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, depthTest: false });
  const sheet = new PlaneGeometry(2, 2);
  const scene = new Scene().add(new Mesh(sheet, material));
  const camera = new OrthographicCamera();

  const fit = () => {
    const { clientWidth: width, clientHeight: height } = picture;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(width, height, false);
    const { share, corner } = crop(img, width / height);
    uniforms.share.value.set(share.x, share.y);
    uniforms.corner.value.set(corner.x, corner.y);
    uniforms.aspect.value = width / height;
  };
  const resized = new ResizeObserver(fit);
  resized.observe(picture);
  fit();

  let frame = 0;
  let before = 0;
  let next = 0;
  const draw = (now: number) => {
    const passed = Math.max(now - before, 0) / 1000; // real time: on a slow computer a ripple has fewer frames, never a longer life
    before = now;
    let rippling = false;
    for (const drop of drops) {
      drop.z += passed;
      if (drop.z >= LIFE) drop.w = 0;
      else if (drop.w > 0) rippling = true;
    }
    if (rippling) renderer.render(scene, camera);
    canvas.hidden = !rippling;
    frame = rippling ? requestAnimationFrame(draw) : 0;
  };

  return {
    drop(x, y, strength) {
      const box = canvas.parentElement!.getBoundingClientRect();
      const zoom = Number(getComputedStyle(picture).getPropertyValue("--zoom")) || 1;
      const on = (part: number) => (part - 0.5) / zoom + 0.5; // the canvas is zoomed with the photo
      drops[next]!.set(on((x - box.left) / box.width), on(1 - (y - box.top) / box.height), 0, strength);
      next = (next + 1) % DROPS;
      if (!frame) {
        before = performance.now();
        frame = requestAnimationFrame(draw);
      }
    },
    dry() {
      cancelAnimationFrame(frame);
      resized.disconnect();
      sheet.dispose();
      material.dispose();
      texture.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
