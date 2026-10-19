<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

const wallpapers = ref([])
const loading = ref(true)
const error = ref('')
const query = ref('')
const visibleCount = ref(36)
const selected = ref(null)
const dialog = ref(false)
const snack = ref(false)
const snackText = ref('')
const favorites = ref(new Set(JSON.parse(localStorage.getItem('wp-favs') || '[]')))
const showFavsOnly = ref(false)
const hideAi = ref(false)

const PAGE = 36

function isAi(item) {
  return item.ai !== false
}

onMounted(async () => {
  try {
    const res = await fetch('/manifest.json')
    const data = await res.json()
    wallpapers.value = data.wallpapers || []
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

function onScroll() {
  if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 900) {
    visibleCount.value = Math.min(visibleCount.value + PAGE, filtered.value.length)
  }
}

watch([query, showFavsOnly, hideAi], () => {
  visibleCount.value = PAGE
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return wallpapers.value.filter((item) => {
    if (showFavsOnly.value && !favorites.value.has(item.file)) return false
    if (hideAi.value && isAi(item)) return false
    if (!q) return true
    return item.file.toLowerCase().includes(q) || item.title.toLowerCase().includes(q)
  })
})

const visible = computed(() => filtered.value.slice(0, visibleCount.value))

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
    snackText.value = 'Download failed'
    snack.value = true
  }
}
</script>

<template>
  <v-app>
    <v-app-bar flat border density="comfortable" color="surface">
      <v-app-bar-title class="font-weight-bold">Rex Wallpapers</v-app-bar-title>
      <v-chip size="small" class="mr-3" variant="tonal">
        {{ filtered.length.toLocaleString() }}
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
            :key="item.file"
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
                :src="item.src"
                :alt="item.title"
                :aspect-ratio="16 / 9"
                cover
                lazy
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

        <div v-if="!loading && visible.length < filtered.length" class="text-center mt-8">
          <v-btn
            variant="tonal"
            @click="visibleCount = Math.min(visibleCount + PAGE, filtered.length)"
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
