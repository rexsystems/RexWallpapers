<script setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

const wallpapers = shallowRef([])
const loading = ref(true)
const loadingShard = ref(false)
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

const catalogShards = ref([])
const nextShardIdx = ref(0)
const catalogTotal = ref(0)
const localTotal = ref(0)

const PAGE = 36

function isAi(item) {
  return item.ai !== false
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

async function loadNextShard() {
  if (loadingShard.value || nextShardIdx.value >= catalogShards.value.length) return false
  loadingShard.value = true
  try {
    const idx = nextShardIdx.value
    const shard = catalogShards.value[idx]
    const res = await fetch(`/catalog/${shard.file}`)
    if (!res.ok) throw new Error('Shard fetch failed')
    const raw = await res.json()
    if (Array.isArray(raw) && raw.length) {
      const hydrated = raw.map((r, i) => hydrateRow(r, idx, i))
      wallpapers.value = wallpapers.value.concat(hydrated)
    }
    nextShardIdx.value = idx + 1
    return true
  } catch {
    return false
  } finally {
    loadingShard.value = false
  }
}

onMounted(async () => {
  try {
    const [manifestRes, catalogRes] = await Promise.allSettled([
      fetch('/manifest.json').then((r) => (r.ok ? r.json() : null)),
      fetch('/catalog/index.json').then((r) => (r.ok ? r.json() : null)),
    ])

    const initial = []
    if (manifestRes.status === 'fulfilled' && manifestRes.value?.wallpapers) {
      const localList = manifestRes.value.wallpapers
      localTotal.value = localList.length
      initial.push(...localList)
    }
    wallpapers.value = initial

    if (catalogRes.status === 'fulfilled' && catalogRes.value) {
      catalogTotal.value = catalogRes.value.total || 0
      catalogShards.value = catalogRes.value.shards || []
      await loadNextShard()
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
  if (visibleCount.value + PAGE >= filtered.value.length && nextShardIdx.value < catalogShards.value.length) {
    await loadNextShard()
  }
  visibleCount.value = Math.min(visibleCount.value + PAGE, filtered.value.length)
}

function onScroll() {
  if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 900) {
    loadMore()
  }
}

watch([query, showFavsOnly, hideAi], async () => {
  visibleCount.value = PAGE
  if (hasActiveFilters.value && nextShardIdx.value < catalogShards.value.length) {
    let loaded = 0
    while (nextShardIdx.value < catalogShards.value.length && filtered.value.length < PAGE * 3 && loaded < 5) {
      const ok = await loadNextShard()
      if (!ok) break
      loaded += 1
    }
  }
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const broken = brokenIds.value
  return wallpapers.value.filter((item) => {
    const key = item.id || item.file
    if (broken.has(key)) return false
    if (showFavsOnly.value && !favorites.value.has(item.file)) return false
    if (hideAi.value && isAi(item)) return false
    if (!q) return true
    return (
      (item.file && item.file.toLowerCase().includes(q)) ||
      (item.title && item.title.toLowerCase().includes(q)) ||
      (item.category && item.category.toLowerCase().includes(q)) ||
      (item.source && item.source.toLowerCase().includes(q))
    )
  })
})

const visible = computed(() => filtered.value.slice(0, visibleCount.value))

const hasMore = computed(
  () => visible.value.length < filtered.value.length || nextShardIdx.value < catalogShards.value.length
)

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
        {{ (hasActiveFilters ? filtered.length : totalAvailable).toLocaleString() }}
      </v-chip>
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
        <v-text-field
          v-model="query"
          class="mb-6"
          label="Search"
          prepend-inner-icon="mdi-magnify"
          hide-details
          clearable
          density="comfortable"
          variant="outlined"
          max-width="480"
        />

        <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>

        <v-row v-if="loading" dense>
          <v-col v-for="n in 9" :key="n" cols="12" sm="6" lg="4">
            <v-skeleton-loader type="image" height="200" />
          </v-col>
        </v-row>

        <div v-else-if="!filtered.length" class="text-center py-16">
          <div class="text-h6 mb-2">No results</div>
          <v-btn variant="tonal" @click="resetFilters">Reset</v-btn>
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
                <div class="d-flex justify-space-between align-start pa-2">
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
              </v-img>
            </v-card>
          </v-col>
        </v-row>

        <div v-if="!loading && hasMore" class="text-center mt-8">
          <v-btn
            variant="tonal"
            :loading="loadingShard"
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
</style>
