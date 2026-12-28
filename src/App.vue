<script setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

const wallpapers = shallowRef([])
const liveResults = shallowRef([])
const loading = ref(true)
const loadingShard = ref(false)
const searchingCatalog = ref(false)
const liveMode = ref(false)
const liveLoading = ref(false)
const livePage = ref(1)
const liveHasMore = ref(false)
const error = ref('')
const query = ref('')
const visibleCount = ref(36)
const selected = ref(null)
const dialog = ref(false)
const snack = ref(false)
const snackText = ref('')
const favorites = ref(new Set(JSON.parse(localStorage.getItem('wp-favs') || '[]')))
const brokenIds = ref(new Set())
const showFavsOnly = ref(false)
const hideAi = ref(false)
const showNsfw = ref(localStorage.getItem('wp-nsfw') === '1')
const cleanShardCount = ref(7)

const catalogShards = ref([])
const shardOrder = ref([])
const loadedShardIndices = ref(new Set())
const nextOrderPos = ref(0)
const catalogTotal = ref(0)
const localTotal = ref(0)

const PAGE = 36

function isAi(item) {
  return item.ai !== false
}

function shuffleArray(arr) {
  const copy = arr.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

function buildRandomShardOrder(count, cleanCap = 7) {
  // Shuffle clean zero-429 shards first (Wallhaven, NASA, Wikimedia, Unsplash, CMA, NGA, Smithsonian), then the rest.
  const cleanCount = Math.min(cleanCap, count)
  const clean = shuffleArray(Array.from({ length: cleanCount }, (_, i) => i))
  const rest = shuffleArray(Array.from({ length: Math.max(0, count - cleanCount) }, (_, i) => i + cleanCount))
  return clean.concat(rest)
}

const hasActiveFilters = computed(
  () => Boolean(query.value.trim()) || showFavsOnly.value || hideAi.value
)

const totalAvailable = computed(() => localTotal.value + catalogTotal.value)

function hydrateRow(row, shardIdx, rowIdx) {
  if (Array.isArray(row)) {
    const [title, src, thumb, category, source] = row
    const id = `s${shardIdx}-${rowIdx}`
    return {
      id,
      file: `${id}.jpg`,
      src,
      thumb: thumb || src,
      title: title || id,
      category: category || 'general',
      source: source || 'external',
      ai: false,
    }
  }
  return row
}

async function loadNextShard({ randomizeInsert = true } = {}) {
  if (loadingShard.value) return false
  while (
    nextOrderPos.value < shardOrder.value.length &&
    loadedShardIndices.value.has(shardOrder.value[nextOrderPos.value])
  ) {
    nextOrderPos.value += 1
  }
  if (nextOrderPos.value >= shardOrder.value.length) return false

  loadingShard.value = true
  try {
    const idx = shardOrder.value[nextOrderPos.value]
    const shard = catalogShards.value[idx]
    const res = await fetch(`/catalog/${shard.file}`)
    if (!res.ok) throw new Error('Shard fetch failed')
    const raw = await res.json()
    if (Array.isArray(raw) && raw.length) {
      let hydrated = raw.map((r, i) => hydrateRow(r, idx, i))
      if (randomizeInsert) hydrated = shuffleArray(hydrated)
      wallpapers.value = wallpapers.value.concat(hydrated)
    }
    loadedShardIndices.value.add(idx)
    nextOrderPos.value += 1
    return true
  } catch {
    nextOrderPos.value += 1
    return false
  } finally {
    loadingShard.value = false
  }
}

async function shuffleFeed() {
  if (liveMode.value) {
    const randomTopics = [
      'nebula', 'mountain', 'cyberpunk', 'ocean', 'forest', 'minimal',
      'architecture', 'aurora', 'sunset', 'abstract', 'desert', 'galaxy',
    ]
    const pick = query.value.trim() || randomTopics[Math.floor(Math.random() * randomTopics.length)]
    const randPage = Math.floor(Math.random() * 5) + 1
    await fetchLivePage(pick, randPage, false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    return
  }

  // Pull one fresh random shard if more exist, then shuffle the entire loaded pool
  if (nextOrderPos.value < shardOrder.value.length) {
    await loadNextShard({ randomizeInsert: true })
  }
  wallpapers.value = shuffleArray(wallpapers.value)
  visibleCount.value = PAGE
  window.scrollTo({ top: 0, behavior: 'smooth' })
  snackText.value = 'Shuffled'
  snack.value = true
}

async function fetchLivePage(term, page = 1, append = false) {
  if (liveLoading.value) return
  liveLoading.value = true
  const q = (term || 'landscape wallpaper').trim()
  try {
    const offset = (page - 1) * 24
    const [ovRes, wmRes, nasaRes] = await Promise.allSettled([
      fetch(
        `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20&page=${page}${showNsfw.value ? '&mature=true' : ''}`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `https://commons.wikimedia.org/w/api.php?action=query&origin=*&generator=search&gsrsearch=${encodeURIComponent(
          q
        )}&gsrnamespace=6&gsrlimit=24&gsroffset=${offset}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=800&format=json`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=image&page=${page}`
      ).then((r) => (r.ok ? r.json() : null)),
    ])

    const batch = []

    if (ovRes.status === 'fulfilled' && ovRes.value?.results) {
      for (const r of ovRes.value.results) {
        if (!r.url) continue
        batch.push({
          id: `ov-${r.id}`,
          file: `openverse-${r.id}.jpg`,
          src: r.url,
          thumb: r.thumbnail || r.url,
          title: r.title || q,
          category: 'live',
          source: 'openverse',
          ai: false,
        })
      }
    }

    if (wmRes.status === 'fulfilled' && wmRes.value?.query?.pages) {
      for (const [pid, p] of Object.entries(wmRes.value.query.pages)) {
        const ii = p.imageinfo?.[0]
        if (!ii?.url || !ii.mime?.startsWith('image/') || ii.mime === 'image/svg+xml') continue
        batch.push({
          id: `wm-${pid}`,
          file: `wikimedia-${pid}.jpg`,
          src: ii.url,
          thumb: ii.thumburl || ii.url,
          title: (p.title || '').replace(/^File:/, ''),
          category: 'live',
          source: 'wikimedia',
          ai: false,
        })
      }
    }

    if (nasaRes.status === 'fulfilled' && nasaRes.value?.collection?.items) {
      for (const row of nasaRes.value.collection.items.slice(0, 16)) {
        const meta = row.data?.[0]
        const thumb = row.links?.find((l) => l.rel === 'preview')?.href
        if (!meta?.nasa_id || !thumb) continue
        batch.push({
          id: `nasa-${meta.nasa_id}`,
          file: `nasa-${meta.nasa_id}.jpg`,
          src: thumb.replace('~thumb.jpg', '~orig.jpg'),
          thumb,
          title: meta.title || meta.nasa_id,
          category: 'space',
          source: 'nasa',
          ai: false,
        })
      }
    }

    const mixed = shuffleArray(batch)
    liveResults.value = append ? liveResults.value.concat(mixed) : mixed
    livePage.value = page
    liveHasMore.value = batch.length >= 12
  } finally {
    liveLoading.value = false
  }
}

onMounted(async () => {
  try {
    const [manifestRes, catalogRes] = await Promise.allSettled([
      fetch('/manifest.json').then((r) => (r.ok ? r.json() : null)),
      fetch('/catalog/index.json').then((r) => (r.ok ? r.json() : null)),
    ])

    let initial = []
    if (manifestRes.status === 'fulfilled' && manifestRes.value?.wallpapers) {
      const localList = manifestRes.value.wallpapers
      localTotal.value = localList.length
      initial = localList.slice()
    }

    if (catalogRes.status === 'fulfilled' && catalogRes.value) {
      catalogTotal.value = catalogRes.value.total || 0
      catalogShards.value = catalogRes.value.shards || []
      cleanShardCount.value = catalogRes.value.clean_shard_count || 7
      shardOrder.value = buildRandomShardOrder(catalogShards.value.length, cleanShardCount.value)
      wallpapers.value = initial
      await loadNextShard({ randomizeInsert: true })
      // Mix local AI + first random catalog shard together in random order on startup
      wallpapers.value = shuffleArray(wallpapers.value)
    } else {
      wallpapers.value = shuffleArray(initial)
    }

    if (!wallpapers.value.length) {
      error.value = 'Could not load wallpapers.'
    }
  } catch {
    error.value = 'Could not load wallpapers.'
  } finally {
    loading.value = false
  }
  window.addEventListener('scroll', onScroll, { passive: true })
})

onUnmounted(() => {
  window.removeEventListener('scroll', onScroll)
})

async function loadMore() {
  if (liveMode.value) {
    if (liveHasMore.value && !liveLoading.value) {
      await fetchLivePage(query.value, livePage.value + 1, true)
    }
    return
  }
  if (visibleCount.value + PAGE >= filtered.value.length && nextOrderPos.value < shardOrder.value.length) {
    await loadNextShard({ randomizeInsert: !query.value.trim() })
  }
  visibleCount.value = Math.min(visibleCount.value + PAGE, filtered.value.length)
}

function onScroll() {
  if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 900) {
    loadMore()
  }
}

let liveDebounce = null
watch(showNsfw, (val) => {
  localStorage.setItem('wp-nsfw', val ? '1' : '0')
})

watch([query, liveMode, showNsfw], () => {
  if (!liveMode.value) return
  clearTimeout(liveDebounce)
  liveDebounce = setTimeout(() => {
    fetchLivePage(query.value, 1, false)
  }, 350)
})

let searchRunId = 0
watch([query, showFavsOnly, hideAi], async () => {
  if (liveMode.value) return
  visibleCount.value = PAGE
  const q = query.value.trim()
  const runId = ++searchRunId

  if (!hasActiveFilters.value) {
    searchingCatalog.value = false
    return
  }

  // Scan up to 12 more shards progressively until we have plenty of matches for the typed name
  if (nextOrderPos.value < shardOrder.value.length && filtered.value.length < PAGE * 2) {
    searchingCatalog.value = true
    let scanned = 0
    const maxScan = q ? 12 : 4
    try {
      while (
        runId === searchRunId &&
        !liveMode.value &&
        nextOrderPos.value < shardOrder.value.length &&
        filtered.value.length < PAGE * 2 &&
        scanned < maxScan
      ) {
        const ok = await loadNextShard({ randomizeInsert: false })
        if (!ok) break
        scanned += 1
      }
    } finally {
      if (runId === searchRunId) searchingCatalog.value = false
    }
  }
})

const filtered = computed(() => {
  const broken = brokenIds.value
  if (liveMode.value) {
    return liveResults.value.filter((item) => !broken.has(item.id || item.file))
  }
  const q = query.value.trim().toLowerCase()
  const terms = q ? q.split(/\s+/).filter(Boolean) : []
  return wallpapers.value.filter((item) => {
    const key = item.id || item.file
    if (broken.has(key)) return false
    if (showFavsOnly.value && !favorites.value.has(item.file)) return false
    if (hideAi.value && isAi(item)) return false
    if (!showNsfw.value && item.nsfw) return false
    if (!terms.length) return true
    const hay = `${item.title || ''} ${item.file || ''} ${item.category || ''} ${item.source || ''}`.toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
})

const visible = computed(() => (liveMode.value ? filtered.value : filtered.value.slice(0, visibleCount.value)))

const hasMore = computed(() => {
  if (liveMode.value) return liveHasMore.value
  return visible.value.length < filtered.value.length || nextOrderPos.value < shardOrder.value.length
})

function markBroken(item) {
  const key = item.id || item.file
  if (brokenIds.value.has(key)) return
  const next = new Set(brokenIds.value)
  next.add(key)
  brokenIds.value = next
}

function openItem(item) {
  selected.value = item
  dialog.value = true
}

function toggleFav(file) {
  const next = new Set(favorites.value)
  if (next.has(file)) next.delete(file)
  else next.add(file)
  favorites.value = next
  localStorage.setItem('wp-favs', JSON.stringify([...next]))
}

function resetFilters() {
  query.value = ''
  showFavsOnly.value = false
  hideAi.value = false
  liveMode.value = false
}

async function downloadItem(item) {
  try {
    const res = await fetch(item.src)
    if (!res.ok) throw new Error('Fetch failed')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = item.file
    a.click()
    URL.revokeObjectURL(url)
    snackText.value = 'Download started'
    snack.value = true
  } catch {
    window.open(item.src, '_blank', 'noopener')
    snackText.value = 'Opened full image in new tab'
    snack.value = true
  }
}
</script>

<template>
  <v-app>
    <v-app-bar flat border density="comfortable" color="surface">
      <v-app-bar-title class="font-weight-bold">Rex Wallpapers</v-app-bar-title>
      <v-chip size="small" class="mr-3" variant="tonal">
        {{ liveMode ? `${filtered.length.toLocaleString()} live (750M+)` : (hasActiveFilters ? filtered.length : totalAvailable).toLocaleString() }}
      </v-chip>
      <v-btn
        variant="text"
        prepend-icon="mdi-shuffle"
        :loading="loadingShard || liveLoading"
        @click="shuffleFeed"
      >
        Random
      </v-btn>
      <v-btn
        :variant="liveMode ? 'flat' : 'text'"
        :color="liveMode ? 'primary' : undefined"
        prepend-icon="mdi-earth"
        @click="liveMode = !liveMode"
      >
        Live Web
      </v-btn>
      <v-btn
        :variant="showNsfw ? 'flat' : 'text'"
        :color="showNsfw ? 'error' : undefined"
        prepend-icon="mdi-eye-outline"
        @click="showNsfw = !showNsfw"
      >
        18+
      </v-btn>
      <v-btn
        :variant="hideAi ? 'flat' : 'text'"
        :color="hideAi ? 'primary' : undefined"
        prepend-icon="mdi-robot-off-outline"
        @click="hideAi = !hideAi"
      >
        Hide AI
      </v-btn>
      <v-btn
        :variant="showFavsOnly ? 'flat' : 'text'"
        :color="showFavsOnly ? 'primary' : undefined"
        prepend-icon="mdi-heart"
        @click="showFavsOnly = !showFavsOnly"
      >
        Favs
      </v-btn>
    </v-app-bar>

    <v-main>
      <v-container fluid class="py-6 px-4 px-md-6">
        <div class="d-flex flex-wrap align-center ga-3 mb-6">
          <v-text-field
            v-model="query"
            :label="liveMode ? 'Search 750M+ live images by name (Openverse, Wikimedia, NASA)' : 'Search by name, category, or source'"
            prepend-inner-icon="mdi-magnify"
            :loading="searchingCatalog || (liveMode && liveLoading)"
            hide-details
            clearable
            density="comfortable"
            variant="outlined"
            max-width="560"
            class="flex-grow-1"
          />
          <v-btn
            v-if="query.trim() && !liveMode"
            variant="tonal"
            color="primary"
            prepend-icon="mdi-earth"
            @click="liveMode = true"
          >
            Search Live Web
          </v-btn>
        </div>

        <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>

        <v-row v-if="loading || (liveMode && liveLoading && !visible.length)" dense>
          <v-col v-for="n in 9" :key="n" cols="12" sm="6" lg="4">
            <v-skeleton-loader type="image" height="200" />
          </v-col>
        </v-row>

        <div v-else-if="!filtered.length" class="text-center py-16">
          <div class="text-h6 mb-2">
            {{ searchingCatalog ? 'Searching more shards...' : 'No results in loaded shards' }}
          </div>
          <div class="d-flex justify-center ga-2 mt-3">
            <v-btn v-if="query.trim() && !liveMode" color="primary" prepend-icon="mdi-earth" @click="liveMode = true">
              Search 750M+ Live Web
            </v-btn>
            <v-btn variant="tonal" @click="resetFilters">Reset</v-btn>
          </div>
        </div>

        <v-row v-else dense>
          <v-col
            v-for="item in visible"
            :key="item.id || item.file"
            cols="12"
            sm="6"
            lg="4"
          >
            <v-card
              variant="outlined"
              rounded="lg"
              class="wallpaper-card"
              @click="openItem(item)"
            >
              <v-img
                :src="item.thumb || item.src"
                :alt="item.title"
                :aspect-ratio="16 / 9"
                cover
                lazy
                @error="markBroken(item)"
              >
                <div class="d-flex flex-column justify-space-between fill-height pa-2">
                  <div class="d-flex justify-space-between align-start">
                    <v-tooltip
                      v-if="isAi(item)"
                      text="This was made or modified using artificial intelligence."
                      location="top"
                    >
                      <template #activator="{ props: tip }">
                        <v-chip
                          v-bind="tip"
                          size="x-small"
                          variant="flat"
                          color="surface"
                          class="ai-badge"
                        >
                          AI
                        </v-chip>
                      </template>
                    </v-tooltip>
                    <span v-else />
                    <v-btn
                      icon
                      size="small"
                      variant="flat"
                      color="surface"
                      @click.stop="toggleFav(item.file)"
                    >
                      <v-icon
                        :icon="favorites.has(item.file) ? 'mdi-heart' : 'mdi-heart-outline'"
                        :color="favorites.has(item.file) ? 'error' : undefined"
                      />
                    </v-btn>
                  </div>
                  <div v-if="item.title" class="card-title text-caption text-truncate px-2 py-1 rounded">
                    {{ item.title }}
                  </div>
                </div>
              </v-img>
            </v-card>
          </v-col>
        </v-row>

        <div v-if="!loading && hasMore" class="text-center mt-8">
          <v-btn
            variant="tonal"
            :loading="loadingShard || liveLoading"
            @click="loadMore"
          >
            Load more
          </v-btn>
        </div>
      </v-container>
    </v-main>

    <v-dialog v-model="dialog" max-width="1200" scrim>
      <v-card v-if="selected" rounded="lg">
        <v-img :src="selected.src" :alt="selected.title" max-height="75vh" contain />
        <v-card-title v-if="selected.title" class="text-subtitle-1 pb-0">
          {{ selected.title }}
        </v-card-title>
        <v-card-actions class="pa-4">
          <v-tooltip
            v-if="isAi(selected)"
            text="This was made or modified using artificial intelligence."
            location="top"
          >
            <template #activator="{ props: tip }">
              <v-chip v-bind="tip" size="small" variant="tonal" class="mr-2">AI</v-chip>
            </template>
          </v-tooltip>
          <v-chip v-if="selected.source" size="small" variant="tonal" class="mr-2">
            {{ selected.source }}
          </v-chip>
          <v-btn color="primary" prepend-icon="mdi-download" @click="downloadItem(selected)">
            Download
          </v-btn>
          <v-btn
            variant="text"
            :prepend-icon="favorites.has(selected.file) ? 'mdi-heart' : 'mdi-heart-outline'"
            @click="toggleFav(selected.file)"
          >
            {{ favorites.has(selected.file) ? 'Saved' : 'Save' }}
          </v-btn>
          <v-btn
            variant="text"
            prepend-icon="mdi-open-in-new"
            :href="selected.src"
            target="_blank"
            rel="noopener"
          >
            Open
          </v-btn>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Close</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack" timeout="2500">{{ snackText }}</v-snackbar>
  </v-app>
</template>

<style scoped>
.wallpaper-card {
  cursor: pointer;
  overflow: hidden;
}

.ai-badge {
  font-weight: 600;
  letter-spacing: 0.04em;
  opacity: 0.92;
}

.card-title {
  background: rgba(0, 0, 0, 0.58);
  color: #fff;
  opacity: 0;
  transition: opacity 0.18s ease;
}

.wallpaper-card:hover .card-title {
  opacity: 1;
}
</style>
