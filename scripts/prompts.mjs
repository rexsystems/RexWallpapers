/** Combinatorial prompt pool so each wallpaper is a different mix. */

export const THEMES = [
  { category: 'nature', subjects: [
    'misty pine forest at dawn',
    'volcanic black sand beach under storm clouds',
    'alpine lake reflecting snow peaks',
    'red rock canyon at sunset',
    'bamboo grove after rain',
    'northern lights over frozen tundra',
    'tropical waterfall in dense jungle',
    'lavender fields under purple dusk sky',
  ]},
  { category: 'cyberpunk', subjects: [
    'neon rain-soaked megacity street from rooftop',
    'hover-traffic above glowing skyscrapers at night',
    'alley with holographic ads and wet asphalt',
    'underground tech market with blue neon haze',
    'abandoned industrial zone with magenta lights',
    'futuristic bridge spanning a dark canal city',
  ]},
  { category: 'space', subjects: [
    'ringed planet rising over a barren moon',
    'nebula clouds in deep violet and teal',
    'astronaut silhouette against a binary star',
    'asteroid field near a gas giant',
    'orbital station overlooking Earth at night',
    'comet tail crossing a starfield',
  ]},
  { category: 'abstract', subjects: [
    'fluid metal ribbons twisting through void',
    'geometric crystal lattices catching light',
    'ink bloom patterns in slow motion water',
    'iridescent smoke forming soft shapes',
    'fractured glass planes floating in fog',
    'color fields bleeding into sharp edges',
  ]},
  { category: 'architecture', subjects: [
    'brutalist concrete plaza in golden hour',
    'glass skyscraper canyon from street level',
    'ancient stone temple half buried in sand',
    'minimalist Japanese house with courtyard',
    'gothic cathedral interior with light shafts',
    'cliffside villa overlooking the sea',
  ]},
  { category: 'cars', subjects: [
    'classic muscle car on an empty desert highway',
    'sleek electric supercar in a tunnel of light',
    'vintage rally car on a mountain switchback',
    'rain-covered sports car under streetlamps',
    'off-road truck on a dusty mesa trail',
  ]},
  { category: 'fantasy', subjects: [
    'floating islands with waterfalls into clouds',
    'enchanted forest path lit by glowing fungi',
    'dragon silhouette over a medieval castle',
    'crystal cave with underground lake',
    'ruined city reclaimed by giant roots',
  ]},
  { category: 'ocean', subjects: [
    'storm wave crashing under dramatic sky',
    'calm teal lagoon with coral shallows',
    'underwater kelp forest shafts of light',
    'rocky coastline at blue hour',
    'sailboat silhouette on a moonlit sea',
  ]},
  { category: 'minimal', subjects: [
    'single distant mountain in soft fog',
    'empty concrete platform under overcast sky',
    'lone tree on a snow plain',
    'desert dune ridge with long shadow',
    'still lake with barely visible horizon',
  ]},
  { category: 'surreal', subjects: [
    'staircase dissolving into open sky',
    'giant clock faces floating over a quiet town',
    'rooms opening into endless ocean',
    'mirrors reflecting impossible landscapes',
    'buildings melting into soft sand',
  ]},
]

export const STYLES = [
  'photorealistic wallpaper art',
  'cinematic still, subtle film grain',
  'ultra detailed digital matte painting',
  'clean modern photography look',
  'soft painterly atmosphere',
  'high contrast dramatic lighting',
]

export const LIGHTING = [
  'golden hour warm light',
  'cool blue hour',
  'moody overcast soft light',
  'harsh midday sun with deep shadows',
  'neon glow and wet reflections',
  'volumetric fog and god rays',
  'moonlight and long shadows',
  'stormy dramatic sky light',
]

const COMPOSITIONS_DESKTOP = [
  'ultra-wide landscape scene, horizontal panorama feel',
  'wide environmental vista, subject off-center rule of thirds',
  'expansive horizon with layered depth left to right',
  'cinematic establishing shot, wide framing',
  'broad scenic view suitable for a monitor wallpaper',
]

const COMPOSITIONS_SQUARE = [
  'strong centered focal composition',
  'balanced square frame, subject fills the middle',
  'close atmospheric scene with vertical depth',
  'iconic single-subject frame',
]

export const NEGATIVE =
  'no text, no watermark, no logo, no UI, no frame, no border, no people faces close-up, no deformed anatomy'

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)]
}

/**
 * @param {'desktop'|'square'} aspect
 */
export function buildPrompt(aspect = 'desktop') {
  const theme = pick(THEMES)
  const subject = pick(theme.subjects)
  const style = pick(STYLES)
  const lighting = pick(LIGHTING)
  const composition = pick(aspect === 'square' ? COMPOSITIONS_SQUARE : COMPOSITIONS_DESKTOP)

  const aspectLine =
    aspect === 'square'
      ? 'square composition, bold subject, wallpaper art'
      : 'desktop monitor wallpaper, landscape orientation, wide scenic framing, 16:9 feel'

  const prompt = [
    subject,
    style,
    lighting,
    composition,
    aspectLine,
    'sharp detail, rich color',
    NEGATIVE,
  ].join(', ')

  const slug = subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)

  return {
    prompt,
    category: theme.category,
    slug,
    title: subject.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80),
    aspect,
  }
}

/** Resolve --aspect / OUTPUT_ASPECT into desktop | square | mixed */
export function resolveAspectMode(raw) {
  const v = String(raw || 'mixed').toLowerCase()
  if (v === 'desktop' || v === 'landscape' || v === '16:9') return 'desktop'
  if (v === 'square' || v === '1:1') return 'square'
  return 'mixed'
}

/** Pick concrete aspect for one image given mode. */
export function pickAspect(mode) {
  if (mode === 'desktop') return 'desktop'
  if (mode === 'square') return 'square'
  return Math.random() < 0.55 ? 'desktop' : 'square'
}
