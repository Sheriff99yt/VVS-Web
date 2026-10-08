'use client';

import { useCallback } from 'react';
import { patchProjectCodegenDefaults, type TargetLanguage, type TargetFileExtensions } from '@vvs/graph-types';
import { useProject } from '@/contexts/ProjectContext';
import { useGraphWorkspace } from '@/contexts/GraphWorkspaceContext';

/** Explicit settings only. Snapshot/history restoration uses the raw setters. */
export function useProjectCodegenTransactions() {
  const { targetLanguage, targetFileExtensions, functions, setTargetLanguage, setTargetFileExtensions, setCompileState } = useProject();
  const { getDocuments, pushHistory, patchAllDocuments } = useGraphWorkspace();
  const applyDefaults = useCallback((language: TargetLanguage, extensions: TargetFileExtensions) => {
    if (language === targetLanguage && JSON.stringify(extensions) === JSON.stringify(targetFileExtensions)) return;
    const documents = getDocuments();
    if (documents) {
      const result = patchProjectCodegenDefaults(documents, functions, { targetLanguage, targetFileExtensions }, { targetLanguage: language, targetFileExtensions: extensions });
      pushHistory('Change project codegen defaults');
      patchAllDocuments(() => result.documents, { preserveHistory: true, affectedTabIds: result.affectedTabIds });
    }
    setTargetLanguage(language);
    setTargetFileExtensions(extensions);
    setCompileState('dirty');
  }, [targetLanguage, targetFileExtensions, functions, getDocuments, pushHistory, patchAllDocuments, setTargetLanguage, setTargetFileExtensions, setCompileState]);
  return {
    setProjectTargetLanguage: useCallback((language: TargetLanguage) => applyDefaults(language, targetFileExtensions), [applyDefaults, targetFileExtensions]),
    setProjectTargetFileExtension: useCallback((extension: string) => applyDefaults(targetLanguage, { ...targetFileExtensions, [targetLanguage]: extension }), [applyDefaults, targetLanguage, targetFileExtensions]),
  };
}
