/**
 * The picture a live camera view is showing, on request (for picking a filament colour):
 * the camera views register here while they play. Data URI (JPEG), or null.
 */
type Grab = () => Promise<string | null>;

const grabbers = new Map<string, Grab>();

export function registerStill(printerId: string, grab: Grab): () => void {
  grabbers.set(printerId, grab);
  return () => {
    if (grabbers.get(printerId) === grab) grabbers.delete(printerId);
  };
}

export function liveStill(printerId: string): Promise<string | null> {
  const grab = grabbers.get(printerId);
  return grab ? grab().catch(() => null) : Promise.resolve(null);
}
