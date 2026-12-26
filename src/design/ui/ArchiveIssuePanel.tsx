import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Download, FolderArchive, Loader2, Play, Sparkles } from "lucide-react";
import {
  extractReleaseSearchQuery,
  searchPlayableAlternatives,
  type Album,
  type AlbumIssue,
  type ArchiveMemberInfo,
  type PlayableAlternative,
} from "../../lib/archive";
import { fmtBytes, plural } from "../util";
import { Cover } from "./Cover";

interface Props {
  albumId: string;
  albumTitle: string;
  albumCreator?: string;
  issue: AlbumIssue;
  /** Открыть найденную играемую версию в текущей модалке. */
  onOpenAlternative: (album: Album) => void;
  /** Сразу включить найденную играемую версию. */
  onPlayAlternative: (alt: PlayableAlternative) => void;
}

interface FolderGroup {
  folder: string;
  files: ArchiveMemberInfo[];
  totalSize: number;
  audioCount: number;
}

const AUDIO_EXT_RE = /\.(?:mp3|mp2|flac|ogg|oga|opus|m4a|mp4|aac|wav|wv)$/i;

function sourceBadge(source: PlayableAlternative["source"]): string {
  if (source === "zip") return "ZIP";
  if (source === "archive") return "RAR/TAR";
  if (source === "cd-image") return "CD/CUE";
  return "Аудио";
}

function groupArchiveMembers(members: ArchiveMemberInfo[]): FolderGroup[] {
  const map = new Map<string, FolderGroup>();
  for (const m of members) {
    const idx = m.name.lastIndexOf("/");
    const folder = idx > 0 ? m.name.slice(0, idx) : "Корень архива";
    let group = map.get(folder);
    if (!group) {
      group = { folder, files: [], totalSize: 0, audioCount: 0 };
      map.set(folder, group);
    }
    group.files.push(m);
    group.totalSize += m.size || 0;
    if (AUDIO_EXT_RE.test(m.name)) group.audioCount += 1;
  }
  return [...map.values()].sort((a, b) => a.folder.localeCompare(b.folder, undefined, { numeric: true }));
}

export function ArchiveIssuePanel({
  albumId,
  albumTitle,
  albumCreator,
  issue,
  onOpenAlternative,
  onPlayAlternative,
}: Props) {
  const [showContents, setShowContents] = useState(false);
  const [loadingAlts, setLoadingAlts] = useState(false);
  const [alts, setAlts] = useState<PlayableAlternative[]>([]);
  const [searchedAlts, setSearchedAlts] = useState(false);

  const searchQuery = useMemo(
    () => extractReleaseSearchQuery(albumTitle, albumCreator),
    [albumTitle, albumCreator],
  );

  const canSearchAlts = (issue.kind === "archive" || issue.kind === "unsupported") && searchQuery.length >= 2;

  useEffect(() => {
    if (!canSearchAlts) {
      setAlts([]);
      setLoadingAlts(false);
      setSearchedAlts(false);
      return;
    }
    const ctl = new AbortController();
    setLoadingAlts(true);
    setAlts([]);
    setSearchedAlts(false);
    searchPlayableAlternatives(albumId, albumTitle, albumCreator, ctl.signal)
      .then((res) => {
        if (!ctl.signal.aborted) {
          setAlts(res);
          setSearchedAlts(true);
        }
      })
      .catch(() => {
        if (!ctl.signal.aborted) setSearchedAlts(true);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingAlts(false);
      });
    return () => ctl.abort();
  }, [albumId, albumTitle, albumCreator, canSearchAlts]);

  const groups = useMemo(() => groupArchiveMembers(issue.members ?? []), [issue.members]);
  const totalAudioCount = useMemo(
    () => (issue.members ?? []).filter((m) => AUDIO_EXT_RE.test(m.name)).length,
    [issue.members],
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-warn/12 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{issue.title}</span>
          {issue.archiveSize ? (
            <span className="rounded-full bg-current/10 px-2 py-0.5 text-[11px] font-semibold tnum opacity-80">
              {fmtBytes(issue.archiveSize)}
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 leading-relaxed text-muted">{issue.detail}</p>
        {(issue.archiveUrl || issue.torrentUrl) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {issue.archiveUrl && (
              <a
                href={issue.archiveUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-sm btn-pill"
              >
                <Download size={14} /> Скачать {issue.label}
                {issue.archiveSize ? ` · ${fmtBytes(issue.archiveSize)}` : ""}
              </a>
            )}
            {issue.torrentUrl && (
              <a
                href={issue.torrentUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-sm btn-pill"
              >
                <Download size={14} /> Торрент
              </a>
            )}
          </div>
        )}
      </div>

      {canSearchAlts && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 text-sm font-bold">
              <Sparkles size={15} className="text-accent" />
              Играемые версии на Archive.org
            </div>
            <span className="truncate rounded-full bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-muted">
              {searchQuery}
            </span>
          </div>

          {loadingAlts ? (
            <div className="card flex items-center justify-center gap-2 py-6 text-sm text-muted">
              <Loader2 size={16} className="animate-spin text-accent" />
              Ищем и проверяем рабочие копии…
            </div>
          ) : alts.length > 0 ? (
            <ul className="card divide-y divide-line/60 p-1.5">
              {alts.map((alt) => (
                <li key={alt.album.id} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2">
                  <button
                    type="button"
                    onClick={() => onOpenAlternative(alt.album)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Cover
                      s={{ name: alt.album.title, logo: alt.cover || alt.album.cover, icon: "g:disc" }}
                      size={44}
                      radius={12}
                      className="shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{alt.album.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {[
                          alt.album.year,
                          `${alt.trackCount} ${plural(alt.trackCount, "трек", "трека", "треков")}`,
                          sourceBadge(alt.source),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlayAlternative(alt)}
                    className="btn btn-tint btn-sm btn-pill shrink-0"
                    aria-label={`Слушать ${alt.album.title}`}
                  >
                    <Play size={13} fill="currentColor" strokeWidth={0} /> Слушать
                  </button>
                </li>
              ))}
            </ul>
          ) : searchedAlts ? (
            <div className="card px-4 py-3 text-xs text-muted">
              Других открытых играемых копий по запросу «{searchQuery}» сейчас не нашлось.
            </div>
          ) : null}
        </section>
      )}

      {groups.length > 0 && (
        <section className="card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowContents((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-surface-2/60"
            aria-expanded={showContents}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <FolderArchive size={16} className="shrink-0 text-muted" />
              <div className="min-w-0">
                <div className="text-sm font-semibold">Что внутри архива</div>
                <div className="text-xs text-muted">
                  {[
                    groups.length > 1 ? `${groups.length} ${plural(groups.length, "папка", "папки", "папок")}` : "",
                    totalAudioCount ? `${totalAudioCount} ${plural(totalAudioCount, "аудиофайл", "аудиофайла", "аудиофайлов")}` : "",
                    issue.totalMembers && issue.members && issue.totalMembers > issue.members.length
                      ? `показаны первые ${issue.members.length} из ${issue.totalMembers}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
            </div>
            {showContents ? <ChevronUp size={16} className="shrink-0 text-muted" /> : <ChevronDown size={16} className="shrink-0 text-muted" />}
          </button>

          {showContents && (
            <ul className="max-h-72 divide-y divide-line/60 overflow-y-auto border-t border-line/60 px-2 py-1.5">
              {groups.slice(0, 80).map((g) => (
                <li key={g.folder} className="rounded-xl px-2.5 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-semibold">{g.folder}</span>
                    <span className="shrink-0 text-muted tnum">
                      {[
                        g.audioCount ? `${g.audioCount} аудио` : `${g.files.length} файл.`,
                        g.totalSize ? fmtBytes(g.totalSize) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                </li>
              ))}
              {groups.length > 80 && (
                <li className="px-2.5 py-2 text-center text-xs text-muted">
                  И ещё {groups.length - 80} {plural(groups.length - 80, "папка", "папки", "папок")}…
                </li>
              )}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
