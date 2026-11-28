import type { PrinterConfig } from '@/lib/bambu/connection';
import type { PrinterModel } from '@/lib/bambu/models';
import { CameraStrip } from './CameraStrip';

/** Web preview: no sockets, so no camera. */
export function CameraView({
  config,
  light,
  onToggleLight,
}: {
  config: PrinterConfig;
  detectedModel: PrinterModel | null;
  active: boolean;
  light: boolean | null;
  onToggleLight?: () => void;
}) {
  return (
    <CameraStrip
      message={config.demo ? 'The demo printer has no camera' : 'The camera needs the Android or iOS app'}
      light={light}
      onToggleLight={onToggleLight}
    />
  );
}
