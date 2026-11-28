import APPLE_ICON from "../assets/brand/apple-touch-icon.png";
import ICON_192 from "../assets/brand/icon-192.png";
import ICON_512 from "../assets/brand/icon-512.png";

// What a phone needs to add Tack to its home screen as an app.

const ICONS: Record<string, ArrayBuffer | Uint8Array> = {
  "/apple-touch-icon.png": APPLE_ICON,
  "/icon-192.png": ICON_192,
  "/icon-512.png": ICON_512,
};

const MANIFEST = {
  id: "/",
  name: "Tack",
  short_name: "Tack",
  description: "A private canvas for your AI agent.",
  start_url: "/",
  scope: "/",
  display: "standalone",
  // Android and desktop Chrome open Tack links in the installed app's window instead of a new one.
  // Other browsers ignore these.
  launch_handler: { client_mode: ["navigate-existing", "auto"] },
  capture_links: "existing-client-navigate",
  background_color: "#0d0d0d",
  theme_color: "#0d0d0d",
  icons: [
    { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ],
};

export function servePwa(path: string): Response | null {
  if (path === "/manifest.webmanifest") {
    return new Response(JSON.stringify(MANIFEST), { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } });
  }
  const icon = ICONS[path];
  if (icon) return new Response(icon, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  return null;
}
