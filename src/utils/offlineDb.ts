import type { ComfyBridgeConfig, MediaAsset, WorkflowDocument } from '../types/studio';
import { STARTER_ASSETS } from '../data/models';
import { STARTER_WORKFLOWS } from './workflowEngine';

const DB_NAME = 'kalanode_studio_db';
const DB_VERSION = 1;
const STORE_ASSETS = 'assets';
const STORE_WORKFLOWS = 'workflows';
const STORE_SETTINGS = 'settings';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_WORKFLOWS)) {
        db.createObjectStore(STORE_WORKFLOWS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

export async function loadAssets(): Promise<MediaAsset[]> {
  try {
    const db = await openDb();
    const stored = await new Promise<MediaAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).getAll();
      req.onsuccess = () => resolve((req.result as MediaAsset[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    const combined = [...stored];
    const seen = new Set(combined.map((a) => a.id));
    for (const starter of STARTER_ASSETS) {
      if (!seen.has(starter.id)) combined.push(starter);
    }
    return combined.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [...STARTER_ASSETS];
  }
}

export async function saveAsset(asset: MediaAsset): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Gracefully skip persistence if storage quota is full or unavailable
  }
}

export async function deleteAsset(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage delete errors
  }
}

export async function loadWorkflows(): Promise<WorkflowDocument[]> {
  try {
    const db = await openDb();
    const stored = await new Promise<WorkflowDocument[]>((resolve, reject) => {
      const tx = db.transaction(STORE_WORKFLOWS, 'readonly');
      const req = tx.objectStore(STORE_WORKFLOWS).getAll();
      req.onsuccess = () => resolve((req.result as WorkflowDocument[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    if (stored.length > 0) {
      const map = new Map<string, WorkflowDocument>();
      for (const starter of STARTER_WORKFLOWS) map.set(starter.id, starter);
      for (const item of stored) map.set(item.id, item);
      return Array.from(map.values());
    }
    return [...STARTER_WORKFLOWS];
  } catch {
    return [...STARTER_WORKFLOWS];
  }
}

export async function saveWorkflow(workflow: WorkflowDocument): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WORKFLOWS, 'readwrite');
      tx.objectStore(STORE_WORKFLOWS).put(workflow);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadSetting<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openDb();
    const result = await new Promise<{ key: string; value: T } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get(key);
      req.onsuccess = () => resolve(req.result as { key: string; value: T } | undefined);
      req.onerror = () => reject(req.error);
    });
    return result ? result.value : fallback;
  } catch {
    return fallback;
  }
}

export async function saveSetting<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      tx.objectStore(STORE_SETTINGS).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export const DEFAULT_BRIDGE_CONFIG: ComfyBridgeConfig = {
  endpointUrl: 'http://127.0.0.1:8188',
  enabled: false,
  lastStatus: 'untested',
};
