/**
 * A pretend printer that runs entirely in the app — for trying the UI without
 * hardware (and for the web preview, which can't open raw sockets).
 */
import { Command } from './commands';
import { ConnSnapshot, Hold, PrinterConfig, PrinterLink } from './connection';
import { demoReport, demoVersion } from './demoData';
import { applyJobFilament } from './jobFilament';
import { mergeReport, normalize, RawReport } from './state';

export class DemoLink implements PrinterLink {
  readonly config: PrinterConfig;
  private raw: RawReport = demoReport();
  private version = demoVersion();
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  /** A filament load or unload in progress: the target tray and the ams_status steps left. */
  private change: { target: number; steps: number[] } | null = null;
  private snap: ConnSnapshot;

  constructor(config: PrinterConfig) {
    this.config = config;
    this.snap = this.build('idle');
  }

  private build(status: ConnSnapshot['status']): ConnSnapshot {
    return {
      status,
      error: null,
      errorKind: null,
      printer:
        status === 'online'
          ? applyJobFilament(this.config.id, normalize(this.raw, this.version))
          : (this.snap?.printer ?? null),
      lastUpdate: status === 'online' ? Date.now() : null,
      detectedModel: 'X1C',
      retryAt: null,
    };
  }

  getSnapshot = () => this.snap;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private emit() {
    this.snap = this.build('online');
    this.listeners.forEach((l) => l());
  }

  private patch(print: Record<string, unknown>) {
    this.raw = mergeReport(this.raw, { print });
    this.emit();
  }

  reconnectNow() {
    this.start();
  }

  start() {
    if (this.timer) return;
    this.emit();
    this.timer = setInterval(() => this.tick(), 2000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  refresh() {
    this.emit();
  }

  /** Start the demo job over. */
  restart() {
    this.raw = demoReport();
    this.emit();
  }

  private tick() {
    const p = this.raw.print;
    const jitter = () => (Math.random() - 0.5) * 0.6;
    const settle = (cur: number, target: number) => {
      if (target <= 0) return Math.max(24, cur - 3);
      return cur + (target - cur) * 0.35 + jitter();
    };
    const next: Record<string, unknown> = {
      nozzle_temper: Math.round(settle(p.nozzle_temper, p.nozzle_target_temper) * 10) / 10,
      bed_temper: Math.round(settle(p.bed_temper, p.bed_target_temper) * 10) / 10,
    };
    // A hot bed with the aux fan stirring warms the chamber slowly.
    const stirred = Number(p.big_fan1_speed) >= 10;
    const chamberGoal = 24 + Math.max(0, p.bed_temper - 24) * (stirred ? 0.35 : 0.15);
    next.chamber_temper = Math.round((p.chamber_temper + (chamberGoal - p.chamber_temper) * 0.08) * 10) / 10;
    if (this.change) {
      this.change.steps.shift();
      const step = this.change.steps[0];
      if (step !== undefined) next.ams_status = step;
      else {
        const now = String(p.ams?.tray_now ?? '255');
        next.ams_status = this.change.target === 255 ? 0 : 0x0300;
        next.ams = { tray_now: String(this.change.target), tray_pre: now, tray_tar: String(this.change.target) };
        this.change = null;
      }
    }
    if (p.gcode_state === 'RUNNING') {
      const pct = Math.min(100, p.mc_percent + 1);
      next.mc_percent = pct;
      next.layer_num = Math.round((pct / 100) * p.total_layer_num);
      next.mc_remaining_time = Math.max(0, Math.round(136 * (1 - pct / 100)));
      if (pct >= 100) {
        Object.assign(next, {
          gcode_state: 'FINISH',
          stg_cur: -1,
          nozzle_target_temper: 0,
          bed_target_temper: 0,
        });
        this.unload();
      }
    }
    this.patch(next);
  }

  // The demo applies every command at once, so holds aren't needed.
  send(command: Command, _hold?: Hold | Hold[]): boolean {
    const c = command as any;
    if (c.system?.command === 'ledctrl') {
      this.patch({
        lights_report: [{ node: 'chamber_light', mode: c.system.led_mode }],
      });
    } else if (c.print?.command === 'print_speed') {
      const lvl = Number(c.print.param);
      this.patch({ spd_lvl: lvl, spd_mag: [50, 100, 124, 166][lvl - 1] });
    } else if (c.print?.command === 'pause') {
      this.patch({ gcode_state: 'PAUSE', stg_cur: 16 });
    } else if (c.print?.command === 'resume') {
      this.patch({ gcode_state: 'RUNNING', stg_cur: 0 });
    } else if (c.print?.command === 'stop') {
      this.patch({
        gcode_state: 'FAILED',
        stg_cur: -1,
        print_error: 0x0300400c,
        nozzle_target_temper: 0,
        bed_target_temper: 0,
      });
      this.unload();
    } else if (c.print?.command === 'gcode_line') {
      this.applyGcode(String(c.print.param));
    } else if (c.print?.command === 'ams_filament_setting') {
      const color = String(c.print.tray_color);
      if (Number(c.print.ams_id) === 255) this.patch({ vt_tray: { tray_color: color } });
      else
        this.patch({
          ams: { ams: [{ id: String(c.print.ams_id), tray: [{ id: String(c.print.tray_id), tray_color: color }] }] },
        });
    } else if (c.print?.command === 'ams_control') {
      const param = String(c.print.param);
      if (param === 'abort') {
        this.change = null;
        this.patch({ ams_status: 0x0300, print_error: 0, hms: [], ams: { tray_tar: String(p0(this.raw).ams?.tray_now ?? '255') } });
      } else if (this.change) {
        // resume / done: carry on (done skips to the end).
        if (param === 'done') this.change.steps = [this.change.steps[0]];
        this.patch({ print_error: 0, hms: [] });
      }
    } else if (c.print?.command === 'ams_change_filament') {
      // Steps through the AMS states like a real load or unload (2 s each).
      const t = Number(c.print.target);
      const unload = t === 255;
      this.change = { target: unload ? 255 : t, steps: unload ? [0x0102, 0x0103, 0x0104] : [0x0102, 0x0104, 0x0105, 0x0107] };
      this.patch({ ams_status: this.change.steps[0], ams: { tray_tar: String(this.change.target) } });
    }
    return true;
  }

  /** Like an X1 at the end of a print: the filament goes back into the AMS. */
  private unload() {
    const now = String((this.raw as any).print?.ams?.tray_now ?? '255');
    if (now !== '255') this.patch({ ams: { tray_now: '255', tray_pre: now, tray_tar: '255' } });
  }

  private applyGcode(src: string) {
    const fans: Record<string, string> = {
      P1: 'cooling_fan_speed',
      P2: 'big_fan1_speed',
      P3: 'big_fan2_speed',
    };
    for (const line of src.split('\n')) {
      const [code, ...args] = line.trim().split(/\s+/);
      const arg = (k: string) => args.find((a) => a.startsWith(k))?.slice(k.length);
      const s = Number(arg('S'));
      if (code === 'M104') this.patch({ nozzle_target_temper: s });
      if (code === 'M140') this.patch({ bed_target_temper: s });
      if (code === 'M141') this.patch({ chamber_temper: this.raw.print.chamber_temper });
      if (code === 'M106') {
        const port = args.find((a) => a.startsWith('P'));
        if (port && fans[port]) this.patch({ [fans[port]]: String(Math.round((s / 255) * 15)) });
      }
    }
  }
}

export function restartDemo(link: PrinterLink) {
  if (link instanceof DemoLink) link.restart();
}

const p0 = (raw: RawReport): any => raw.print ?? {};
