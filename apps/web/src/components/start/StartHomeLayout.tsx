'use client';

import React from 'react';
import {
  FolderOpen,
  FilePlus,
  Upload,
  Clock,
  Trash2,
  ChevronRight,
  FolderPlus,
  FolderSearch,
  Layers,
} from 'lucide-react';
import { StandaloneTopBar } from '@/components/layout/StandaloneTopBar';
import { StartActivityRail } from '@/components/start/StartActivityRail';
import { ProjectFolderBrowserModal } from '@/components/start/ProjectFolderBrowserModal';
import { Tooltip } from '@/components/ui/Tooltip';
import { START_POSITIONING_LINE } from '@/lib/startCopy';
import {
  USABILITY_EXAMPLE_TESTS,
  type UsabilityTestLevel,
} from '@/lib/usabilityExampleProjects';
import type { StartLocalActivityId } from '@/lib/startActivity';
import type { RecentProjectEntry } from '@/types/projectRegistry';
import { isFolderRecentEntry } from '@/types/projectRegistry';

const SOURCE_LABEL: Record<RecentProjectEntry['source'], string> = {
  new: 'New',
  recent: 'Saved',
  import: 'Imported',
  template: 'Template',
  demo: 'Demo',
  test: 'Test Project',
};

const SIDEBAR_BTN =
  'w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[13px] text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100 transition-colors text-left';

const MAIN_BTN =
  'inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-zinc-600 text-sm text-zinc-300 transition-colors';

type FolderBrowserState = {
  handle: FileSystemDirectoryHandle;
  projectName: string;
} | null;

export function StartHomeLayout({
  fileInputRef,
  folderPickerReady,
  recent,
  folderBrowser,
  startActivity,
  sidebarOpen,
  setStartActivity,
  setSidebarOpen,
  setFolderBrowser,
  onNewProject,
  onNewProjectFolder,
  onOpenProjectFolder,
  onImportFile,
  onImportSource,
  onOpenUsabilityTest,
  onOpenRecent,
  onDeleteProject,
  onOpenProjectDirectory,
  formatRelative,
}: {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  folderPickerReady: boolean;
  recent: RecentProjectEntry[];
  folderBrowser: FolderBrowserState;
  startActivity: StartLocalActivityId;
  sidebarOpen: boolean;
  setStartActivity: (id: StartLocalActivityId) => void;
  setSidebarOpen: (open: boolean) => void;
  setFolderBrowser: React.Dispatch<React.SetStateAction<FolderBrowserState>>;
  onNewProject: () => void;
  onNewProjectFolder: () => void;
  onOpenProjectFolder: () => void;
  onImportSource: () => void;
  onImportFile: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenUsabilityTest: (level: UsabilityTestLevel) => void;
  onOpenRecent: (entry: RecentProjectEntry) => void;
  onDeleteProject: (e: React.MouseEvent, entry: RecentProjectEntry) => void;
  onOpenProjectDirectory: (e: React.MouseEvent, entry: RecentProjectEntry) => void;
  formatRelative: (iso: string) => string;
}) {
  const sidebarTitle = startActivity === 'examples' ? 'Examples' : 'Start';

  return (
    <div className="h-screen bg-zinc-950 text-zinc-300 flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.vvs.json,application/json"
        className="hidden"
        onChange={onImportFile}
      />

      <StandaloneTopBar />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <StartActivityRail
          active={startActivity}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          onLocalActivity={(id) => {
            setStartActivity(id);
            setSidebarOpen(true);
          }}
        />

        {sidebarOpen ? (
          <aside className="hidden sm:flex w-60 shrink-0 border-r border-zinc-800 bg-zinc-950 flex-col min-h-0">
            <div className="h-9 px-3 flex items-center text-[11px] font-semibold uppercase tracking-widest text-zinc-500 border-b border-zinc-800 shrink-0">
              {sidebarTitle}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
              {startActivity === 'start' ? (
                <>
                  {folderPickerReady ? (
                    <>
                      <button type="button" onClick={onNewProjectFolder} className={SIDEBAR_BTN}>
                        <FolderPlus size={14} className="text-emerald-400 shrink-0" />
                        New in folder
                      </button>
                      <button type="button" onClick={onOpenProjectFolder} className={SIDEBAR_BTN}>
                        <FolderOpen size={14} className="text-blue-400 shrink-0" />
                        Open folder
                      </button>
                    </>
                  ) : null}
                  <button type="button" onClick={onImportSource} className={SIDEBAR_BTN}><Upload size={16} />Import source…</button>
                  <button type="button" onClick={onNewProject} className={SIDEBAR_BTN}>
                    <FilePlus size={14} className="text-emerald-400 shrink-0" />
                    New blank
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={SIDEBAR_BTN}
                  >
                    <Upload size={14} className="text-blue-400 shrink-0" />
                    Open file
                  </button>
                  <div className="pt-3 mt-2 border-t border-zinc-800 text-[11px] font-semibold uppercase tracking-widest text-zinc-600 px-2 py-2">
                    Recent
                  </div>
                  {recent.length > 0 && (
                    recent.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => onOpenRecent(entry)}
                        className={SIDEBAR_BTN}
                        title={
                          isFolderRecentEntry(entry) && entry.folderLabel
                            ? `${entry.folderLabel} / ${entry.moduleName}`
                            : entry.moduleName
                        }
                      >
                        <FolderOpen size={14} className="text-zinc-500 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">
                            {isFolderRecentEntry(entry) && entry.folderLabel
                              ? `${entry.folderLabel} / ${entry.moduleName}`
                              : entry.moduleName}
                          </span>
                          <span className="block text-[10px] text-zinc-600 truncate">
                            {formatRelative(entry.savedAt)}
                          </span>
                        </span>
                      </button>
                    ))
                  )}
                </>
              ) : null}

              {startActivity === 'examples' ? (
                USABILITY_EXAMPLE_TESTS.map((fixture) => (
                  <button
                    key={fixture.id}
                    type="button"
                    onClick={() => onOpenUsabilityTest(fixture.level)}
                    className={SIDEBAR_BTN}
                  >
                    <Layers size={14} className="text-zinc-500 shrink-0" />
                    {fixture.title}
                  </button>
                ))
              ) : null}
            </div>
          </aside>
        ) : null}

        <main className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-4 py-6 sm:px-8 sm:py-8 space-y-8">
            {startActivity === 'start' ? (
              <>
                <StartHero
                  compact={recent.length > 0}
                  onTrySimple={() => onOpenUsabilityTest('simple')}
                />
                <div className={sidebarOpen ? 'sm:hidden' : undefined}>
                  <StartActionButtons
                    folderPickerReady={folderPickerReady}
                    fileInputRef={fileInputRef}
                    onImportSource={onImportSource}
                    onNewProject={onNewProject}
                    onNewProjectFolder={onNewProjectFolder}
                    onOpenProjectFolder={onOpenProjectFolder}
                  />
                </div>
                <RecentProjectsPanel
                  recent={recent}
                  folderPickerReady={folderPickerReady}
                  onOpenRecent={onOpenRecent}
                  onDeleteProject={onDeleteProject}
                  onOpenProjectDirectory={onOpenProjectDirectory}
                  formatRelative={formatRelative}
                />
                <footer className="border-t border-zinc-800 pt-4 text-sm text-zinc-400">
                  <p>
                    VVS Web grew out of Vision Visual Scripting (VVS), a graduation project.{' '}
                    <a
                      href="https://github.com/Sheriff99yt/Vision_Visual_Scripting"
                      className="text-zinc-200 underline underline-offset-4 hover:text-white"
                    >
                      Explore the original VVS repository
                    </a>
                    .
                  </p>
                </footer>
              </>
            ) : null}

            {startActivity === 'examples' ? (
              <ExamplesPanel onOpenUsabilityTest={onOpenUsabilityTest} />
            ) : null}
          </div>
        </main>
      </div>

      {folderBrowser ? (
        <ProjectFolderBrowserModal
          handle={folderBrowser.handle}
          projectName={folderBrowser.projectName}
          onClose={() => setFolderBrowser(null)}
        />
      ) : null}
    </div>
  );
}

function StartHero({
  compact,
  onTrySimple,
}: {
  compact: boolean;
  onTrySimple: () => void;
}) {
  if (compact) {
    return (
      <section className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-zinc-400 max-w-xl leading-relaxed">{START_POSITIONING_LINE}</p>
        <button
          type="button"
          onClick={onTrySimple}
          className="inline-flex items-center gap-1 text-sm text-indigo-300 hover:text-indigo-200 transition-colors shrink-0"
        >
          Open Simple example
          <ChevronRight size={14} />
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-4 max-w-2xl">
      <h1 className="text-2xl font-semibold text-zinc-100 tracking-tight leading-snug">
        {START_POSITIONING_LINE}
      </h1>
      <p className="text-sm text-zinc-400 leading-relaxed">
        Open a sample graph, inspect its nodes, and see the generated source in the Code panel.
      </p>
      <button
        type="button"
        onClick={onTrySimple}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:border-indigo-400/60 text-sm text-indigo-200 transition-colors"
      >
        Open Simple example
        <ChevronRight size={16} />
      </button>
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4" aria-label="Example graph and generated code">
        <p className="text-[11px] uppercase tracking-widest text-zinc-500 mb-3">From graph to code</p>
        <div className="grid gap-3 sm:grid-cols-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-zinc-300">
            <span className="rounded border border-indigo-500/30 px-2 py-1.5">Branch · ready</span>
            <ChevronRight size={14} className="text-zinc-600" aria-hidden="true" />
            <span className="rounded border border-emerald-500/30 px-2 py-1.5">Print String · Ready</span>
          </div>
          <code className="block whitespace-pre-wrap rounded border border-zinc-800 bg-zinc-950 p-2 text-zinc-400">{'if (ready) {\n  console.log("Ready");\n}'}</code>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">Illustrative JavaScript mapping. Open the example to inspect the real graph and output.</p>
      </div>
    </section>
  );
}

function StartActionButtons({
  folderPickerReady,
  fileInputRef,
  onImportSource,
  onNewProject,
  onNewProjectFolder,
  onOpenProjectFolder,
}: {
  folderPickerReady: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onImportSource: () => void;
  onNewProject: () => void;
  onNewProjectFolder: () => void;
  onOpenProjectFolder: () => void;
}) {
  return (
    <section>
      <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-widest mb-3">Start</h2>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onImportSource} className={MAIN_BTN}><Upload size={16} />Import source…</button>
        {folderPickerReady ? (
          <>
            <button
              type="button"
              onClick={onNewProjectFolder}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-500/50 text-sm text-emerald-200 transition-colors"
            >
              <FolderPlus size={16} className="text-emerald-400" />
              New project in folder
            </button>
            <button type="button" onClick={onOpenProjectFolder} className={MAIN_BTN}>
              <FolderOpen size={16} className="text-blue-400" />
              Open project folder
            </button>
          </>
        ) : null}
        <button type="button" onClick={onNewProject} className={MAIN_BTN}>
          <FilePlus size={16} className="text-emerald-400" />
          New blank project
        </button>
        <button type="button" onClick={() => fileInputRef.current?.click()} className={MAIN_BTN}>
          <Upload size={16} className="text-blue-400" />
          Open file
        </button>
      </div>
    </section>
  );
}

function RecentProjectsPanel({
  recent,
  folderPickerReady,
  onOpenRecent,
  onDeleteProject,
  onOpenProjectDirectory,
  formatRelative,
}: {
  recent: RecentProjectEntry[];
  folderPickerReady: boolean;
  onOpenRecent: (entry: RecentProjectEntry) => void;
  onDeleteProject: (e: React.MouseEvent, entry: RecentProjectEntry) => void;
  onOpenProjectDirectory: (e: React.MouseEvent, entry: RecentProjectEntry) => void;
  formatRelative: (iso: string) => string;
}) {
  return (
    <section>
      <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-widest flex items-center gap-2 mb-3">
        <Clock size={14} /> Recent projects
      </h2>
      {recent.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-6">
          <p className="text-sm text-zinc-400">Your projects will appear here after you save them.</p>
          <p className="mt-1 text-xs text-zinc-500">Start with the Simple example above or create a blank project.</p>
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800 overflow-hidden divide-y divide-zinc-800">
          {recent.map((entry) => (
            <div
              key={entry.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpenRecent(entry)}
              onKeyDown={(e) => e.key === 'Enter' && onOpenRecent(entry)}
              className="w-full flex items-center gap-4 px-4 py-3 hover:bg-zinc-900 transition-colors text-left group cursor-pointer"
            >
              <FolderOpen size={18} className="text-zinc-500 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-zinc-200 truncate">
                  {isFolderRecentEntry(entry) && entry.folderLabel
                    ? `${entry.folderLabel} / ${entry.moduleName}`
                    : entry.moduleName}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {formatRelative(entry.savedAt)}
                  {isFolderRecentEntry(entry) ? (
                    <span className="ml-2 text-zinc-600">Folder</span>
                  ) : (
                    <span className="ml-2 text-zinc-600">Browser</span>
                  )}
                  {entry.source !== 'recent' && !isFolderRecentEntry(entry) ? (
                    <span className="ml-2 text-zinc-600">{SOURCE_LABEL[entry.source]}</span>
                  ) : null}
                </div>
              </div>
              {folderPickerReady ? (
                <Tooltip
                  content={
                    isFolderRecentEntry(entry)
                      ? 'Browse project folder'
                      : 'Save to folder on disk and browse'
                  }
                  placement="top"
                >
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => onOpenProjectDirectory(e, entry)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onOpenProjectDirectory(e as unknown as React.MouseEvent, entry);
                      }
                    }}
                    className="p-1.5 text-zinc-500 hover:text-blue-400 rounded transition-colors shrink-0 opacity-70 group-hover:opacity-100"
                  >
                    <FolderSearch size={14} />
                  </span>
                </Tooltip>
              ) : null}
              <Tooltip content="Delete project" placement="top">
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => onDeleteProject(e, entry)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onDeleteProject(e as unknown as React.MouseEvent, entry);
                  }}
                  className="p-1.5 text-zinc-600 hover:text-red-400 rounded transition-colors opacity-70 group-hover:opacity-100"
                >
                  <Trash2 size={14} />
                </span>
              </Tooltip>
              <ChevronRight size={16} className="text-zinc-600 shrink-0" />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ExamplesPanel({
  onOpenUsabilityTest,
}: {
  onOpenUsabilityTest: (level: UsabilityTestLevel) => void;
}) {
  return (
    <section>
      <h2 className="text-xs font-semibold text-zinc-500 uppercase tracking-widest mb-4 flex items-center gap-2">
        <Layers size={14} /> Examples
      </h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {USABILITY_EXAMPLE_TESTS.map((fixture) => (
          <button
            key={fixture.id}
            type="button"
            onClick={() => onOpenUsabilityTest(fixture.level)}
            className={`rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 hover:border-zinc-600 hover:bg-zinc-900 transition-colors text-left group h-full flex flex-col ${
              fixture.id === 'simple' ? 'md:col-span-2' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[10px] uppercase tracking-wide font-bold px-2 py-0.5 rounded ${
                  fixture.level === 'simple'
                    ? 'text-emerald-400 bg-emerald-500/10'
                    : fixture.level === 'complex'
                      ? 'text-indigo-400 bg-indigo-500/10'
                      : 'text-amber-400 bg-amber-500/10'
                }`}
              >
                {fixture.level === 'simple'
                  ? 'Baseline'
                  : fixture.level === 'complex'
                    ? 'All langs'
                    : 'Most langs'}
              </span>
              <span className="text-[11px] text-zinc-600 font-mono">{fixture.moduleName}</span>
            </div>
            <h3 className="text-sm font-semibold text-zinc-100 mt-2 group-hover:text-white transition-colors">
              {fixture.title}
            </h3>
            <p className="text-xs text-zinc-500 mt-1 line-clamp-2 flex-1">{fixture.description}</p>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {fixture.highlights.map((tag) => (
                <span key={tag} className="text-[10px] text-zinc-500 bg-zinc-800/80 px-2 py-0.5 rounded">
                  {tag}
                </span>
              ))}
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs text-zinc-500 group-hover:text-zinc-300 transition-colors">
              Open
              <ChevronRight size={12} />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
