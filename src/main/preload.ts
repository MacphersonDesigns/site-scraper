import { contextBridge, ipcRenderer } from 'electron';
import type { Project, ProjectConfig } from '../types';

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
  cancelProject(id: string): Promise<boolean>;

  // Event listeners for real-time updates
  onProgress(
    callback: (
      projectId: string,
      progress: number,
      status: string,
      details?: unknown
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

const scraperAPI: ScraperAPI = {
  // ---- Project CRUD ----
  getProjects: () => ipcRenderer.invoke('scraper:getProjects'),

  getProject: (id: string) => ipcRenderer.invoke('scraper:getProject', id),

  createProject: (
    config: Omit<ProjectConfig, 'id' | 'createdAt' | 'updatedAt'>
  ) => ipcRenderer.invoke('scraper:createProject', config),

  updateProject: (id: string, updates: Partial<ProjectConfig>) =>
    ipcRenderer.invoke('scraper:updateProject', id, updates),

  deleteProject: (id: string) =>
    ipcRenderer.invoke('scraper:deleteProject', id),

  // ---- Scraping ----
  runProject: (id: string) => ipcRenderer.invoke('scraper:runProject', id),

  cancelProject: (id: string) => ipcRenderer.invoke('scraper:cancelProject', id),

  // ---- Real-time event listeners ----
  onProgress: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      projectId: string,
      progress: number,
      status: string,
      details?: unknown
    ) => {
      callback(projectId, progress, status, details);
    };
    ipcRenderer.on('scraper:progress', handler);
    // Return an unsubscribe function
    return () => {
      ipcRenderer.removeListener('scraper:progress', handler);
    };
  },

  onLog: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      projectId: string,
      level: 'info' | 'success' | 'warning' | 'error',
      message: string
    ) => {
      callback(projectId, level, message);
    };
    ipcRenderer.on('scraper:log', handler);
    // Return an unsubscribe function
    return () => {
      ipcRenderer.removeListener('scraper:log', handler);
    };
  },

  // ---- Shell / filesystem helpers ----
  openOutputFolder: (projectId: string) =>
    ipcRenderer.invoke('scraper:openOutputFolder', projectId),

  selectOutputDirectory: () =>
    ipcRenderer.invoke('scraper:selectOutputDirectory'),

  // ---- Menu events ----
  onMenuNewProject: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('menu:newProject', handler);
    return () => {
      ipcRenderer.removeListener('menu:newProject', handler);
    };
  },
};

contextBridge.exposeInMainWorld('scraperAPI', scraperAPI);
