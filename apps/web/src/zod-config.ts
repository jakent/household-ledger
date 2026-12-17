/**
 * Imported first by the entry point. zod probes for `new Function("")` when a
 * schema is built, which the server's Content-Security-Policy (no
 * 'unsafe-eval') reports as a violation; jitless mode never makes the probe.
 */
import { z } from "zod";

z.config({ jitless: true });
