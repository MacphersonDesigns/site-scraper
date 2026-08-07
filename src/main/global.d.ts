import type { Project, ProjectConfig, ProgressDetails } from '../types';

/**
 * API exposed to the renderer process via contextBridge in preload.ts.
 */
export interface ScraperAPI {
  // Project CRUD
  getProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  createProject(
    config: Omit<ProjectConfig, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Project>;
  updateProject(
    id: string,
    updates: Partial<ProjectConfig>
  ): Promise<Project | undefined>;
  deleteProject(id: string): Promise<boolean>;

  // Scraping
  runProject(id: string): Promise<void>;

  // Real-time event listeners (return unsubscribe functions)
  onProgress(
    callback: (
      projectId: string,
      progress: number,
      status: string,
      details?: ProgressDetails
    ) => void
  ): () => void;
  onLog(
    callback: (
      projectId: string,
      level: 'info' | 'success' | 'warning' | 'error',
      message: string
    ) => void
  ): () => void;

  // Shell / filesystem helpers
  openOutputFolder(projectId: string): Promise<void>;
  selectOutputDirectory(): Promise<string | undefined>;

  // Menu events
  onMenuNewProject(callback: () => void): () => void;
}

declare global {
  interface Window {
    scraperAPI: ScraperAPI;
  }
}
