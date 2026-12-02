/**
 * Data access layer.
 *
 * Every page reads clips/anime/categories through these async functions.
 * They now query Lovable Cloud (Postgres) through the read-only public client,
 * so the public site only ever sees published clips.
 */
import { publicDb } from "./public-client";
import type {
  AboutContent,
  Anime,
  Category,
  Clip,
  ClipQuery,
  FooterContent,
  HomepageContent,
} from "./types";

type ClipRow = {
  id: string;
  title: string;
  slug: string;
  anime_id: string | null;
  category_id: string | null;
  character: string | null;
  character_aliases: string[];
  anime_aliases: string[];
  season: number | null;
  episode: number | null;
  tags: string[];
  description: string;
  thumbnail_url: string | null;
  screenshot_urls: string[];
  duration: number;
  resolution: string;
  format: string;
  download_url: string;
  download_count: number;
  youtube_url: string | null;
  published: boolean;
  created_at: string;
  updated_at: string;
};

type AnimeRow = {
  id: string;
  name: string;
  slug: string;
  aliases: string[];
  description: string;
  image_url: string | null;
  created_at: string;
  updated_at: string;
};

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
};

const FALLBACK_IMAGE = "/seed/clip-1.jpg";
const PUBLIC_CACHE_TTL_MS = 10_000;
const publicCache = new Map<string, { expiresAt: number; promise: Promise<unknown> }>();

/** Short-lived cache for identical public reads; it contains no user data. */
function cachedPublic<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [cachedKey, entry] of publicCache) {
    if (entry.expiresAt <= now) publicCache.delete(cachedKey);
  }
  const cached = publicCache.get(key);
  if (cached && cached.expiresAt > now) return cached.promise as Promise<T>;

  const promise = Promise.resolve()
    .then(load)
    .catch((error: unknown) => {
      if (publicCache.get(key)?.promise === promise) publicCache.delete(key);
      throw error;
    });
  publicCache.set(key, { expiresAt: now + PUBLIC_CACHE_TTL_MS, promise });
  return promise;
}

const CLIP_LIST_COLUMNS =
  "id,title,slug,anime_id,category_id,character,character_aliases,anime_aliases,season,episode,tags,thumbnail_url,duration,resolution,format,download_url,download_count,youtube_url,published,created_at,updated_at";
const CLIP_DETAIL_COLUMNS = `${CLIP_LIST_COLUMNS},description,screenshot_urls`;

/** Slug lookup maps, resolved per request (cheap: both tables are small). */
async function slugMaps() {
  return cachedPublic("slug-maps", async () => {
    const [anime, categories] = await Promise.all([listAnime(), listCategories()]);
    return {
      animeById: new Map(anime.map((a) => [a.id, a])),
      categoryById: new Map(categories.map((c) => [c.id, c])),
    };
  });
}

function toClip(
  row: ClipRow,
  animeById: Map<string, { slug: string; aliases: string[] }>,
  categoryById: Map<string, { slug: string }>,
): Clip {
  const anime = row.anime_id ? animeById.get(row.anime_id) : undefined;
  const category = row.category_id ? categoryById.get(row.category_id) : undefined;
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    animeSlug: anime?.slug ?? "",
    character: row.character,
    aliases: [...(row.character_aliases ?? []), ...(row.anime_aliases ?? [])],
    tags: row.tags ?? [],
    categorySlug: category?.slug ?? "",
    season: row.season ?? null,
    episode: row.episode ?? null,
    description: row.description ?? "",
    thumbnail: row.thumbnail_url || FALLBACK_IMAGE,
    screenshots:
      row.screenshot_urls?.length > 0 ? row.screenshot_urls : [row.thumbnail_url || FALLBACK_IMAGE],
    duration: row.duration ?? 0,
    resolution: row.resolution,
    format: row.format,
    downloadUrl: row.download_url ?? "",
    downloadCount: row.download_count ?? 0,
    youtubeUrl: row.youtube_url ?? null,
    published: row.published,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toAnime(row: AnimeRow): Anime {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    aliases: row.aliases ?? [],
    description: row.description ?? "",
    artwork: row.image_url || FALLBACK_IMAGE,
  };
}

/** Fields the search engine matches against (mirrors the database search index). */
export function searchHaystack(clip: Clip, anime?: Anime): string {
  return [
    clip.title,
    clip.character ?? "",
    clip.categorySlug,
    anime?.name ?? clip.animeSlug,
    ...(anime?.aliases ?? []),
    ...clip.aliases,
    ...clip.tags,
  ]
    .join(" ")
    .toLowerCase();
}

export async function listAnime(): Promise<Anime[]> {
  return cachedPublic("anime", async () => {
    const { data } = await publicDb
      .from("anime")
      .select("id,name,slug,aliases,description,image_url,created_at,updated_at")
      .order("name");
    return ((data ?? []) as AnimeRow[]).map(toAnime);
  });
}

export async function getAnime(slug: string): Promise<Anime | undefined> {
  return cachedPublic(`anime:${slug}`, async () => {
    const { data } = await publicDb
      .from("anime")
      .select("id,name,slug,aliases,description,image_url,created_at,updated_at")
      .eq("slug", slug)
      .maybeSingle();
    return data ? toAnime(data as AnimeRow) : undefined;
  });
}

export async function listCategories(): Promise<Category[]> {
  return cachedPublic("categories", async () => {
    const { data } = await publicDb
      .from("categories")
      .select("id,name,slug,description")
      .order("name");
    return ((data ?? []) as CategoryRow[]).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? "",
    }));
  });
}

async function publishedFilterRows(): Promise<Array<{ character: string | null; resolution: string }>> {
  return cachedPublic("published-filter-values", async () => {
    const { data } = await publicDb
      .from("clips")
      .select("character,resolution")
      .eq("published", true);
    return (data ?? []) as Array<{ character: string | null; resolution: string }>;
  });
}

export async function listCharacters(): Promise<string[]> {
  const rows = await publishedFilterRows();
  return Array.from(new Set(rows.map((r) => r.character).filter(Boolean) as string[])).sort();
}

export async function listQualities(): Promise<string[]> {
  const rows = await publishedFilterRows();
  return Array.from(new Set(rows.map((r) => r.resolution)));
}

export async function listClips(query: ClipQuery = {}): Promise<Clip[]> {
  const term = query.search?.trim();
  const cacheKey = term ? null : `clips:${JSON.stringify(query)}`;
  const load = async () => {
    const { animeById, categoryById } = await slugMaps();
    let rows: ClipRow[];
    if (term) {
      const { data } = await publicDb.rpc("search_clips", { q: term });
      rows = ((data ?? []) as ClipRow[]).filter((r) => r.published);
    } else {
      let request = publicDb.from("clips").select(CLIP_LIST_COLUMNS).eq("published", true);
      if (query.anime) {
        const match = Array.from(animeById.entries()).find(([, anime]) => anime.slug === query.anime);
        if (!match) return [];
        request = request.eq("anime_id", match[0]);
      }
      if (query.character) request = request.eq("character", query.character);
      if (query.category) {
        const match = Array.from(categoryById.entries()).find(([, category]) => category.slug === query.category);
        if (!match) return [];
        request = request.eq("category_id", match[0]);
      }
      if (query.quality) request = request.eq("resolution", query.quality);
      const sort = query.sort ?? "newest";
      request = request.order(sort === "az" ? "title" : "created_at", {
        ascending: sort === "oldest" || sort === "az",
      });
      if (query.limit) request = request.limit(query.limit);
      const { data } = await request;
      rows = (data ?? []) as ClipRow[];
    }

    let result = rows.map((r) => toClip(r, animeById, categoryById));
    if (query.anime) result = result.filter((c) => c.animeSlug === query.anime);
    if (query.character) result = result.filter((c) => c.character === query.character);
    if (query.category) result = result.filter((c) => c.categorySlug === query.category);
    if (query.quality) result = result.filter((c) => c.resolution === query.quality);

    if (term || query.limit) {
      switch (query.sort ?? "newest") {
        case "oldest":
          result = [...result].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          break;
        case "az":
          result = [...result].sort((a, b) => a.title.localeCompare(b.title));
          break;
        default:
          result = [...result].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }
    }
    return query.limit ? result.slice(0, query.limit) : result;
  };
  return cacheKey ? cachedPublic(cacheKey, load) : load();
}

export async function getClip(slug: string): Promise<Clip | undefined> {
  return cachedPublic(`clip:${slug}`, async () => {
    const { data } = await publicDb
      .from("clips")
      .select(CLIP_DETAIL_COLUMNS)
      .eq("slug", slug)
      .eq("published", true)
      .maybeSingle();
    if (!data) return undefined;
    const { animeById, categoryById } = await slugMaps();
    return toClip(data as ClipRow, animeById, categoryById);
  });
}

export async function relatedClips(clip: Clip, limit = 4): Promise<Clip[]> {
  const all = await listClips();
  const pool = all.filter((c) => c.id !== clip.id);
  const scored = pool
    .map((c) => ({
      clip: c,
      score:
        (c.animeSlug === clip.animeSlug ? 2 : 0) +
        (c.categorySlug === clip.categorySlug ? 1 : 0) +
        c.tags.filter((t) => clip.tags.includes(t)).length,
    }))
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.clip);
}

/** Groups a list of clips by season/episode for the anime page. Clips with no
 * episode set are grouped last, under "Unsorted". */
export function groupByEpisode(
  clips: Clip[],
): Array<{ season: number | null; episode: number | null; label: string; clips: Clip[] }> {
  const groups = new Map<
    string,
    { season: number | null; episode: number | null; clips: Clip[] }
  >();
  for (const clip of clips) {
    const key = `${clip.season ?? "x"}-${clip.episode ?? "x"}`;
    if (!groups.has(key))
      groups.set(key, { season: clip.season, episode: clip.episode, clips: [] });
    groups.get(key)!.clips.push(clip);
  }
  return Array.from(groups.values())
    .sort((a, b) => {
      if (a.episode === null) return 1;
      if (b.episode === null) return -1;
      if (a.season !== b.season) return (a.season ?? 0) - (b.season ?? 0);
      return (a.episode ?? 0) - (b.episode ?? 0);
    })
    .map((g) => ({
      ...g,
      label:
        g.episode === null
          ? "Unsorted"
          : g.season !== null
            ? `Season ${g.season} · Episode ${g.episode}`
            : `Episode ${g.episode}`,
    }));
}

export async function animeWithCounts(): Promise<Array<Anime & { clipCount: number }>> {
  return cachedPublic("anime-with-counts", async () => {
    const [anime, { data }] = await Promise.all([
      listAnime(),
      publicDb.from("clips").select("anime_id").eq("published", true),
    ]);
    const counts = new Map<string, number>();
    for (const row of data ?? []) {
      if (row.anime_id) counts.set(row.anime_id, (counts.get(row.anime_id) ?? 0) + 1);
    }
    return anime.map((a) => ({ ...a, clipCount: counts.get(a.id) ?? 0 }));
  });
}

/** Site-wide totals for the homepage stats bar. Real counts, not placeholders. */
export async function libraryStats(): Promise<{
  totalClips: number;
  totalAnime: number;
  qualities: string[];
}> {
  return cachedPublic("library-stats", async () => {
    const [clips, anime, rows] = await Promise.all([
      publicDb.from("clips").select("id", { count: "exact", head: true }).eq("published", true),
      publicDb.from("anime").select("id", { count: "exact", head: true }),
      publishedFilterRows(),
    ]);
    const qualities = [...new Set(rows.map((row) => row.resolution).filter(Boolean))];
    return { totalClips: clips.count ?? 0, totalAnime: anime.count ?? 0, qualities };
  });
}

/** Clips ranked by real download-button clicks. Only returns clips that have
 * actually been downloaded at least once, so the homepage never shows a
 * "Popular" section built on fake/zeroed data. */
export async function popularClips(limit = 5): Promise<Clip[]> {
  return cachedPublic(`popular-clips:${limit}`, async () => {
    const [{ data }, { animeById, categoryById }] = await Promise.all([
      publicDb
        .from("clips")
        .select(CLIP_LIST_COLUMNS)
        .eq("published", true)
        .gt("download_count", 0)
        .order("download_count", { ascending: false })
        .limit(limit),
      slugMaps(),
    ]);
    return ((data ?? []) as ClipRow[]).map((row) => toClip(row, animeById, categoryById));
  });
}

export async function categoriesWithCounts(): Promise<Array<Category & { clipCount: number }>> {
  return cachedPublic("categories-with-counts", async () => {
    const [categories, { data }] = await Promise.all([
      listCategories(),
      publicDb.from("clips").select("category_id").eq("published", true),
    ]);
    const counts = new Map<string, number>();
    for (const row of data ?? []) {
      if (row.category_id) counts.set(row.category_id, (counts.get(row.category_id) ?? 0) + 1);
    }
    return categories.map((category) => ({
      ...category,
      clipCount: counts.get(category.id) ?? 0,
    }));
  });
}

/* ---------------------------------- CMS ---------------------------------- */

async function content<T>(key: string, fallback: T): Promise<T> {
  return cachedPublic(`content:${key}`, async () => {
    const { data } = await publicDb
      .from("site_content")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    return { ...fallback, ...((data?.value as Partial<T>) ?? {}) };
  });
}

export async function homepageContent(): Promise<HomepageContent> {
  return content<HomepageContent>("homepage", {
    heroHeading: "KURAGAWA",
    heroHeadingAccent: "CLIPS",
    heroTagline: "Anime clips. Higher standards.",
    heroDescription:
      "High-quality anime clips for editors, creators and fans. Find, download and create something extraordinary.",
    heroImageUrl: "",
    heroNote: "New anime clips, updated as new episodes drop.",
    popularSearches: [],
    logoUrl: "",
  });
}

export async function aboutContent(): Promise<AboutContent> {
  return content<AboutContent>("about", {
    heading: "About Kuragawa Clips",
    content:
      "Kuragawa Clips is a curated library of high-quality anime clips for editors, creators and fans.",
    imageUrl: "",
  });
}

export async function footerContent(): Promise<FooterContent> {
  return content<FooterContent>("footer", {
    description:
      "High-quality anime clips for editors, creators and fans. Anime clips. Higher standards.",
    copyright: "Kuragawa Clips. All rights reserved.",
    socialLinks: [],
  });
}

/** Popular search chips — editable in the admin dashboard. */
export async function popularSearches(): Promise<string[]> {
  return cachedPublic("popular-searches", async () => {
    const home = await homepageContent();
    if (home.popularSearches.length > 0) return home.popularSearches;
    const { data } = await publicDb.from("clips").select("tags").eq("published", true);
    const counts = new Map<string, number>();
    for (const row of data ?? []) for (const tag of row.tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);
  });
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
