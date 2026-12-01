/**
 * Saved printers + their live connections.
 * Configs live in AsyncStorage; access codes live in SecureStore.
 */
import { useSyncExternalStore } from 'react';

import { ConnSnapshot, PrinterConfig, PrinterConnection, PrinterLink } from '@/lib/bambu/connection';
import { DemoLink } from '@/lib/bambu/demo';
import { forgetJobMemory, loadJobMemories } from '@/lib/bambu/jobFilament';
import { openTls } from '@/lib/net/tls';
import { prefs, secrets } from './storage';

const KEY = 'bamlan.printers.v1';
const JOB_FILAMENT_KEY = 'bamlan.jobFilament.v1';
const codeKey = (id: string) => `bamlan.code.${id}`;

type Listener = () => void;

class PrinterStore {
  private configs: PrinterConfig[] = [];
  private links = new Map<string, PrinterLink>();
  private listeners = new Set<Listener>();
  private active = false;
  loaded = false;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getConfigs = () => this.configs;

  private emit() {
    this.listeners.forEach((l) => l());
  }

  async load() {
    if (this.loaded) return;
    // Which tray each printer's job used, so finished jobs keep their filament colour.
    try {
      const saved = await prefs.getItem(JOB_FILAMENT_KEY);
      loadJobMemories(saved ? JSON.parse(saved) : {}, (all) => {
        void prefs.setItem(JOB_FILAMENT_KEY, JSON.stringify(all)).catch(() => {});
      });
    } catch {
      loadJobMemories({}, () => {});
    }
    try {
      const raw = await prefs.getItem(KEY);
      const list: Omit<PrinterConfig, 'accessCode'>[] = raw ? JSON.parse(raw) : [];
      const withCodes = await Promise.all(
        list.map(async (c) => ({ ...c, accessCode: c.demo ? '' : (await secrets.get(codeKey(c.id))) ?? '' })),
      );
      this.configs = withCodes;
    } catch {
      this.configs = [];
    }
    this.loaded = true;
    this.syncLinks();
    this.emit();
  }

  private async persist() {
    const list = this.configs.map(({ accessCode: _omit, ...rest }) => rest);
    await prefs.setItem(KEY, JSON.stringify(list));
  }

  get(id: string) {
    return this.configs.find((c) => c.id === id);
  }

  async save(config: PrinterConfig) {
    if (!config.demo) await secrets.set(codeKey(config.id), config.accessCode.trim());
    const idx = this.configs.findIndex((c) => c.id === config.id);
    this.configs = idx >= 0 ? this.configs.map((c) => (c.id === config.id ? config : c)) : [...this.configs, config];
    // Replace the live link so new settings take effect.
    this.links.get(config.id)?.stop();
    this.links.delete(config.id);
    await this.persist();
    this.syncLinks();
    this.emit();
  }

  async remove(id: string) {
    this.links.get(id)?.stop();
    this.links.delete(id);
    this.configs = this.configs.filter((c) => c.id !== id);
    forgetJobMemory(id);
    await secrets.remove(codeKey(id)).catch(() => {});
    await this.persist();
    this.emit();
  }

  async addDemo() {
    const existing = this.configs.find((c) => c.demo);
    if (existing) return existing.id;
    // A fixed id gives the web demo a stable address (/printer/demo) that survives a reload.
    const id = this.configs.some((c) => c.id === 'demo') ? newId() : 'demo';
    await this.save({
      id,
      name: 'Demo printer',
      host: 'demo',
      serial: '00M00DEMO000000',
      accessCode: '',
      model: 'X1C',
      cameraMode: 'off',
      demo: true,
    });
    return id;
  }

  link(id: string): PrinterLink | undefined {
    return this.links.get(id);
  }

  /** Connect while the app is in the foreground, disconnect in the background. */
  setActive(active: boolean) {
    this.active = active;
    this.links.forEach((l) => {
      if (active) {
        // Back on screen: a link kept in the background may be waiting for its next attempt.
        l.start();
        l.reconnectNow();
      } else if (!this.keepInBackground(l.config.id)) l.stop();
    });
  }

  get isActive() {
    return this.active;
  }

  /** Printers that stay connected while the app is in the background (a print being watched). */
  keepInBackground: (id: string) => boolean = () => false;

  /** The app is in the background and printer `id` is no longer watched: disconnect it. */
  release(id: string) {
    if (!this.active) this.links.get(id)?.stop();
  }

  private syncLinks() {
    for (const c of this.configs) {
      if (this.links.has(c.id)) continue;
      const link = c.demo ? new DemoLink(c) : new PrinterConnection(c, openTls);
      this.links.set(c.id, link);
      if (this.active) link.start();
    }
  }
}

export const printers = new PrinterStore();

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function usePrinterConfigs(): PrinterConfig[] {
  return useSyncExternalStore(printers.subscribe, printers.getConfigs, printers.getConfigs);
}

const idle: ConnSnapshot = {
  status: 'idle',
  error: null,
  errorKind: null,
  printer: null,
  lastUpdate: null,
  detectedModel: null,
  retryAt: null,
};
const noop = () => () => {};
const getIdle = () => idle;

export function useLink(id: string | undefined): PrinterLink | undefined {
  // Links are swapped when a config is saved; re-read on every store change.
  useSyncExternalStore(printers.subscribe, printers.getConfigs, printers.getConfigs);
  return id ? printers.link(id) : undefined;
}

export function useSnapshot(link: PrinterLink | undefined): ConnSnapshot {
  return useSyncExternalStore(link?.subscribe ?? noop, link?.getSnapshot ?? getIdle, link?.getSnapshot ?? getIdle);
}
