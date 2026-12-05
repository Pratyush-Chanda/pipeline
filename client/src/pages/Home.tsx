import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import { readLocal } from "@/lib/localState";
import { getPlayableStreams, nextStreamAfterError } from "@/lib/playback";
import { getRuntimeApiOrigin, normalizeApiOrigin, staticPagesNeedsBackend } from "@/lib/apiOrigin";
import { chooseWebMirror, pageRoute, resultHref, webFallbackUrl } from "@/lib/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Search, Menu, Compass, Flame, Clock3, Library, History, ListVideo, Play, MoreVertical, Bell, PanelLeftClose, X, ChevronRight, Radio, Sparkles, Bookmark, Check, AlertCircle, Loader2, ArrowLeft, Settings2 } from "lucide-react";

type Item = Record<string, any>;
const categories = ["All", "Music", "Live", "Gaming", "News", "Podcasts", "Documentaries", "Technology", "Sports"];
const getMirror = () => typeof window === "undefined" ? undefined : localStorage.getItem("pipeline-mirror") || undefined;
const fallbackThumb = (_id?: string) => "data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 9'><rect width='16' height='9' fill='#e5e7eb'/><path d='M7 3.2v2.6L9.4 4.5z' fill='#9ca3af'/></svg>");
const formatViews = (value: any) => Number(value || 0).toLocaleString();
const duration = (seconds: any) => { const s = Number(seconds || 0); if (!s) return ""; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const titleOf = (item: Item) => item.title || item.videoTitle || (item.type === "channel" ? item.author : item.type === "playlist" ? item.playlistTitle : undefined) || "Untitled video";
const thumbOf = (item: Item) => item.videoThumbnails?.find((t: Item) => t.quality === "medium")?.url || item.videoThumbnails?.[0]?.url || item.authorThumbnails?.[0]?.url || item.playlistThumbnail || item.thumbnail || fallbackThumb(item.videoId);

function VideoCard({ item, compact = false, onWatch }: { item: Item; compact?: boolean; onWatch?: () => void }) {
  const isChannel = item.type === "channel";
  const isPlaylist = item.type === "playlist";
  const id = isChannel ? item.authorId : isPlaylist ? item.playlistId : item.videoId || item.id;
  const href = resultHref(item);
  if (!id || !href) return null;
  return <Link href={href} className={`group block ${compact ? "grid grid-cols-[148px_1fr] gap-3" : ""}`} onClick={onWatch}>
    <div className={`relative overflow-hidden rounded-xl bg-muted ${compact ? "aspect-video" : "aspect-video"}`}>
      <img src={thumbOf(item)} alt="" className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.035] ${isChannel ? "object-contain p-8" : ""}`} loading="lazy" />
      {!isChannel && !isPlaylist && (item.lengthSeconds || item.length) ? <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-white">{duration(item.lengthSeconds || item.length)}</span> : null}
      {!isChannel && !isPlaylist ? <span className="absolute inset-0 grid place-items-center bg-black/0 transition group-hover:bg-black/15"><span className="grid h-11 w-11 scale-90 place-items-center rounded-full bg-white text-[#111] opacity-0 shadow-lg transition group-hover:scale-100 group-hover:opacity-100"><Play className="ml-0.5 h-4 w-4 fill-current" /></span></span> : null}
    </div>
    <div className={compact ? "min-w-0 pt-0.5" : "pt-3"}>
      <div className="mb-1 flex items-center gap-2"><Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[10px] uppercase">{isChannel ? "Channel" : isPlaylist ? "Playlist" : "Video"}</Badge></div>
      <h3 className={`line-clamp-2 font-semibold leading-snug text-foreground group-hover:text-primary ${compact ? "text-sm" : "text-[15px]"}`}>{titleOf(item)}</h3>
      <p className="mt-1.5 truncate text-xs font-medium text-muted-foreground">{item.author || item.authorId || "Invidious creator"}</p>
      <p className="mt-1 text-xs text-muted-foreground">{isPlaylist ? `${formatViews(item.videoCount)} videos` : isChannel ? `${formatViews(item.videoCount)} videos` : `${formatViews(item.viewCount)} views ${item.publishedText ? `· ${item.publishedText}` : ""}`}</p>
    </div>
  </Link>;
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [location] = useLocation();
  const search = useSearch();
  const activeTab = new URLSearchParams(search).get("tab") || "popular";
  const nav = [{ icon: Compass, label: "Discover", href: "/" }, { icon: Flame, label: "Trending", href: "/?tab=trending" }, { icon: Radio, label: "Live now", href: "/?tab=live" }, { icon: Library, label: "Library", href: "/library" }, { icon: History, label: "History", href: "/history" }, { icon: ListVideo, label: "Playlists", href: "/playlists" }];
  return <><div className={`fixed inset-0 z-30 bg-black/40 transition md:hidden ${open ? "opacity-100" : "pointer-events-none opacity-0"}`} onClick={onClose} /><aside className={`fixed inset-y-0 left-0 z-40 w-[260px] border-r border-border/70 bg-background px-4 py-5 transition-transform md:sticky md:top-0 md:z-0 md:flex md:h-screen md:translate-x-0 md:flex-col ${open ? "translate-x-0" : "-translate-x-full"}`}>
    <div className="mb-8 flex items-center justify-between px-2"><Link href="/" className="flex items-center gap-2.5"><span className="grid h-8 w-8 place-items-center rounded-[10px] bg-primary text-primary-foreground shadow-[0_8px_18px_rgba(229,72,77,.24)]"><Play className="h-4 w-4 fill-current" /></span><span className="font-display text-lg font-bold tracking-tight">pipeline</span></Link><button className="md:hidden" onClick={onClose}><X className="h-5 w-5" /></button></div>
    <nav className="space-y-1">{nav.map(({ icon: Icon, label, href }, i) => <Link key={label} href={href} onClick={onClose} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition hover:bg-muted ${(href.includes("tab=") ? href.includes(`tab=${activeTab}`) : href === "/" ? location === "/" && activeTab === "popular" : location.startsWith(href)) ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}><Icon className="h-[18px] w-[18px]" />{label}</Link>)}</nav>
    <div className="my-7 h-px bg-border/70" /><p className="px-3 text-[11px] font-bold uppercase tracking-[.16em] text-muted-foreground">Your space</p><div className="mt-3 space-y-1"><Link href="/subscriptions" onClick={onClose} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"><Bell className="h-[18px] w-[18px]" />Subscriptions</Link><Link href="/history" onClick={onClose} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"><Clock3 className="h-[18px] w-[18px]" />Watch history</Link></div>
    <div className="mt-auto rounded-2xl bg-muted/70 p-4"><Sparkles className="h-5 w-5 text-primary" /><p className="mt-3 text-sm font-semibold">Your private corner</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Subscriptions and history stay on this device.</p></div>
  </aside></>;
}

function MirrorSettings() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(() => getMirror() || "auto");
  const [apiOrigin, setApiOrigin] = useState(() => getRuntimeApiOrigin() || "");
  const mirrors = trpc.invidious.mirrors.useQuery(undefined, {
    enabled: open && !staticPagesNeedsBackend,
  });

  useEffect(() => {
    const available = mirrors.data as Item[] | undefined;
    if (
      available &&
      selected !== "auto" &&
      !available.some((item) => item.uri === selected && item.webHealthy)
    ) {
      setSelected("auto");
      localStorage.removeItem("pipeline-mirror");
    }
  }, [mirrors.data, selected]);

  const choose = (value: string) => {
    if (
      value !== "auto" &&
      !((mirrors.data as Item[] | undefined) ?? []).some(
        (item) => item.uri === value && item.webHealthy,
      )
    ) {
      toast.error("Choose a currently listed Invidious mirror.");
      return;
    }

    setSelected(value);
    if (value === "auto") {
      localStorage.removeItem("pipeline-mirror");
    } else {
      localStorage.setItem("pipeline-mirror", value);
    }
    setOpen(false);
    window.location.reload();
  };

  const saveApiOrigin = () => {
    const origin = normalizeApiOrigin(apiOrigin);
    if (!origin) {
      toast.error("Enter an HTTPS server origin, without a path or credentials.");
      return;
    }
    try {
      localStorage.setItem("pipeline-api-origin", origin);
      window.location.reload();
    } catch {
      toast.error("This browser blocked local storage, so the server origin could not be saved.");
    }
  };

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="icon"
        className="rounded-xl"
        onClick={() => setOpen(!open)}
        aria-label="Mirror settings"
      >
        <Settings2 className="h-5 w-5" />
      </Button>
      {open ? (
        <div className="absolute right-0 top-11 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-xl">
          <p className="text-sm font-semibold">Connection mirror</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Pipeline checks public HTTPS mirrors server-side. Choose automatically or pin a listed mirror on this device.
          </p>

          <div className="mt-4 rounded-xl bg-muted/60 p-3">
            <p className="text-xs font-semibold">Server connection</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              GitHub Pages needs the HTTPS origin of your separately deployed pipeline server.
            </p>
            <div className="mt-2 flex gap-2">
              <input
                value={apiOrigin}
                onChange={(event) => setApiOrigin(event.target.value)}
                placeholder="https://your-pipeline-server.example"
                aria-label="Pipeline server origin"
                className="min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 py-2 text-[11px]"
              />
              <Button
                size="sm"
                variant="outline"
                className="rounded-lg"
                onClick={saveApiOrigin}
              >
                Save
              </Button>
            </div>
          </div>

          <select
            value={selected}
            onChange={(event) => choose(event.target.value)}
            aria-label="Invidious mirror"
            className="mt-4 h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
          >
            <option value="auto">Automatic — fastest healthy mirror</option>
            {((mirrors.data as Item[] | undefined) ?? [])
              .filter((item) => item.webHealthy)
              .map((item) => (
                <option key={item.uri} value={item.uri}>
                  {item.name} · {Math.round(item.webLatencyMs || 0)}ms
                </option>
              ))}
          </select>

          {mirrors.isLoading ? (
            <p className="mt-3 text-xs text-muted-foreground">Checking available mirrors…</p>
          ) : mirrors.isError ? (
            <p className="mt-3 text-xs text-primary">Mirror directory is temporarily unavailable.</p>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">
              {((mirrors.data as Item[] | undefined) ?? []).filter((item) => item.webHealthy).length} healthy web mirrors detected.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Header({ onMenu, onSearch }: { onMenu: () => void; onSearch: (value: string) => void }) { const [value, setValue] = useState(""); const [, navigate] = useLocation(); const submit = (e: React.FormEvent) => { e.preventDefault(); if (value.trim()) onSearch(value.trim()); }; return <header className="sticky top-0 z-20 border-b border-border/70 bg-background/90 px-4 py-3 backdrop-blur-xl md:px-7"><div className="flex items-center gap-3"><button className="rounded-lg p-2 hover:bg-muted md:hidden" onClick={onMenu}><Menu className="h-5 w-5" /></button><Link href="/" className="hidden items-center gap-2 md:flex"><span className="grid h-8 w-8 place-items-center rounded-[10px] bg-primary text-primary-foreground"><Play className="h-4 w-4 fill-current" /></span><span className="font-display text-lg font-bold tracking-tight">pipeline</span></Link><form onSubmit={submit} className="mx-auto flex w-full max-w-2xl items-center rounded-xl border border-border bg-muted/50 p-1.5 transition focus-within:border-primary/50 focus-within:bg-background focus-within:shadow-[0_0_0_4px_rgba(229,72,77,.08)]"><Search className="ml-2 h-4 w-4 text-muted-foreground" /><Input value={value} onChange={e => setValue(e.target.value)} placeholder="Search videos, channels, playlists..." className="h-8 border-0 bg-transparent text-sm shadow-none focus-visible:ring-0" /><Button type="submit" size="sm" className="h-8 rounded-lg px-4">Search</Button></form><MirrorSettings /></div></header> }

function State({ kind, message, action }: { kind: "loading" | "empty" | "error"; message: string; action?: () => void }) { return <div className="grid min-h-[280px] place-items-center rounded-2xl border border-dashed border-border bg-muted/20 p-8 text-center"><div className="max-w-sm">{kind === "loading" ? <Loader2 className="mx-auto h-7 w-7 animate-spin text-primary" /> : kind === "error" ? <AlertCircle className="mx-auto h-7 w-7 text-primary" /> : <Compass className="mx-auto h-7 w-7 text-muted-foreground" />}<p className="mt-4 text-sm font-semibold">{message}</p>{kind === "error" && action ? <Button variant="outline" className="mt-4" onClick={action}>Try again</Button> : null}</div></div> }

function HomeFeed() { const [category, setCategory] = useState("All"); const [, navigate] = useLocation(); const search = useSearch(); const tab = new URLSearchParams(search).get("tab") || "popular"; const popular = trpc.invidious.popular.useQuery({ region: "US", mirror: getMirror() }, { enabled: !staticPagesNeedsBackend && tab !== "trending" }); const trending = trpc.invidious.trending.useQuery({ region: "US", mirror: getMirror() }, { enabled: !staticPagesNeedsBackend && tab === "trending" }); const source = tab === "trending" ? trending : popular; const items = (source.data as Item[] | undefined) ?? []; if (staticPagesNeedsBackend) return <main className="mx-auto max-w-[1500px] px-4 py-6 md:px-8 md:py-8"><State kind="error" message="This GitHub Pages build needs a server origin. Open mirror settings to connect your pipeline server." /></main>; return <main className="mx-auto max-w-[1500px] px-4 py-6 md:px-8 md:py-8"><div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="mb-2 text-xs font-bold uppercase tracking-[.18em] text-primary">{tab === "trending" ? "What’s moving today" : "A calmer way to watch"}</p><h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">Find your next favorite.</h1><p className="mt-2 max-w-xl text-sm text-muted-foreground">Curated from the open video web, with less noise and more room to explore.</p></div><Badge variant="secondary" className="w-fit rounded-full px-3 py-1.5 text-xs"><span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500" />Powered by Invidious</Badge></div><div className="scrollbar-none mb-8 flex gap-2 overflow-x-auto pb-1">{categories.map(item => <button key={item} onClick={() => { setCategory(item); if (item === "Live") navigate("/?tab=live"); else if (item !== "All") navigate(`/search?q=${encodeURIComponent(item)}&type=video`); else navigate("/"); }} className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition ${category === item ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground"}`}>{item}</button>)}</div>{source.isLoading ? <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i}><div className="aspect-video animate-pulse rounded-xl bg-muted" /><div className="mt-3 h-4 w-4/5 animate-pulse rounded bg-muted" /><div className="mt-2 h-3 w-2/5 animate-pulse rounded bg-muted" /></div>)}</div> : source.isError ? <State kind="error" message="No API-capable Invidious mirror is available right now. Open mirror settings to try a different instance." action={() => source.refetch()} /> : items.length === 0 ? <State kind="empty" message="No videos are available right now." /> : <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map((item, i) => <VideoCard key={item.videoId || i} item={item} />)}</div>}</main> }

function InvidiousWebFrame({ id, query, onRetry }: { id?: string; query?: string; onRetry?: () => void }) { const mirrors = trpc.invidious.mirrors.useQuery(undefined, { enabled: !staticPagesNeedsBackend }); const source = chooseWebMirror((mirrors.data as Item[] | undefined) || []); if (mirrors.isLoading) return <State kind="loading" message="Finding an Invidious web mirror..." />; if (!source) { const listed = ((mirrors.data as Item[] | undefined) || []).find(item => item.uri)?.uri; const openHref = listed ? webFallbackUrl(listed, { id, query }) : null; return <div className="space-y-3"><State kind="error" message="This video could not be played here. The mirrors either blocked the request or do not allow embedding." action={() => { mirrors.refetch(); onRetry?.(); }} />{openHref ? <a className="inline-block text-sm font-semibold text-primary hover:underline" href={openHref} target="_blank" rel="noreferrer">Open on {new URL(listed!).hostname} ↗</a> : null}</div> } const target = webFallbackUrl(source, { id, query }); return <div className="overflow-hidden rounded-2xl border border-border bg-black"><iframe className="aspect-video w-full" src={target} title={id ? "Invidious video player" : "Invidious search results"} allow="autoplay; fullscreen; picture-in-picture" /><div className="flex flex-wrap items-center justify-between gap-3 bg-muted px-4 py-3 text-xs text-muted-foreground"><span>Using the Invidious web interface at {new URL(source).hostname}.</span><div className="flex items-center gap-3">{onRetry ? <button className="font-semibold text-primary hover:underline" onClick={onRetry}>Retry</button> : null}<a className="font-semibold text-primary hover:underline" href={target} target="_blank" rel="noreferrer">Open on mirror</a></div></div></div> }

function SearchPage({ query }: { query: string }) { const [, navigate] = useLocation(); const search = useSearch(); const searchParams = new URLSearchParams(search); const type = (searchParams.get("type") as "video" | "channel" | "playlist" | "all") || "video"; const currentPage = Number(searchParams.get("page") || 1); const result = trpc.invidious.search.useQuery({ query, type, page: currentPage, mirror: getMirror() }, { enabled: !staticPagesNeedsBackend }); const items = (result.data as Item[] | undefined) ?? []; if (staticPagesNeedsBackend) return <main className="mx-auto max-w-[1250px] px-4 py-6 md:px-8 md:py-8"><State kind="error" message="Search needs a server origin. Open mirror settings to connect your pipeline server." /></main>; return <main className="mx-auto max-w-[1250px] px-4 py-6 md:px-8 md:py-8"><div className="mb-7 flex items-end justify-between"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Search results</p><h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Results for “{query}”</h1></div><Badge variant="outline" className="hidden rounded-full sm:inline-flex">Videos</Badge></div><div className="mb-7 flex flex-wrap gap-2"><Button size="sm" variant={type === "video" ? "secondary" : "outline"} className="rounded-full" onClick={() => navigate(`/search?q=${encodeURIComponent(query)}&type=video`)}>Videos</Button><Button size="sm" variant={type === "channel" ? "secondary" : "outline"} className="rounded-full" onClick={() => navigate(`/search?q=${encodeURIComponent(query)}&type=channel`)}>Channels</Button><Button size="sm" variant={type === "playlist" ? "secondary" : "outline"} className="rounded-full" onClick={() => navigate(`/search?q=${encodeURIComponent(query)}&type=playlist`)}>Playlists</Button><Button size="sm" variant="outline" className="rounded-full" onClick={() => navigate(`/search?q=${encodeURIComponent(query)}&type=${type}&page=${currentPage + 1}`)}>Next page <ChevronRight className="ml-1 h-3.5 w-3.5" /></Button></div>{result.isLoading ? <State kind="loading" message="Searching the open video web..." /> : result.isError ? <InvidiousWebFrame query={query} onRetry={() => result.refetch()} /> : items.length === 0 ? <State kind="empty" message="No videos matched this search." /> : <div className="space-y-5">{items.map((item, i) => <VideoCard key={item.videoId || i} item={item} compact />)}</div>}</main> }

function StreamPlayer({ data, id }: { data: Item; id: string }) { const streams = getPlayableStreams(data); const [selected, setSelected] = useState(0); const [mediaFailed, setMediaFailed] = useState(false); if (!streams.length || mediaFailed) return <InvidiousWebFrame id={id} onRetry={() => { setMediaFailed(false); setSelected((current) => (current + 1) % Math.max(streams.length, 1)); }} />; return <div><video key={streams[selected]?.url} className="aspect-video w-full bg-black" src={streams[selected]?.url} controls playsInline preload="metadata" poster={thumbOf(data)} onError={() => { const next = nextStreamAfterError(selected, streams.length); if (next === null) setMediaFailed(true); else setSelected(next); }}><track kind="captions" /></video><div className="flex flex-wrap items-center justify-between gap-3 bg-muted px-4 py-3"><p className="text-xs text-muted-foreground">Direct playback from the selected Invidious mirror.</p><label className="flex items-center gap-2 text-xs font-semibold">Quality<select value={selected} onChange={event => setSelected(Number(event.target.value))} className="h-8 rounded-lg border border-input bg-background px-2 text-xs">{streams.map((stream, index) => <option value={index} key={`${stream.url}-${index}`}>{stream.label} · {stream.container}</option>)}</select></label></div></div> }

function WatchPage({ id }: { id: string }) { const video = trpc.invidious.video.useQuery({ id, mirror: getMirror() }, { enabled: !staticPagesNeedsBackend }); const data = video.data as Item | undefined; const related = (data?.recommendedVideos || data?.relatedVideos || []) as Item[]; if (staticPagesNeedsBackend) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="Watch pages need a server origin. Open mirror settings to connect your pipeline server." /></main>; const [saved, setSaved] = useState(() => readLocal<Item>(localStorage, "pipeline-saved").some((item: Item) => item.id === id)); useEffect(() => { const history = readLocal<Item>(localStorage, "pipeline-history"); localStorage.setItem("pipeline-history", JSON.stringify([{ id, title: data?.title, thumbnail: data?.videoThumbnails?.[0]?.url, author: data?.author, watchedAt: Date.now() }, ...history.filter((x: Item) => x.id !== id)].slice(0, 50))); }, [id, data?.title, data?.author, data?.videoThumbnails]); if (video.isLoading) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="loading" message="Loading video details..." /></main>; if (video.isError || !data) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="This video could not be loaded." action={() => video.refetch()} /></main>; if (data.unavailable) return <main className="mx-auto max-w-[1100px] px-4 py-8 md:px-8"><Link href="/" className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Back to discover</Link><InvidiousWebFrame id={id} onRetry={() => video.refetch()} /></main>; return <main className="mx-auto max-w-[1350px] px-4 py-6 md:px-8 md:py-8"><Link href="/" className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Back to discover</Link><div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_350px]"><div><div className="overflow-hidden rounded-2xl bg-black shadow-2xl shadow-black/10"><StreamPlayer data={data} id={id} /></div><h1 className="mt-5 font-display text-2xl font-bold leading-tight md:text-3xl">{titleOf(data)}</h1><div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5"><div><p className="font-semibold">{data.author || "Invidious creator"}</p><p className="mt-1 text-sm text-muted-foreground">{formatViews(data.viewCount)} views {data.publishedText ? `· ${data.publishedText}` : ""}</p></div><div className="flex gap-2"><Button variant={saved ? "default" : "secondary"} className="rounded-full" onClick={() => { const next = !saved; setSaved(next); const current = JSON.parse(localStorage.getItem("pipeline-saved") || "[]"); const entry = { id, title: data.title, thumbnail: data.videoThumbnails?.[0]?.url, author: data.author }; localStorage.setItem("pipeline-saved", JSON.stringify(next ? [entry, ...current.filter((item: Item) => item.id !== id)] : current.filter((item: Item) => item.id !== id))); toast.success(next ? "Saved to your library" : "Removed from your library"); }}>{saved ? <Check className="mr-2 h-4 w-4" /> : <Bookmark className="mr-2 h-4 w-4" />}{saved ? "Saved" : "Save"}</Button><Button variant="outline" size="icon" className="rounded-full" onClick={async () => { try { if (!navigator.clipboard) throw new Error("clipboard-unavailable"); await navigator.clipboard.writeText(window.location.href); toast.success("Link copied", { description: "Share this video from your clipboard." }); } catch { toast.error("Copy is unavailable", { description: "Your browser did not grant clipboard access." }); } }}><MoreVertical className="h-4 w-4" /></Button></div></div><details className="mt-5 rounded-xl bg-muted/50 p-4" open><summary className="cursor-pointer text-sm font-semibold">About this video</summary><p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{data.description || "No description provided."}</p></details></div><aside><div className="mb-3 flex items-center justify-between"><h2 className="font-display text-lg font-bold">Up next</h2><span className="text-xs text-muted-foreground">{related.length} videos</span></div><div className="space-y-4">{related.length ? related.slice(0, 8).map((item, i) => <VideoCard key={item.videoId || i} item={item} compact />) : <State kind="empty" message="No related videos found." />}</div></aside></div></main> }

function LocalPage({ kind }: { kind: "history" | "subscriptions" | "library" }) { const [items, setItems] = useState<Item[]>([]); useEffect(() => { const key = kind === "history" ? "pipeline-history" : kind === "subscriptions" ? "pipeline-subscriptions" : "pipeline-saved"; setItems(readLocal<Item>(localStorage, key)); }, [kind]); const title = kind === "history" ? "Watch history" : kind === "subscriptions" ? "Subscriptions" : "Your library"; return <main className="mx-auto max-w-[1250px] px-4 py-8 md:px-8"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Your space</p><h1 className="mt-2 font-display text-3xl font-bold tracking-tight">{title}</h1><p className="mt-2 max-w-xl text-sm text-muted-foreground">{kind === "subscriptions" ? "Follow your favorite channels locally. Subscriptions remain local to this browser." : "Stored privately in this browser. Nothing leaves this browser."}</p><div className="mt-8">{items.length ? kind === "subscriptions" ? <div className="space-y-3">{items.map((item, i) => <div key={item.id || i} className="flex items-center justify-between rounded-2xl border border-border bg-card p-4"><Link href={`/channel/${item.id}`} className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-accent font-display font-bold text-primary">{(item.title || "C").slice(0, 1).toUpperCase()}</span><div><p className="font-semibold">{item.title || "Saved channel"}</p><p className="text-xs text-muted-foreground">Local subscription</p></div></Link><Button variant="ghost" size="sm" onClick={() => { const next = items.filter(entry => entry.id !== item.id); localStorage.setItem("pipeline-subscriptions", JSON.stringify(next)); setItems(next); }}>Remove</Button></div>)}</div> : <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{items.map((item, i) => <VideoCard key={item.id || i} item={{ ...item, videoId: item.id, videoThumbnails: [{ url: item.thumbnail }] }} />)}</div> : <State kind="empty" message={kind === "subscriptions" ? "No local subscriptions yet." : kind === "history" ? "Your watched videos will appear here." : "Saved videos will appear here."} />}</div></main> }

export default function Home() { const [path, navigate] = useLocation(); const searchString = useSearch(); const [sidebarOpen, setSidebarOpen] = useState(false); const params = useMemo(() => new URLSearchParams(searchString), [searchString]); const query = params.get("q") || ""; const route = pageRoute(path); const search = (value: string) => navigate(`/search?q=${encodeURIComponent(value)}`); let content = route === "search" && query ? <SearchPage query={query} /> : route === "watch" ? <WatchPage id={path.split("/")[2]} /> : route === "channel" ? <ChannelPage id={path.split("/")[2]} /> : route === "playlist" ? <PlaylistPage id={path.split("/")[2]} /> : route === "history" ? <LocalPage kind="history" /> : route === "subscriptions" ? <LocalPage kind="subscriptions" /> : route === "library" ? <LocalPage kind="library" /> : <HomeFeed />; return <div className="min-h-screen bg-background text-foreground"><div className="flex min-h-screen"><Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} /><div className="min-w-0 flex-1"><Header onMenu={() => setSidebarOpen(true)} onSearch={search} /><div className="flex justify-end px-4 pt-3 md:px-8"><span className="text-xs font-semibold text-muted-foreground">Local-only mode</span></div>{content}<footer className="border-t border-border/70 px-8 py-7 text-center text-xs text-muted-foreground">pipeline · A thoughtful frontend for the open video web</footer></div></div></div> }

function ChannelPage({ id }: { id: string }) { const channel = trpc.invidious.channel.useQuery({ id, page: 1, mirror: getMirror() }, { enabled: !staticPagesNeedsBackend }); const data = channel.data as Item | undefined; const items = (data?.latestVideos || data?.videos || []) as Item[]; if (staticPagesNeedsBackend) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="Channel pages need a server origin. Open mirror settings to connect your pipeline server." /></main>; if (channel.isLoading) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="loading" message="Loading channel..." /></main>; if (channel.isError || !data) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="This channel could not be loaded." action={() => channel.refetch()} /></main>; return <main className="mx-auto max-w-[1250px] px-4 py-6 md:px-8 md:py-8"><div className="rounded-2xl bg-foreground p-6 text-background md:p-8"><div className="flex items-center gap-4"><div className="grid h-16 w-16 place-items-center rounded-full bg-primary text-2xl font-bold">{(data.author || data.authorId || "C").slice(0, 1).toUpperCase()}</div><div><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Channel</p><h1 className="mt-1 font-display text-2xl font-bold">{data.author || data.authorId || "Untitled channel"}</h1><p className="mt-1 text-sm text-background/60">{formatViews(data.subCount)} subscribers · {formatViews(data.videoCount)} videos</p></div></div><div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-sm leading-relaxed text-background/70">{data.description || "Explore the latest videos from this creator."}</p><Button className="rounded-full bg-background text-foreground hover:bg-background/90" onClick={() => { const current = readLocal<Item>(localStorage, "pipeline-subscriptions"); localStorage.setItem("pipeline-subscriptions", JSON.stringify([...current.filter((item: Item) => item.id !== id), { id, title: data.author || data.authorId } ])); toast.success("Channel saved locally"); }}>Subscribe locally</Button></div></div><div className="mt-8 flex items-center justify-between"><h2 className="font-display text-xl font-bold">Latest videos</h2><Badge variant="secondary" className="rounded-full">{items.length} videos</Badge></div>{items.length ? <div className="mt-5 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">{items.map((item, i) => <VideoCard key={item.videoId || i} item={item} />)}</div> : <div className="mt-5"><State kind="empty" message="This channel has no videos to show." /></div>}</main> }

function PlaylistPage({ id }: { id: string }) { const playlist = trpc.invidious.playlist.useQuery({ id, page: 1, mirror: getMirror() }, { enabled: !staticPagesNeedsBackend }); const data = playlist.data as Item | undefined; const items = (data?.videos || data?.playlistVideos || []) as Item[]; if (staticPagesNeedsBackend) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="Playlist pages need a server origin. Open mirror settings to connect your pipeline server." /></main>; if (playlist.isLoading) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="loading" message="Loading playlist..." /></main>; if (playlist.isError || !data) return <main className="mx-auto max-w-[1250px] px-4 py-8"><State kind="error" message="This playlist could not be loaded." action={() => playlist.refetch()} /></main>; return <main className="mx-auto max-w-[1250px] px-4 py-6 md:px-8 md:py-8"><div className="grid gap-6 rounded-2xl bg-accent p-6 md:grid-cols-[240px_1fr] md:p-8"><div className="relative aspect-video overflow-hidden rounded-xl bg-foreground/10"><img src={data.playlistThumbnail || thumbOf(items[0] || {})} alt="" className="h-full w-full object-cover" /><div className="absolute inset-x-0 bottom-0 bg-black/60 p-3 text-xs font-bold text-white">{items.length} videos</div></div><div className="flex flex-col justify-center"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Playlist queue</p><h1 className="mt-2 font-display text-3xl font-bold">{data.title || "Untitled playlist"}</h1><p className="mt-2 text-sm text-muted-foreground">{data.author || "Invidious creator"}</p><p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground">{data.description || "A queue of videos curated for a longer viewing session."}</p></div></div><div className="mt-8 flex items-center justify-between"><h2 className="font-display text-xl font-bold">In this playlist</h2><span className="text-sm text-muted-foreground">Queue</span></div><div className="mt-5 space-y-4">{items.length ? items.map((item, i) => <div key={item.videoId || i} className="flex items-start gap-3"><span className="w-5 pt-3 text-center text-xs text-muted-foreground">{i + 1}</span><div className="min-w-0 flex-1"><VideoCard item={item} compact /></div></div>) : <State kind="empty" message="This playlist is empty." />}</div></main> }
