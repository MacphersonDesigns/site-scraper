// ================================================
// SITE SCRAPER — UI Application
// ================================================

const IS_ELECTRON = typeof window !== 'undefined' && !!window.scraperAPI;
const API_BASE = '/api';

// ---- API abstraction (HTTP vs Electron IPC) ----
const api = IS_ELECTRON ? {
  async getProjects() { return window.scraperAPI.getProjects(); },
  async createProject(data) { return window.scraperAPI.createProject(data); },
  async updateProject(id, data) { return window.scraperAPI.updateProject(id, data); },
  async deleteProject(id) { return window.scraperAPI.deleteProject(id); },
  async runProject(id) { return window.scraperAPI.runProject(id); },
  async cancelProject(id) { return window.scraperAPI.cancelProject(id); },
  async openProjectFolder(id) { return window.scraperAPI.openOutputFolder(id); },
} : {
  async getProjects() {
    const r = await fetch(`${API_BASE}/projects`);
    if (!r.ok) throw new Error('Failed to load projects');
    return r.json();
  },
  async createProject(data) {
    const r = await fetch(`${API_BASE}/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!r.ok) { const e = await r.json(); throw new Error(e.error || 'Failed to save project'); }
    return r.json();
  },
  async updateProject(id, data) {
    const r = await fetch(`${API_BASE}/projects/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    if (!r.ok) { const e = await r.json(); throw new Error(e.error || 'Failed to save project'); }
    return r.json();
  },
  async deleteProject(id) {
    const r = await fetch(`${API_BASE}/projects/${id}`, { method: 'DELETE' });
    if (!r.ok) { const e = await r.json(); throw new Error(e.error || 'Failed to delete project'); }
    return r.json();
  },
  async runProject(id) {
    const r = await fetch(`${API_BASE}/projects/${id}/run`, { method: 'POST' });
    if (!r.ok) { const e = await r.json(); throw new Error(e.error || 'Failed to start project'); }
    return r.json();
  },
  async cancelProject(id) {
    const r = await fetch(`${API_BASE}/projects/${id}/cancel`, { method: 'POST' });
    if (!r.ok) { const e = await r.json(); throw new Error(e.error || 'Failed to cancel project'); }
    return r.json();
  },
};

let projects = [];
let eventSource = null;
let projectLogs = {};
let confirmCallback = null;

// ---- SVG Icon helpers ----
const icons = {
  link: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6.5 9.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5l-1 1"/><path d="M9.5 6.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5l1-1"/></svg>',
  pages: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="9" height="12" rx="1"/><path d="M5 2V1h8a1 1 0 0 1 1 1v10"/></svg>',
  clock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/></svg>',
  play: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.5v9l7-4.5z"/></svg>',
  details: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M8 7v4"/><circle cx="8" cy="5" r="0.5" fill="currentColor"/></svg>',
  logs: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 3h12M2 6.5h8M2 10h10M2 13.5h6"/></svg>',
  edit: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 2l3 3-9 9H2v-3z"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11"/><path d="M5.5 4V2.5h5V4"/><path d="M3.5 4v9a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V4"/></svg>',
  warn: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.5L1 14h14z"/><line x1="8" y1="6" x2="8" y2="9.5"/><circle cx="8" cy="11.5" r="0.5" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 8.5 6.5 12 13 4"/></svg>',
  x: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="4" x2="12" y2="12"/><line x1="12" y1="4" x2="4" y2="12"/></svg>',
  spinner: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 2a6 6 0 1 0 6 6" style="animation:spin 1s linear infinite;transform-origin:center"><animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="1s" repeatCount="indefinite"/></path></svg>',
  stop: '<svg viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="4" width="8" height="8" rx="1"/></svg>',
  folder: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3H3a1 1 0 0 0-1 1z"/></svg>',
};


// ---- Initialize ----
document.addEventListener('DOMContentLoaded', () => {
  // Detect Electron platform for title bar spacing
  if (IS_ELECTRON) {
    const platform = navigator.userAgent.includes('Macintosh') ? 'mac' : 'win';
    document.body.classList.add(`electron-${platform}`);
  }

  loadProjects();
  connectToEvents();
  setupListeners();
});


// ---- SSE / IPC Event Connection ----
function connectToEvents() {
  if (IS_ELECTRON) {
    window.scraperAPI.onProgress((projectId, progress, status, details) => {
      handleProgressUpdate({ projectId, progress, status, details });
    });
    window.scraperAPI.onLog((projectId, level, message) => {
      handleLogMessage({ projectId, level, message, timestamp: new Date().toISOString() });
    });
    // Listen for menu-triggered new project
    if (window.scraperAPI.onMenuNewProject) {
      window.scraperAPI.onMenuNewProject(() => showCreateModal());
    }
    return;
  }

  if (eventSource) eventSource.close();

  eventSource = new EventSource(`${API_BASE}/events`);

  eventSource.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'log' && data.projectId) {
        handleLogMessage(data);
      } else if (data.projectId) {
        handleProgressUpdate(data);
      }
    } catch (e) {
      console.error('SSE parse error:', e);
    }
  };

  eventSource.onerror = () => {
    setTimeout(connectToEvents, 3000);
  };
}

function handleProgressUpdate(data) {
  const project = projects.find(p => p.id === data.projectId);
  if (!project) return;

  project.progress = data.progress;

  if (data.status === 'Completed') {
    project.status = 'completed';
    showToast('Project completed successfully', 'success');
    if (IS_ELECTRON) {
      api.openProjectFolder(data.projectId).catch(() => {});
    }
    loadProjects();
    return;
  } else if (data.status === 'Cancelled') {
    project.status = 'idle';
    project.progress = 0;
    showToast('Project cancelled', 'info');
    loadProjects();
    return;
  } else if (data.status.startsWith('Failed')) {
    project.status = 'failed';
    project.error = data.status.replace('Failed: ', '');
    showToast('Project failed: ' + project.error, 'error');
    loadProjects();
    return;
  }

  // Incremental DOM update — only touch the progress bar for this project card
  updateCardProgress(data.projectId, data.progress);
}

function updateCardProgress(projectId, progress) {
  const cards = document.querySelectorAll('.project-card');
  for (const card of cards) {
    const runBtn = card.querySelector(`[onclick*="'${projectId}'"]`);
    if (!runBtn) continue;

    // Update progress bar fill width
    const fill = card.querySelector('.progress-fill');
    if (fill) fill.style.width = `${progress}%`;

    // Update percentage text
    const pct = card.querySelector('.progress-percent');
    if (pct) pct.textContent = `${progress}%`;

    break;
  }
  updateStats();
}

function handleLogMessage(data) {
  const { projectId, level, message, timestamp } = data;

  if (!projectLogs[projectId]) projectLogs[projectId] = [];

  projectLogs[projectId].push({
    level,
    message,
    timestamp: timestamp || new Date().toISOString()
  });

  if (projectLogs[projectId].length > 1000) {
    projectLogs[projectId] = projectLogs[projectId].slice(-1000);
  }

  const logViewer = document.getElementById('log-viewer');
  if (logViewer && logViewer.dataset.projectId === projectId) {
    appendLogLine(level, message, timestamp);
  }
}


// ---- Load Projects ----
async function loadProjects() {
  try {
    projects = await api.getProjects();
    renderProjects();
    updateStats();
  } catch (error) {
    console.error('Error loading projects:', error);
    showToast('Failed to load projects', 'error');
    document.getElementById('projects-list').innerHTML =
      '<div class="empty-state"><h3>Connection Error</h3><p>Could not reach the server. Please refresh.</p></div>';
  }
}


// ---- Update Stats Bar ----
function updateStats() {
  const total = projects.length;
  const running = projects.filter(p => p.status === 'running').length;
  const completed = projects.filter(p => p.status === 'completed').length;

  document.getElementById('stat-total').textContent = total;
  document.getElementById('stat-running').textContent = running;
  document.getElementById('stat-completed').textContent = completed;

  const runningDot = document.getElementById('stat-running-dot');
  runningDot.style.display = running > 0 ? 'inline-block' : 'none';
}


// ---- Render Projects ----
function renderProjects() {
  const container = document.getElementById('projects-list');
  updateStats();

  if (projects.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-scope-wrap">
          <div class="empty-scope">
            <div class="empty-cross-h"></div>
            <div class="empty-cross-v"></div>
          </div>
        </div>
        <h3>No projects yet</h3>
        <p>Create your first scraping project to start extracting assets from client websites.</p>
        <button class="btn btn-accent" onclick="showCreateModal()">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="3" x2="8" y2="13"/><line x1="3" y1="8" x2="13" y2="8"/></svg>
          New Project
        </button>
      </div>
    `;
    return;
  }

  const shouldAnimate = !container.dataset.rendered;
  container.dataset.rendered = '1';

  container.innerHTML = projects.map((project, i) => `
    <div class="project-card" data-id="${project.id}" ${shouldAnimate ? `style="animation-delay: ${i * 60}ms"` : 'style="animation: none"'}>
      <div class="card-accent-bar"></div>
      <div class="card-body">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(project.name)}</h3>
          <span class="card-status status-${project.status}">
            <span class="status-led"></span>
            ${project.status}
          </span>
        </div>

        <div class="card-urls">
          ${project.urls.slice(0, 2).map(url => `
            <div class="card-url">
              ${icons.link}
              ${escapeHtml(truncateUrl(url, 55))}
            </div>
          `).join('')}
          ${project.urls.length > 2 ? `<div class="card-url" style="color:var(--text-muted)">+${project.urls.length - 2} more</div>` : ''}
        </div>

        <div class="card-meta">
          <span class="card-meta-item">${icons.pages} ${project.maxPages || 50} pages</span>
          <span class="card-meta-item">${icons.clock} ${project.delay || 1000}ms</span>
        </div>

        ${project.status === 'running' ? `
          <div class="card-progress">
            <div class="progress-track">
              <div class="progress-fill" style="width: ${project.progress}%"></div>
            </div>
            <div class="progress-label">
              <span>Scraping...</span>
              <span class="progress-percent">${project.progress}%</span>
            </div>
          </div>
        ` : ''}

        ${project.error ? `
          <div class="card-error">
            ${icons.warn}
            <span>${escapeHtml(project.error)}</span>
          </div>
        ` : ''}

        <div class="card-actions">
          ${project.status !== 'running' ? `
            <button class="btn btn-success btn-small" onclick="runProject('${project.id}')">
              ${icons.play} Run
            </button>
          ` : `
            <button class="btn btn-danger btn-small" onclick="cancelProject('${project.id}')">
              ${icons.stop} Cancel
            </button>
          `}
          <button class="btn btn-ghost btn-small" onclick="showProjectDetails('${project.id}')">
            ${icons.details} Details
          </button>
          ${project.status === 'running' && project.verbose ? `
            <button class="btn btn-ghost btn-small" onclick="showLogViewer('${project.id}')">
              ${icons.logs} Logs
            </button>
          ` : ''}
          ${project.status === 'completed' && IS_ELECTRON ? `
            <button class="btn btn-ghost btn-small" onclick="openProjectFolder('${project.id}')">
              ${icons.folder} Open
            </button>
          ` : ''}
          <button class="btn btn-ghost btn-small" onclick="editProject('${project.id}')">
            ${icons.edit} Edit
          </button>
          <button class="btn btn-danger btn-small" onclick="confirmDeleteProject('${project.id}')">
            ${icons.trash}
          </button>
        </div>
      </div>
    </div>
  `).join('');
}


// ---- Modal Helpers ----
function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }
}

function closeModalById(id) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }
}


// ---- Create/Edit Modal ----
function showCreateModal() {
  document.getElementById('modal-title').textContent = 'New Project';
  document.getElementById('project-id').value = '';
  document.getElementById('project-form').reset();
  document.getElementById('project-fullpage').checked = true;
  document.getElementById('project-disable-animations').checked = true;
  document.getElementById('project-download-assets').checked = false;
  document.getElementById('project-download-images').checked = true;
  document.getElementById('project-download-css').checked = false;
  document.getElementById('project-download-js').checked = false;
  document.getElementById('project-asset-timeout').value = '5000';
  document.getElementById('project-max-asset-size').value = '10';
  document.getElementById('project-verbose').checked = false;
  document.getElementById('project-max-pages').value = '50';
  document.getElementById('project-delay').value = '1000';
  document.getElementById('project-width').value = '1920';
  document.getElementById('project-height').value = '1080';
  document.getElementById('asset-options').style.display = 'none';
  openModal('project-modal');
}

function closeModal() {
  closeModalById('project-modal');
}

function editProject(id) {
  const project = projects.find(p => p.id === id);
  if (!project) return;

  document.getElementById('modal-title').textContent = 'Edit Project';
  document.getElementById('project-id').value = project.id;
  document.getElementById('project-name').value = project.name;
  document.getElementById('project-urls').value = project.urls.join('\n');
  document.getElementById('project-max-pages').value = project.maxPages || 50;
  document.getElementById('project-delay').value = project.delay || 1000;
  document.getElementById('project-width').value = project.viewportWidth || 1920;
  document.getElementById('project-height').value = project.viewportHeight || 1080;
  document.getElementById('project-fullpage').checked = project.fullPageScreenshots !== false;
  document.getElementById('project-disable-animations').checked = project.disableAnimations !== false;
  document.getElementById('project-download-assets').checked = project.downloadAssets || false;
  document.getElementById('project-download-images').checked = project.downloadImages !== false;
  document.getElementById('project-download-css').checked = project.downloadCSS || false;
  document.getElementById('project-download-js').checked = project.downloadJS || false;
  document.getElementById('project-asset-timeout').value = project.assetTimeout || 5000;
  document.getElementById('project-max-asset-size').value = project.maxAssetSize ? Math.round(project.maxAssetSize / (1024 * 1024)) : 10;
  document.getElementById('project-verbose').checked = project.verbose || false;
  document.getElementById('project-schedule').value = project.schedule || '';
  document.getElementById('asset-options').style.display = project.downloadAssets ? 'block' : 'none';
  openModal('project-modal');
}

async function handleProjectSubmit(event) {
  event.preventDefault();

  const id = document.getElementById('project-id').value;
  const urls = document.getElementById('project-urls').value
    .split('\n')
    .map(url => url.trim())
    .filter(url => url.length > 0);

  for (const url of urls) {
    try {
      new URL(url);
    } catch {
      showToast(`Invalid URL: ${url}`, 'error');
      return;
    }
  }

  const downloadAssets = document.getElementById('project-download-assets').checked;
  const data = {
    name: document.getElementById('project-name').value.trim(),
    urls,
    maxPages: parseInt(document.getElementById('project-max-pages').value) || 50,
    delay: parseInt(document.getElementById('project-delay').value) || 1000,
    viewportWidth: parseInt(document.getElementById('project-width').value) || 1920,
    viewportHeight: parseInt(document.getElementById('project-height').value) || 1080,
    fullPageScreenshots: document.getElementById('project-fullpage').checked,
    disableAnimations: document.getElementById('project-disable-animations').checked,
    downloadAssets: downloadAssets,
    downloadImages: downloadAssets ? document.getElementById('project-download-images').checked : undefined,
    downloadCSS: downloadAssets ? document.getElementById('project-download-css').checked : undefined,
    downloadJS: downloadAssets ? document.getElementById('project-download-js').checked : undefined,
    assetTimeout: downloadAssets ? parseInt(document.getElementById('project-asset-timeout').value) || 5000 : undefined,
    maxAssetSize: downloadAssets ? parseInt(document.getElementById('project-max-asset-size').value) * 1024 * 1024 || 10 * 1024 * 1024 : undefined,
    verbose: document.getElementById('project-verbose').checked,
    schedule: document.getElementById('project-schedule').value.trim() || undefined
  };

  try {
    if (id) {
      await api.updateProject(id, data);
    } else {
      await api.createProject(data);
    }

    closeModal();
    showToast(id ? 'Project updated' : 'Project created', 'success');
    loadProjects();
  } catch (error) {
    showToast(error.message, 'error');
  }
}


// ---- Run Project ----
async function runProject(id) {
  const project = projects.find(p => p.id === id);
  if (!project || project.status === 'running') return;

  try {
    await api.runProject(id);
    project.status = 'running';
    project.progress = 0;
    renderProjects();
    showToast('Project started', 'info');
  } catch (error) {
    showToast(error.message, 'error');
  }
}


// ---- Cancel Project ----
async function cancelProject(id) {
  try {
    await api.cancelProject(id);
    showToast('Cancelling project...', 'info');
    loadProjects();
  } catch (error) {
    showToast(error.message, 'error');
  }
}


// ---- Open Project Folder ----
async function openProjectFolder(id) {
  if (!IS_ELECTRON) return;
  try {
    await api.openProjectFolder(id);
  } catch (error) {
    showToast(error.message, 'error');
  }
}


// ---- Details Modal ----
function showProjectDetails(id) {
  const project = projects.find(p => p.id === id);
  if (!project) return;

  document.getElementById('details-title').textContent = project.name;
  const report = project.lastReport;

  let html = `
    <div class="details-section">
      <h4>Configuration</h4>
      <div class="details-grid">
        <div class="details-item">
          <div class="details-label">Status</div>
          <div class="details-value">${project.status}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Progress</div>
          <div class="details-value">${project.progress}%</div>
        </div>
        <div class="details-item">
          <div class="details-label">Max Pages</div>
          <div class="details-value">${project.maxPages || 50}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Delay</div>
          <div class="details-value">${project.delay || 1000}ms</div>
        </div>
        <div class="details-item">
          <div class="details-label">Viewport</div>
          <div class="details-value">${project.viewportWidth || 1920} x ${project.viewportHeight || 1080}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Full Page</div>
          <div class="details-value">${project.fullPageScreenshots !== false ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Animations Off</div>
          <div class="details-value">${project.disableAnimations !== false ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Assets</div>
          <div class="details-value">${project.downloadAssets ? 'Yes' : 'No'}</div>
        </div>
        ${project.downloadAssets ? `
        <div class="details-item">
          <div class="details-label">Images</div>
          <div class="details-value">${project.downloadImages !== false ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">CSS</div>
          <div class="details-value">${project.downloadCSS ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">JS</div>
          <div class="details-value">${project.downloadJS ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Asset Timeout</div>
          <div class="details-value">${project.assetTimeout || 5000}ms</div>
        </div>
        ` : ''}
        <div class="details-item">
          <div class="details-label">Verbose</div>
          <div class="details-value">${project.verbose ? 'Yes' : 'No'}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Created</div>
          <div class="details-value">${formatDate(project.createdAt)}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Last Run</div>
          <div class="details-value">${project.lastRun ? formatDate(project.lastRun) : 'Never'}</div>
        </div>
      </div>

      <h4>Target URLs</h4>
      <div class="pages-list" style="margin-bottom: 1.25rem;">
        ${project.urls.map(url => `
          <div class="page-item">
            <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="page-url">${escapeHtml(url)}</a>
          </div>
        `).join('')}
      </div>
  `;

  if (report) {
    html += `
      <h4>Last Run Results</h4>
      <div class="details-grid">
        <div class="details-item">
          <div class="details-label">Pages Scraped</div>
          <div class="details-value">${report.totalPages}</div>
        </div>
        <div class="details-item">
          <div class="details-label">Duration</div>
          <div class="details-value">${report.duration?.toFixed(2) || 0}s</div>
        </div>
      </div>

      ${report.technologies && report.technologies.length > 0 ? `
        <h4>Detected Technologies</h4>
        <div class="tech-tags">
          ${report.technologies.map(tech => `
            <span class="tech-tag">${escapeHtml(tech.name)}</span>
          `).join('')}
        </div>
      ` : ''}

      ${report.pages && report.pages.length > 0 ? `
        <h4>Scraped Pages</h4>
        <div class="pages-list">
          ${report.pages.map(page => `
            <div class="page-item">
              <div>
                <a href="${escapeHtml(page.url)}" target="_blank" rel="noopener" class="page-url">${escapeHtml(truncateUrl(page.url, 60))}</a>
                <div class="page-title">${escapeHtml(page.title || '(no title)')}</div>
              </div>
              <div class="page-stats">
                ${page.loadTime}ms / ${page.links?.length || 0} links / ${page.images?.length || 0} imgs
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  }

  html += '</div>';

  document.getElementById('details-content').innerHTML = html;
  openModal('details-modal');
}

function closeDetailsModal() {
  closeModalById('details-modal');
}


// ---- Log Viewer ----
function showLogViewer(projectId) {
  const project = projects.find(p => p.id === projectId);
  if (!project) return;

  document.getElementById('log-title').textContent = `Logs \u2014 ${project.name}`;
  const logViewer = document.getElementById('log-viewer');
  logViewer.dataset.projectId = projectId;
  logViewer.innerHTML = '';

  if (projectLogs[projectId] && projectLogs[projectId].length > 0) {
    projectLogs[projectId].forEach(log => {
      appendLogLine(log.level, log.message, log.timestamp);
    });
  } else {
    logViewer.innerHTML = '<div class="log-empty">No logs yet. Enable verbose logging to see output here.</div>';
  }

  logViewer.scrollTop = logViewer.scrollHeight;
  openModal('log-modal');
}

function closeLogModal() {
  closeModalById('log-modal');
}

function appendLogLine(level, message, timestamp) {
  const logViewer = document.getElementById('log-viewer');
  if (!logViewer) return;

  // Remove empty message if present
  const empty = logViewer.querySelector('.log-empty');
  if (empty) empty.remove();

  const time = timestamp ? new Date(timestamp).toLocaleTimeString() : new Date().toLocaleTimeString();
  const line = document.createElement('div');
  line.className = `log-line log-${level}`;
  line.textContent = `[${time}] ${message}`;
  logViewer.appendChild(line);
  logViewer.scrollTop = logViewer.scrollHeight;
}


// ---- Confirm Dialog ----
function showConfirm(title, message, actionLabel, callback) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  document.getElementById('confirm-action-btn').textContent = actionLabel;
  confirmCallback = callback;
  openModal('confirm-modal');
}

function closeConfirmModal() {
  closeModalById('confirm-modal');
  confirmCallback = null;
}

function executeConfirmAction() {
  if (confirmCallback) {
    confirmCallback();
  }
  closeConfirmModal();
}

function confirmDeleteProject(id) {
  const project = projects.find(p => p.id === id);
  if (!project) return;

  if (project.status === 'running') {
    showToast('Cannot delete a running project', 'error');
    return;
  }

  showConfirm(
    'Delete Project',
    `Delete "${project.name}" and all scraped data? This cannot be undone.`,
    'Delete',
    () => deleteProject(id)
  );
}

async function deleteProject(id) {
  try {
    await api.deleteProject(id);
    showToast('Project deleted', 'success');
    loadProjects();
  } catch (error) {
    showToast(error.message, 'error');
  }
}


// ---- Toast Notifications ----
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');

  const toastIcons = {
    success: icons.check,
    error: icons.x,
    info: icons.details,
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `${toastIcons[type] || ''}${escapeHtml(message)}`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-exit');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}


// ---- Utilities ----
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function truncateUrl(url, max = 50) {
  if (url.length <= max) return url;
  return url.substring(0, max - 3) + '\u2026';
}

function formatDate(dateString) {
  if (!dateString) return 'N/A';
  return new Date(dateString).toLocaleString();
}


// ---- Event Listeners ----
function setupListeners() {
  // Toggle asset options
  const downloadAssetsCheckbox = document.getElementById('project-download-assets');
  const assetOptions = document.getElementById('asset-options');
  if (downloadAssetsCheckbox && assetOptions) {
    downloadAssetsCheckbox.addEventListener('change', () => {
      assetOptions.style.display = downloadAssetsCheckbox.checked ? 'block' : 'none';
    });
  }

  // Close modals on backdrop click
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop') && e.target.classList.contains('active')) {
      e.target.classList.remove('active');
      document.body.style.overflow = '';
    }
  });

  // Close modals on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.active').forEach(modal => {
        modal.classList.remove('active');
      });
      document.body.style.overflow = '';
    }
  });

  // Keyboard shortcut: N for new project
  document.addEventListener('keydown', (e) => {
    if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      const anyModalOpen = document.querySelector('.modal-backdrop.active');
      if (anyModalOpen) return;
      showCreateModal();
    }
  });
}
