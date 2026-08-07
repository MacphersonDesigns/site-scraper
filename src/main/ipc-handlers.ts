import { ipcMain, shell, dialog, BrowserWindow } from 'electron';
import * as path from 'path';
import type { ProjectConfig } from '../types';
import {
  getAllProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  runProject,
  cancelProject,
  setProgressCallback,
  setLogCallback,
  loadProjects,
} from '../project-manager';

/**
 * Resolve the scraped-data directory for a given project.
 * Mirrors the logic in project-manager.ts.
 */
function getProjectDir(projectName: string): string {
  const sanitized = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 50) || 'unnamed';
  return path.resolve('scraped-data', sanitized);
}

/**
 * Helper: send a message to the focused (or first available) BrowserWindow.
 */
function sendToRenderer(channel: string, ...args: unknown[]): void {
  const windows = BrowserWindow.getAllWindows();
  for (const win of windows) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  }
}

/**
 * Register all IPC handlers that map to the REST API surface.
 * Must be called once from the main process before any renderer attempts
 * to invoke these channels.
 */
export function registerIpcHandlers(): void {
  // Ensure projects are loaded into memory
  loadProjects();

  // Wire up progress and log callbacks so they forward to the renderer
  setProgressCallback((projectId, progress, status, details) => {
    sendToRenderer('scraper:progress', projectId, progress, status, details);
  });

  setLogCallback((projectId, level, message) => {
    sendToRenderer('scraper:log', projectId, level, message);
  });

  // ---- Project CRUD ----

  ipcMain.handle('scraper:getProjects', () => {
    return getAllProjects();
  });

  ipcMain.handle('scraper:getProject', (_event, id: string) => {
    return getProject(id);
  });

  ipcMain.handle(
    'scraper:createProject',
    (
      _event,
      config: Omit<ProjectConfig, 'id' | 'createdAt' | 'updatedAt'>
    ) => {
      return createProject(config);
    }
  );

  ipcMain.handle(
    'scraper:updateProject',
    (_event, id: string, updates: Partial<ProjectConfig>) => {
      return updateProject(id, updates);
    }
  );

  ipcMain.handle('scraper:deleteProject', (_event, id: string) => {
    return deleteProject(id);
  });

  // ---- Run scraper ----

  ipcMain.handle('scraper:runProject', (_event, id: string) => {
    const project = getProject(id);
    if (!project) {
      throw new Error(`Project not found: ${id}`);
    }
    if (project.status === 'running') {
      throw new Error('Project is already running');
    }
    // Fire and forget; progress is streamed via the callback above
    runProject(id).catch((err) => {
      console.error('runProject error:', err);
    });
  });

  ipcMain.handle('scraper:cancelProject', (_event, id: string) => {
    return cancelProject(id);
  });

  // ---- Shell helpers ----

  ipcMain.handle('scraper:openOutputFolder', (_event, projectId: string) => {
    const project = getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const dir = getProjectDir(project.name);
    return shell.openPath(dir);
  });

  ipcMain.handle('scraper:selectOutputDirectory', async () => {
    const focused = BrowserWindow.getFocusedWindow();
    if (!focused) return undefined;

    const result = await dialog.showOpenDialog(focused, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select Output Directory',
    });

    if (result.canceled || result.filePaths.length === 0) {
      return undefined;
    }
    return result.filePaths[0];
  });
}
